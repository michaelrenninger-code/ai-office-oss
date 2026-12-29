import { randomUUID } from 'node:crypto';
import type { ModuleQuery } from '../../client/c-modules.js';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createInAppStore } from '@nocobase/app-plugin-notification-in-app/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { moduleDesk } from '../../server/providers/crm/c-modules.js';
import { catalog } from '../../server/providers/crm/c-profile.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  persistCampaignSuppression,
  updateCampaignRecipient,
} from '../../server/providers/crm/office-return-store.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_LOCAL_PROBES', '0');
const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  scope: 'test',
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-c-modules-only-32-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

const mandate = 'e'.repeat(64);
const foreignMandate = 'f'.repeat(64);
const dueAt = '2026-03-29T01:30:00.000Z';
const post = (session: TestSession, path: string, value: unknown) =>
  session.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
    },
    body: JSON.stringify(value),
  });
async function create(
  session: TestSession,
  path: string,
  value: unknown,
  status = 201,
) {
  const response = await post(session, path, value);
  expect(response.status).toBe(status);
  return (await response.json()).data;
}

test('P03 X02 X03 X04 profile consumers share live IDs, suppression and revocation without business effects', async ({
  testApp,
  connection: { query: q },
}) => {
  const { application } = testApp;
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await q
    .insertInto('officeAcqMandates')
    .values([
      {
        id: mandate,
        slug: 'synthetic-print',
        label: 'Print',
        ownerId: admin.user.id,
        programIndustries: '[]',
      },
      {
        id: foreignMandate,
        slug: 'synthetic-events',
        label: 'Events',
        ownerId: admin.user.id,
        programIndustries: '[]',
      },
    ])
    .execute();
  const credentials = {
    email: 'module-reader@example.test',
    password: randomUUID(),
  };
  await create(admin, '/users', {
    ...credentials,
    name: 'Module reader',
    roleScopes: { app: ['crm-sales-manager', 'office-acq-read-' + mandate] },
  });
  const reader = await signIn(testApp, credentials);
  const ownCompany: string = (
    await create(reader, '/companies', { name: 'Studio' })
  ).id;
  const foreignCompany: string = (
    await create(reader, '/companies', { name: 'Studio' })
  ).id;
  await q
    .insertInto('officeAcqMembers')
    .values([
      {
        id: mandate,
        mandateId: mandate,
        companyId: ownCompany,
        externalId: 'company-print',
        industry: 'printing',
      },
      {
        id: foreignMandate,
        mandateId: foreignMandate,
        companyId: foreignCompany,
        externalId: 'company-events',
        industry: 'event',
      },
    ])
    .execute();
  const address = 'printer@example.test';
  const contact: string = (
    await create(reader, '/contacts', {
      name: 'Print contact',
      companyId: ownCompany,
      email: address,
      employed: true,
    })
  ).id;
  await q
    .insertInto('officeAcqPeople')
    .values({
      id: randomUUID(),
      mandateId: mandate,
      companyId: ownCompany,
      contactId: contact,
      externalId: 'person-print',
    })
    .execute();
  const owned: string = (
    await create(reader, '/tasks', { name: 'Private deadline', dueAt })
  ).id;
  const hidden: string = (
    await create(reader, '/tasks', { name: 'Unselected deadline', dueAt })
  ).id;
  const companyTask: string = (
    await create(reader, '/tasks', {
      name: 'Office deadline',
      dueAt,
      companyId: ownCompany,
    })
  ).id;
  const { id: profileId, revision: profileRevision } = await create(
    reader,
    '/workspace/profileDesk',
    {
      action: 'save',
      profile: {
        id: '',
        name: 'Studio',
        scope: mandate,
        revision: 0,
        icon: 'industry',
        color: 'sand',
        labels: [],
        companies: [ownCompany],
        contacts: [contact],
        tasks: [owned, companyTask],
        accounts: [],
        domains: [],
        excluded: [],
        draft: false,
      },
    },
    200,
  );
  const service = application.container.resolve(crmToken);
  const mail = application.container.resolve(mailServiceToken);
  const actor = crmActor(service.authz, reader.user);
  const store = createInAppStore(service.database);
  const deliver = (userId: string, target: string, sourceId?: string) =>
    store.deliver({
      userId,
      deliveryId: randomUUID(),
      notificationId: randomUUID(),
      createdAt: dueAt,
      message: {
        to: userId,
        kind: 'crm.record-assigned',
        title: 'Untrusted historical title',
        body: 'Untrusted historical body',
        target: { type: 'route', path: target },
        source: {
          type: `crm.${target.split('/')[1]}`,
          id: sourceId ?? target.split('/')[2],
        },
      },
    });
  const visibleNotice = await deliver(reader.user.id, `/tasks/${owned}`);
  const hiddenNotice = await deliver(reader.user.id, `/tasks/${hidden}`);
  const otherNotice = await deliver(admin.user.id, `/tasks/${owned}`);
  await deliver(reader.user.id, `/companies/${foreignCompany}/signals`);
  const unboundNotice = await deliver(
    reader.user.id,
    `/tasks/${owned}`,
    hidden,
  );
  const read = async (
    module: ModuleQuery['module'],
    params: Partial<ModuleQuery> = {},
  ) => {
    const ctx = {
      service,
      mail,
      actor: crmActor(service.authz, reader.user),
      q,
    };
    return moduleDesk(ctx, await catalog(ctx), {
      action: 'profileModules',
      profileId,
      profileRevision,
      module,
      ...params,
    });
  };
  const ids = ({ rows }: Awaited<ReturnType<typeof read>>) =>
    rows.map(({ id }) => id).sort();
  const studio = { id: ownCompany, kind: 'companies', name: 'Studio' };
  const taskLink = { id: companyTask, kind: 'tasks', name: 'Office deadline' };
  const personLink = { id: contact, kind: 'contacts', name: 'Print contact' };
  for (const section of ['calendar', 'tasks'] as const) {
    expect(await read(section, { id: companyTask })).toMatchObject({
      source: taskLink,
      related: [studio],
    });
  }
  expect(
    (await read('chatSources', { id: ownCompany, kind: 'companies' })).related,
  ).toEqual([personLink, taskLink]);
  expect((await read('acquisition', { id: contact })).related).toEqual([
    studio,
  ]);
  expect(
    (await read('notifications', { id: visibleNotice.id })).source,
  ).toMatchObject({ id: owned, kind: 'tasks' });
  await expect(
    read('chatSources', { id: ownCompany, kind: 'contacts' }),
  ).rejects.toMatchObject({ status: 403 });
  expect(ids(await read('tasks'))).toEqual([owned, companyTask].sort());
  expect((await read('calendar', { id: owned })).rows).toEqual([
    {
      id: owned,
      name: 'Private deadline',
      category: 'tasks',
      instant: dueAt,
      zone: 'Europe/Berlin',
      allDay: false,
    },
  ]);
  await expect(read('calendar', { id: hidden })).rejects.toMatchObject({
    status: 403,
  });
  expect(ids(await read('chatSources', { search: 'Studio' }))).toEqual([
    ownCompany,
  ]);
  await expect(
    read('chatSources', { id: foreignCompany }),
  ).rejects.toMatchObject({ status: 403 });
  expect((await read('notifications')).rows).toEqual([
    {
      id: visibleNotice.id,
      name: 'Private deadline',
      category: 'tasks',
      unread: true,
      instant: dueAt,
    },
  ]);
  await expect(
    read('notifications', { id: hiddenNotice.id }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read('notifications', { id: otherNotice.id }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read('acquisition', { companyId: foreignCompany }),
  ).rejects.toMatchObject({ status: 403 });
  expect(ids(await read('acquisition', { companyId: ownCompany }))).toEqual([
    contact,
  ]);
  // The campaign's minimum gap governs the profile panel without revealing why.
  await updateCampaignRecipient(
    q,
    address,
    { revision: 0, last: { at: Date.now(), gap: 7 } },
    Date.now(),
  );
  expect(ids(await read('acquisition'))).toEqual([]);
  await updateCampaignRecipient(q, address, { revision: 1 }, Date.now());
  expect(ids(await read('acquisition'))).toEqual([contact]);
  await persistCampaignSuppression(q, 'optOut', contact, address, dueAt);
  const copy = await create(
    reader,
    '/workspace/profileDesk',
    {
      action: 'save',
      profile: {
        id: '',
        name: 'Studio (copy)',
        scope: mandate,
        revision: 0,
        icon: 'industry',
        color: 'sand',
        labels: [],
        companies: [ownCompany],
        contacts: [contact],
        accounts: [],
        domains: [],
        excluded: [],
        draft: false,
      },
    },
    200,
  );
  expect(ids(await read('acquisition'))).toEqual([]);
  expect(
    ids(
      await read('acquisition', {
        profileId: copy.id,
        profileRevision: copy.revision,
      }),
    ),
  ).toEqual([]);
  expect(await q.selectFrom('mailMessages').select('id').execute()).toEqual([]);
  expect(
    await q.selectFrom('officeFlowVersions').select('flowId').execute(),
  ).toEqual([]);
  await expect(
    read('notifications', { id: unboundNotice.id }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read('tasks', { profileRevision: profileRevision + 1 }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await store.countUnread(actor.id)).toBe(4);
  const extraTasks = Array.from({ length: 103 }, (_, index) => ({
    id: randomUUID(),
    name: `Synthetische Seitenprüfung ${String(index + 1).padStart(3, '0')}`,
    ownerId: reader.user.id,
    createdById: reader.user.id,
    createdAt: dueAt,
    updatedAt: dueAt,
    dueAt,
    status: 'planned',
    companyId: ownCompany,
  }));
  await q.insertInto('crmTasks').values(extraTasks).execute();
  const extraContacts = Array.from({ length: 103 }, (_, index) => ({
    id: randomUUID(),
    email: `test-page-${index}@example.test`,
    name: `Synthetische Seitenprüfung ${String(index + 1).padStart(3, '0')}`,
    companyId: ownCompany,
    ownerId: reader.user.id,
    createdById: reader.user.id,
    createdAt: dueAt,
    updatedAt: dueAt,
    employed: true,
  }));
  await q.insertInto('crmContacts').values(extraContacts).execute();
  await q
    .insertInto('officeAcqPeople')
    .values(
      extraContacts.map(({ id }) => ({
        id: randomUUID(),
        mandateId: mandate,
        companyId: ownCompany,
        contactId: id,
        externalId: id,
      })),
    )
    .execute();
  const relevantNotices: Awaited<ReturnType<typeof deliver>>[] = [];
  for (const { id } of extraTasks)
    relevantNotices.push(await deliver(reader.user.id, `/tasks/${id}`));
  const foreignNotice = await deliver(
    admin.user.id,
    `/tasks/${extraTasks[0].id}`,
  );
  const wrongSourceNotice = await deliver(
    reader.user.id,
    `/tasks/${extraTasks[0].id}`,
    hidden,
  );

  const paged = await create(
    reader,
    '/workspace/profileDesk',
    {
      action: 'save',
      profile: {
        id: '',
        name: 'Mehrseitige Prüfaufgaben',
        scope: mandate,
        revision: 0,
        icon: 'industry',
        color: 'sand',
        labels: [],
        companies: [ownCompany],
        contacts: [contact],
        tasks: extraTasks.map(({ id }) => id),
        accounts: [],
        domains: [],
        excluded: [],
        draft: false,
      },
    },
    200,
  );
  const page = (pageIndex: number, anchor?: { id: string; kind: 'tasks' }) =>
    read('chatSources', {
      profileId: paged.id,
      profileRevision: paged.revision,
      kind: 'tasks',
      search: 'Seitenprüfung',
      list: { pageIndex, pageSize: 10, ...(anchor && { anchor }) },
    });
  const tail = await page(10);
  expect(tail.list).toEqual({ pageIndex: 10, count: 103 });
  expect(tail.rows).toHaveLength(3);
  const id = tail.rows[1].id;
  expect(await page(0, { id, kind: 'tasks' })).toEqual(tail);
  expect((await page(999, { id: hidden, kind: 'tasks' })).list).toEqual(
    tail.list,
  );
  expect(tail.rows.some((row) => row.id === hidden)).toBe(false);
  const outreach = await create(
    reader,
    '/workspace/profileDesk',
    {
      action: 'save',
      profile: {
        ...paged,
        id: '',
        name: 'Mehrseitige Prüfkontakte',
        revision: 0,
        contacts: [contact, ...extraContacts.map(({ id }) => id)],
        tasks: [],
      },
    },
    200,
  );
  const outreachScope = {
    profileId: outreach.id,
    profileRevision: outreach.revision,
  };
  const beyondLimit = { pageIndex: 10, pageSize: 10 };
  const pagedScope = { profileId: paged.id, profileRevision: paged.revision };
  const acquisition = {
    ...outreachScope,
    companyId: ownCompany,
    search: 'seitenprüfung',
  };
  const people = await read('acquisition', {
    ...acquisition,
    list: beyondLimit,
  });
  expect(people.list).toEqual({ pageIndex: 10, count: 103 });
  expect(people.rows).toHaveLength(3);
  const person = people.rows[0];
  const personOnReturn = await read('acquisition', {
    ...acquisition,
    list: {
      ...beyondLimit,
      pageIndex: 0,
      anchor: { id: person.id, kind: 'contacts' },
    },
  });
  expect(personOnReturn).toEqual(people);
  expect(
    (
      await read('acquisition', {
        ...acquisition,
        search: ` ${person.name.toUpperCase()} `,
        list: beyondLimit,
      })
    ).rows,
  ).toEqual([person]);
  expect(
    (
      await read('acquisition', {
        ...outreachScope,
        companyId: ownCompany,
        list: beyondLimit,
      })
    ).list?.count,
  ).toBe(103);
  await expect(
    read('acquisition', {
      ...outreachScope,
      companyId: foreignCompany,
      list: beyondLimit,
    }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read('acquisition', { ...outreachScope, id: contact }),
  ).rejects.toMatchObject({ status: 403 });
  const notificationSearch = { ...pagedScope, search: 'seitenprüfung' };
  const noticeTail = await read('notifications', {
    ...notificationSearch,
    list: beyondLimit,
  });
  expect(noticeTail.list).toEqual({ pageIndex: 10, count: 103 });
  expect(noticeTail.rows).toHaveLength(3);
  expect(
    noticeTail.rows.every(({ id }) =>
      relevantNotices.some((notice) => notice.id === id),
    ),
  ).toBe(true);
  const notice = noticeTail.rows[0];
  const noticeOnReturn = await read('notifications', {
    ...notificationSearch,
    list: {
      ...beyondLimit,
      pageIndex: 0,
      anchor: { id: notice.id, kind: 'tasks' },
    },
  });
  expect(noticeOnReturn).toEqual(noticeTail);
  expect(
    (
      await read('notifications', {
        ...notificationSearch,
        search: ` ${notice.name.toUpperCase()} `,
        list: beyondLimit,
      })
    ).rows,
  ).toEqual([notice]);
  expect(
    (
      await read('notifications', {
        ...notificationSearch,
        search: 'Untrusted historical title',
        list: beyondLimit,
      })
    ).list?.count,
  ).toBe(0);
  for (const { id } of [foreignNotice, wrongSourceNotice])
    await expect(
      read('notifications', { ...pagedScope, id }),
    ).rejects.toMatchObject({ status: 403 });
  const companyLinks = {
    profileId: paged.id,
    profileRevision: paged.revision,
    id: ownCompany,
    kind: 'companies' as const,
  };
  const earlier = await read('chatSources', companyLinks);
  const linkedPage = await read('chatSources', {
    ...companyLinks,
    relatedPage: 2,
  });
  const entry = linkedPage.related?.[0];
  expect(entry?.kind).toBe('tasks');
  const moved = earlier.related?.find(({ kind }) => kind === 'tasks');
  await q
    .updateTable('crmTasks')
    .set({ companyId: null })
    .where('id', '=', moved!.id)
    .execute();
  const returned = await read('chatSources', {
    ...companyLinks,
    relatedPage: 2,
    linkAnchor: { id: entry!.id, kind: 'tasks' },
  });
  expect(returned.relatedPages).toMatchObject({ current: 1 });
  expect(returned.related?.at(-1)).toEqual(entry);
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', reader.user.id)
    .where('permissionSetKey', '=', 'office-acq-read-' + mandate)
    .execute();
  await expect(
    read('chatSources', { id: ownCompany, kind: 'companies' }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read('notifications', { id: visibleNotice.id }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read('acquisition', { ...outreachScope, list: beyondLimit }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read('notifications', { ...pagedScope, list: beyondLimit }),
  ).rejects.toMatchObject({ status: 403 });
  for (const module of [
    'tasks',
    'calendar',
    'chatSources',
    'notifications',
    'acquisition',
    'mail',
  ] as const) {
    await expect(read(module)).rejects.toMatchObject({ status: 403 });
  }
});
