import { assignmentPlan } from '../../client/pages/assignment-preview/assignment-plan.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { randomUUID } from 'node:crypto';
import type { TestSession } from '@nocobase/app-plugin-authentication/testing';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';

import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const origin = 'http://localhost';
const test = createAppTest({
  scope: 'test',
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'mail-reconcile-test-only-at-least-32-characters',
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

const key = () => Date.now() + '.' + randomUUID();
const path = '/workspace/profileDesk';
const post = (
  session: TestSession,
  body: unknown,
  url = path,
  operation = key(),
) =>
  session.fetch(url, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': operation,
    },
    body: JSON.stringify(body),
  });
const blank = (scope: string) => ({
  id: '',
  name: '  Studio  ',
  scope,
  revision: 0,
  icon: 'industry',
  color: 'sand',
  labels: [
    {
      id: randomUUID(),
      name: 'Nur Mail',
      kind: 'role',
      active: true,
      icon: 'user',
      color: 'sand',
      related: [] as string[],
    },
  ],
  companies: [] as string[],
  contacts: [],
  accounts: [] as string[],
  domains: [],
  excluded: [],
  draft: false,
});
const mid = 'a'.repeat(64),
  other = 'b'.repeat(64);
test('P03/P04/X01 M1 personal source intersection, same names and revocation', async ({
  testApp,
  connection: { query: q },
  request,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  for (const [id, slug] of [
    [mid, 'print'],
    [other, 'events'],
  ])
    await q
      .insertInto('officeAcqMandates')
      .values({
        id,
        slug,
        label: slug,
        ownerId: admin.user.id,
        programIndustries: '[]',
      })
      .execute();
  async function user(name: string, scope: string) {
    const credentials = {
      email: name + '@example.test',
      password: randomUUID(),
    };
    expect(
      (
        await post(
          admin,
          {
            ...credentials,
            name,
            roleScopes: {
              app: ['crm-sales-manager', 'office-acq-read-' + scope],
            },
          },
          '/users',
        )
      ).status,
    ).toBe(201);
    return signIn(testApp, credentials);
  }
  const alice = await user('alice', mid),
    bob = await user('bob', other);
  const companies: string[] = [];
  for (const scope of [mid, other]) {
    const created = await post(alice, { name: 'Studio' }, '/companies');
    expect(created.status).toBe(201);
    const id = (await created.json()).data.id;
    companies.push(id);
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: scope,
        mandateId: scope,
        companyId: id,
        externalId: scope,
        industry: 'print',
      })
      .execute();
  }
  expect((await request(path, { method: 'POST' })).status).toBe(401);
  const catalog = async (s: TestSession) =>
    (await (await post(s, { action: 'catalog' })).json()).data;
  expect((await catalog(alice)).companies).toEqual([
    { id: companies[0], scope: mid, name: 'Studio' },
  ]);
  expect((await catalog(bob)).companies).toEqual([
    { id: companies[1], scope: other, name: 'Studio' },
  ]);
  const profile = blank(mid);
  profile.companies = [companies[1]];
  const save = (s: TestSession, p: unknown) =>
    post(s, { action: 'save', profile: p });
  expect((await save(alice, profile)).status).toBe(403);
  profile.companies = [companies[0]];
  const logo = {
    png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=',
  };
  const res = await save(alice, { ...profile, logo });
  expect(res.status).toBe(200);
  const saved = (await res.json()).data;
  expect(saved.name).toBe('Studio');
  expect(saved.logo).toMatchObject({
    png: logo.png,
    id: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(
    (await save(alice, { ...saved, logo: { ...logo, id: 'f'.repeat(64) } }))
      .status,
  ).toBe(409);
  expect(
    (
      await save(alice, {
        ...saved,
        logo: { png: Buffer.alloc(70).toString('base64') },
      })
    ).status,
  ).toBe(400);
  expect((await catalog(alice)).profiles[0].logo).toEqual(saved.logo);
  expect((await save(bob, saved)).status).toBe(403);
  expect((await catalog(bob)).profiles).toEqual([]);
  expect(
    (await save(alice, { ...saved, logo: undefined, name: 'Rename' })).status,
  ).toBe(200);
  expect((await catalog(alice)).profiles[0].logo).toEqual(saved.logo);
  expect((await save(alice, saved)).status).toBe(409);
  expect((await catalog(alice)).profiles[0]).toMatchObject({
    name: 'Rename',
    labels: profile.labels,
    id: saved.id,
  });
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', alice.user.id)
    .where('permissionSetKey', '=', 'office-acq-read-' + mid)
    .execute();
  expect((await catalog(alice)).profiles).toEqual([]);
  expect((await save(alice, saved)).status).toBe(403);
});
async function mailboxFixture(
  testApp: Parameters<typeof signIn>[0],
  q: import('@nocobase/db').QueryAdapter,
) {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: mid,
      slug: 'print',
      label: 'Print',
      ownerId: admin.user.id,
      programIndustries: '[]',
    })
    .execute();
  const credentials = { email: 'seller@example.test', password: randomUUID() };
  await post(
    admin,
    {
      ...credentials,
      name: 'Seller',
      roleScopes: { app: ['crm-sales-manager', 'office-acq-import-' + mid] },
    },
    '/users',
  );
  const actor = await signIn(testApp, credentials);
  const created = await post(actor, { name: 'Studio' }, '/companies');
  const companyId = (await created.json()).data.id;
  await q
    .insertInto('officeAcqMembers')
    .values({
      id: mid,
      mandateId: mid,
      companyId,
      externalId: mid,
      industry: 'print',
    })
    .execute();
  const at = new Date().toISOString();
  const accounts = [randomUUID(), randomUUID()];
  for (const accountId of accounts) {
    const address = accountId + '@example.test',
      id = randomUUID();
    await q
      .insertInto('mailAccounts')
      .values({
        id: accountId,
        userId: actor.user.id,
        address,
        providerType: 'imap-smtp',
        providerName: 'fixture',
        credentialReference: 'no-credential',
        scopes: '[]',
        status: 'active',
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    await q
      .insertInto('mailFolders')
      .values({
        id: randomUUID(),
        accountId,
        providerFolderId: 'INBOX',
        type: 'inbox',
        name: 'Inbox',
        kind: 'folder',
      })
      .execute();
    await q
      .insertInto('mailMessages')
      .values({
        id,
        accountId,
        providerMessageId: 'same',
        internetMessageId: '<same@example.test>',
        subject: 'Sample',
        text: 'Hi\nTel: 12345\n> Tel: other',
        sender: JSON.stringify({ address: 'lea+print@example.test' }),
        recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        references: '[]',
        sortAt: at,
        receivedAt: at,
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    await q
      .insertInto('mailMessageFolders')
      .values({ accountId, messageId: id, providerFolderId: 'INBOX' })
      .execute();
  }
  const call = async (body: unknown, operation = key()) => {
    const r = await post(actor, body, path, operation);
    expect(r.status).toBe(200);
    return (await r.json()).data;
  };
  return { actor, accounts, companyId, call };
}
test('P01 P02 P05 X03 X13 · native account isolation and single receipt', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, companyId, call } = await mailboxFixture(testApp, q);
  const list = () => call({ action: 'list' });
  const first = await list();
  expect(first.count).toBe(2);
  const countRequest = { action: 'list', filter: 'open', countOnly: true };
  expect(await call(countRequest)).toEqual({ complete: true, count: 2 });
  expect(
    (await post(actor, { ...countRequest, search: 'ignore' })).status,
  ).toBe(400);
  const row = first.rows[0];
  const detail = await call({ action: 'detail', id: row.id });
  expect(detail.profiles).toEqual([]);
  expect(detail.signature).toBeUndefined();
  expect(
    (
      await call({
        action: 'detail',
        id: row.id,
        signature: true,
        revision: row.revision,
      })
    ).signature,
  ).toHaveLength(1);
  const p = await call({
    action: 'save',
    profile: { ...blank(mid), accounts, companies: [companyId] },
  });
  expect((await list()).count).toBe(2);
  const selection = {
    id: row.id,
    revision: row.revision,
    profileId: p.id,
    profileRevision: p.revision,
    roleId: p.labels[0].id,
    companyId,
    newContact: 'Lea',
  };
  expect(
    (
      await post(actor, {
        action: 'preview',
        selection: { ...selection, roleId: randomUUID() },
      })
    ).status,
  ).toBe(403);
  const preview = await call({ action: 'preview', selection });
  const submit = { action: 'confirm', ...preview };
  const op = key();
  const receipt = await call(submit, op);
  expect(await call(submit, op)).toEqual(receipt);
  expect((await post(actor, submit)).status).toBe(409);
  expect((await list()).count).toBe(0);
  expect(await call(countRequest)).toEqual({ complete: true, count: 0 });
  expect(
    (await call({ action: 'history', profileId: p.id })).map(
      (r: { id: string }) => r.id,
    ),
  ).toEqual([row.id]);
  const contacts = await q
    .selectFrom('crmContacts')
    .selectAll()
    .where('companyId', '=', companyId)
    .execute();
  expect(contacts).toHaveLength(1);
  expect(contacts[0]).toMatchObject({
    id: receipt.contactId,
    email: 'lea+print@example.test',
  });
  const recordedActions = (await q.selectFrom('officeAssignmentLog').select('effect').execute())
    .map(row => (JSON.parse(String(row.effect)) as {action:string}).action).sort();
  expect(recordedActions).toEqual(['confirm', 'profileEdit']);
  await call({ action: 'undo', id: receipt.id });
  // Undo removes the assignment, the newly created CRM contact remains.
  expect((await list()).count).toBe(0);
  expect(await call({ action: 'history', profileId: p.id })).toEqual([]);
  expect((await post(actor, submit)).status).toBe(409);
});
test('P09 X05 X07 X11 · simultaneous choice, subscription and historical copies', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const src = await call({
    action: 'save',
    profile: { ...blank(mid), accounts },
  });
  const label = src.labels[0];
  const mapped = randomUUID();
  const originRef = {
    sourceId: src.id,
    sourceRevision: src.revision,
    template: { labelMap: { [label.id]: mapped } },
  };
  const target = await call({
    action: 'save',
    profile: { ...blank(mid), labels: [{ ...label, id: mapped }] },
    origin: originRef,
  });
  const catalog = await call({ action: 'catalog' });
  expect(catalog.templateLinks[target.id].base).toEqual(src.labels);
  expect(target.labels[0].id).toBe(mapped);
  expect(target.accounts).toEqual([]);
  const open = await call({ action: 'list' });
  const row = open.rows[0];
  const choice = await call({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      profileId: src.id,
      profileRevision: src.revision,
    },
  });
  const contenders = await Promise.all([
    post(actor, { action: 'confirm', ...choice }),
    post(actor, { action: 'confirm', ...choice }),
  ]);
  expect(contenders.map((r) => r.status).sort()).toEqual([200, 409]);
  const receipt = (await contenders.find((r) => r.ok)!.json()).data;
  const [message] = await call({ action: 'history', profileId: src.id });
  const shared = await call({ action: 'save', profile: blank(mid) });
  for (const [mode, dest] of [
    ['copy', target],
    ['share', shared],
  ] as const) {
    const request = {
      mode,
      sourceId: src.id,
      sourceRevision: src.revision,
      profileId: dest.id,
      profileRevision: dest.revision,
      messageId: message.id,
      revision: message.revision,
    };
    const { token } = await call({ action: 'inspect', request });
    const op = key(),
      body = { action: 'transfer', request, token };
    const result = await call(body, op);
    expect(await call(body, op)).toEqual(result);
    expect(await call({ action: 'archive', profileId: dest.id })).toMatchObject(
      [{ id: result.id, mode, subject: 'Sample' }],
    );
  }
  expect(await call({ action: 'history', profileId: target.id })).toEqual([]);
  await call({ action: 'undo', id: receipt.id });
  expect(await call({ action: 'archive', profileId: shared.id })).toEqual([]);
  const [copy] = await call({ action: 'archive', profileId: target.id });
  expect(copy.body).toContain('12345');
  expect((await call({ action: 'list' })).count).toBe(2);
  await call({ action: 'remove', profileId: target.id, id: copy.id });
  expect(await call({ action: 'archive', profileId: target.id })).toEqual([]);
  await call({ action: 'save', profile: { ...src, name: 'New version' } });
  expect(
    (await post(actor, { action: 'save', profile: target, origin: originRef }))
      .status,
  ).toBe(409);
});
test('X06 P07 X10 · native 10000 summaries, stable cursor, timezone, explicit help', async ({
  testApp,
  connection: { query: q },
  app,
}) => {
  const { accounts, actor, call } = await mailboxFixture(testApp, q);
  const at = '2026-03-29T01:30:00.000Z';
  for (let i = 0; i < 9998; i += 100) {
    const messages = Array.from({ length: Math.min(100, 9998 - i) }, (_, n) => {
      const id = randomUUID(),
        accountId = accounts[(i + n) % 2];
      return {
        id,
        accountId,
        providerMessageId: id,
        subject: 'Print ' + (i + n),
        text: 'synthetic',
        sender: JSON.stringify({ address: 'user@example.test' }),
        recipients: JSON.stringify({
          to: [{ address: accountId + '@example.test' }],
          cc: [],
          bcc: [],
        }),
        replyTo: '[]',
        attachments: '[]',
        references: '[]',
        sortAt: at,
        receivedAt: at,
        createdAt: at,
        updatedAt: at,
      };
    });
    await q.insertInto('mailMessages').values(messages).execute();
    await q
      .insertInto('mailMessageFolders')
      .values(
        messages.map(({ id, accountId }) => ({
          accountId,
          messageId: id,
          providerFolderId: 'INBOX',
        })),
      )
      .execute();
  }
  const { mailServiceToken } = await import('@nocobase/app-plugin-mail/server');
  const mail = app.container.resolve(mailServiceToken);
  const clock = performance.now();
  await mail.listMessages(
    { actorId: actor.user.id },
    { accountIds: accounts, limit: 40 },
  );
  const native = performance.now();
  const get = vi.spyOn(mail, 'getMessage');
  const page = await call({ action: 'list' });
  const loaded = performance.now();
  expect(page.count).toBe(10000);
  expect(page.rows).toHaveLength(40);
  const filtered = await call({
    action: 'list',
    account: accounts[0],
    search: 'Print 9900',
  });
  const searched = performance.now();
  expect(filtered.count).toBe(10000);
  expect(filtered.rows).toHaveLength(1);
  expect(get).not.toHaveBeenCalled();
  const row = page.rows[0];
  const detail = await call({ action: 'detail', id: row.id });
  const viewed = performance.now();
  expect(detail.signature).toBeUndefined();
  expect(
    (
      await call({
        action: 'detail',
        id: row.id,
        signature: true,
        revision: row.revision,
      })
    ).signature,
  ).toHaveLength(1);
  const second = await call({ action: 'list', cursor: page.cursor });
  expect(new Set([...page.rows, ...second.rows].map((m) => m.id)).size).toBe(
    80,
  );
  await call({
    action: 'later',
    id: row.id,
    revision: row.revision,
    until: new Date(Date.now() + 3600000).toISOString(),
    zone: 'Europe/Berlin',
  });
  const later = await call({ action: 'list', filter: 'later' });
  expect(later.count).toBe(9999);
  expect(later.rows.map((r: { id: string }) => r.id)).toEqual([row.id]);
  console.log(
    'X06 ms',
    JSON.stringify({
      native: native - clock,
      desk: loaded - native,
      filter: searched - loaded,
      detail: viewed - searched,
    }),
  );
}, 60000);
test('X04 P03 X01 · personal task, scoped record read, search, export and withdrawal', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, companyId, call } = await mailboxFixture(testApp, q);
  const response = await post(
    actor,
    { name: 'Personal', dueAt: '2027-03-28T01:30:00.000Z' },
    '/tasks',
  );
  expect(response.status).toBe(201);
  const taskId = (await response.json()).data.id;
  const catalog = await call({ action: 'catalog' });
  expect(catalog.tasks.map((t: { id: string }) => t.id)).toContain(taskId);
  const profile = await call({
    action: 'save',
    profile: {
      ...blank(mid),
      tasks: [taskId],
      companies: [companyId],
      domains: ['Example.test', 'Person+tag@EXAMPLE.test'],
    },
  });
  const query = { action: 'records', profileId: profile.id };
  expect(await call({ ...query, search: 'Studio' })).toHaveLength(1);
  expect(await call({ ...query, id: taskId })).toMatchObject([
    { id: taskId, kind: 'tasks', name: 'Personal' },
  ]);
  expect(await call({ ...query, export: true })).toHaveLength(2);
  expect((await post(actor, { ...query, id: randomUUID() })).status).toBe(403);
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', actor.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + mid)
    .execute();
  for (const filter of [
    {},
    { id: taskId },
    { search: 'Studio' },
    { export: true },
  ])
    expect((await post(actor, { ...query, ...filter })).status).toBe(403);
});
test('X13 X09 P02 · live option, shared preview, revoked rule and stable relationship', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, companyId, call } = await mailboxFixture(testApp, q);
  const base = blank(mid);
  const type = {
    ...base.labels[0],
    id: randomUUID(),
    kind: 'contact',
    name: 'Custom',
  };
  const profile = await call({
    action: 'save',
    profile: {
      ...base,
      accounts,
      companies: [companyId],
      domains: ['lea+print@example.test'],
      labels: [...base.labels, type],
    },
  });
  const [row] = (await call({ action: 'list' })).rows;
  const detail = await call({ action: 'detail', id: row.id });
  expect(detail.matches).toEqual([
    { profileId: profile.id, reason: 'address' },
  ]);
  expect(detail.profiles[0].labels[1].id).toBe(type.id);
  const selection = {
    id: row.id,
    revision: row.revision,
    profileId: profile.id,
    profileRevision: profile.revision,
    contactType: type.id,
    companyId,
    newContact: 'Lea',
    roleId: base.labels[0].id,
    future: true,
  };
  const before = await call({ action: 'preview', selection });
  const changed = await call({
    action: 'save',
    profile: {
      ...profile,
      labels: [...base.labels, { ...type, name: 'Revised', icon: 'camera' }],
    },
  });
  expect((await post(actor, { action: 'confirm', ...before })).status).toBe(
    409,
  );
  expect(await q.selectFrom('crmContacts').select('id').execute()).toHaveLength(
    0,
  );
  const next = await call({ action: 'detail', id: row.id });
  expect(next.profiles[0].labels[1]).toMatchObject({
    id: type.id,
    name: 'Revised',
    icon: 'camera',
  });
  const manual = await call({
    action: 'preview',
    selection: { ...selection, profileRevision: changed.revision },
  });
  const proposal = await call({
    action: 'preview',
    selection: { ...manual.selection, profileId: next.matches[0].profileId },
  });
  expect(proposal.selection).toEqual(manual.selection);
  const receipt = await call({ action: 'confirm', ...proposal });
  expect((await call({ action: 'catalog' })).profiles[0].contacts).toEqual([
    receipt.contactId,
  ]);
  const history = () => call({ action: 'history', profileId: profile.id });
  expect(await history()).toMatchObject([
    { operationId: receipt.id, roleId: base.labels[0].id, hasRule: true },
  ]);
  await call({ action: 'revokeRule', id: receipt.id });
  expect(await history()).toMatchObject([
    { operationId: receipt.id, hasRule: false },
  ]);
  const stale = await call({ action: 'catalog' });
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', actor.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + mid)
    .execute();
  expect(
    (await post(actor, { action: 'save', profile: stale.profiles[0] })).status,
  ).toBe(403);
  expect(
    (await call({ action: 'list' })).rows.map((r: { id: string }) => r.id),
  ).not.toContain(row.id);
});
test('X02 X08 X13 validated drafts and customer-bound units without workflow activation', async ({
  testApp,
  connection: { query: q },
}) => {
  const actor = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(actor);
  const call = async (body: unknown) => {
    const response = await post(actor, body);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  const flows = () =>
    Promise.all(
      ['officeFlowVersions', 'officeFlowStates', 'mailMessages'].map((name) =>
        q.selectFrom(name).selectAll().execute(),
      ),
    );
  const before = await flows();
  const companyIds: string[] = [];
  for (const [scope, slug, values] of [
    [mid, 'print', ['mm', 'EUR', '1.234,56', 'Guten Tag']],
    [other, 'events', ['hours', 'USD', '1,234.56', 'Hello']],
  ] as const) {
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug,
        label: slug,
        ownerId: actor.user.id,
        programIndustries: '[]',
      })
      .execute();
    const companyId = (
      await (await post(actor, { name: 'Studio' }, '/companies')).json()
    ).data.id;
    companyIds.push(companyId);
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: scope,
        mandateId: scope,
        companyId,
        externalId: scope,
        industry: slug,
      })
      .execute();
    const draft = { ...blank(scope), companies: [companyId], draft: true };
    const definition = await call({ action: 'definition' });
    expect(definition.options).toContain(scope);
    expect(definition.patchSchema.properties.profile.required.sort()).toEqual([
      'id',
      'revision',
      'scope',
    ]);
    expect(definition.patchSchema.properties.removeLogoId.type).toBe('string');
    expect(definition.patchSchema.properties).not.toHaveProperty('origin');
    expect(definition.schema.properties.profile.properties.labels.type).toBe(
      'array',
    );
    const preview = await call({ action: 'draftPreview', profile: draft });
    expect(
      await call({
        action: 'draftPreview',
        profile: { ...draft, name: 'Studio' },
      }),
    ).toEqual(preview);
    expect((await call({ action: 'catalog' })).profiles).toHaveLength(
      companyIds.length - 1,
    );
    const saved = await call({ action: 'save', profile: preview });
    const profile = await call({
      action: 'save',
      profile: { ...saved, draft: false },
    });
    const row = await q
      .selectFrom('officeProfileData')
      .select('model')
      .where('profileId', '=', profile.id)
      .executeTakeFirstOrThrow();
    const rules = ['unit', 'currency', 'number', 'salutation'].map(
      (kind, i) => ({
        kind,
        key: kind,
        id: randomUUID(),
        value: values[i],
        source: 'synthetic',
        customerId: companyId,
        scope: 'customer',
        priority: 1,
        approved: true,
        until: '',
      }),
    );
    await q
      .updateTable('officeProfileData')
      .set({
        model: JSON.stringify({ ...JSON.parse(String(row.model)), rules }),
      })
      .where('profileId', '=', profile.id)
      .execute();
    const query = { action: 'records', profileId: profile.id, id: companyId };
    expect(
      (await call(query))[0].rules.map((r: { value: string }) => r.value),
    ).toEqual(values);
    if (companyIds.length > 1)
      expect((await post(actor, { ...query, id: companyIds[0] })).status).toBe(
        403,
      );
    expect(await flows()).toEqual(before);
  }
});
test('P02 P05 later incoming rule attribution and response loss during undo', async ({
  testApp,
  connection: { query: q },
}) => {
  const { accounts, call } = await mailboxFixture(testApp, q);
  const p = await call({
    action: 'save',
    profile: { ...blank(mid), accounts },
  });
  const [row] = (await call({ action: 'list' })).rows;
  const preview = await call({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      profileId: p.id,
      profileRevision: p.revision,
      roleId: p.labels[0].id,
      future: true,
    },
  });
  const receipt = await call({ action: 'confirm', ...preview });
  const source = await q
    .selectFrom('mailMessages')
    .selectAll()
    .where('id', '=', row.id)
    .executeTakeFirstOrThrow();
  const id = randomUUID(),
    at = new Date(Date.now() + 3000).toISOString();
  await q
    .insertInto('mailMessages')
    .values({
      ...source,
      id,
      providerMessageId: id,
      internetMessageId: id,
      receivedAt: at,
      sortAt: at,
    })
    .execute();
  await q
    .insertInto('mailMessageFolders')
    .values({
      accountId: row.account,
      messageId: id,
      providerFolderId: 'INBOX',
    })
    .execute();
  expect(
    (await call({ action: 'history', profileId: p.id })).map(
      (r: { id: string }) => r.id,
    ),
  ).toEqual([id, row.id]);
  expect((await call({ action: 'list' })).count).toBe(1);
  const undo = { action: 'undo', id: receipt.id },
    operation = key();
  const response = await call(undo, operation);
  expect(await call(undo, operation)).toEqual(response);
  expect(
    await q.selectFrom('officeAssignmentLog').select('id').execute(),
  ).toHaveLength(2);
  expect((await call({ action: 'list' })).count).toBe(3);
  expect(await call({ action: 'history', profileId: p.id })).toEqual([]);
});
test('P07 folder transitions, quarantine and fresh arrival after archive', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call } = await mailboxFixture(testApp, q);
  const [row] = (await call({ action: 'list' })).rows;
  for (const [providerFolderId, type, name] of [
    ['Filed', 'archive', 'Filed'],
    ['Hold', 'custom', 'AI Office Quarantine'],
  ]) {
    await q
      .insertInto('mailFolders')
      .values({
        id: randomUUID(),
        accountId: row.account,
        providerFolderId,
        type,
        name,
        kind: 'folder',
      })
      .execute();
  }
  const move = async (providerFolderId: string, count: number) => {
    await q
      .updateTable('mailMessageFolders')
      .set({ providerFolderId })
      .where('messageId', '=', row.id)
      .execute();
    const page = await call({ action: 'list' });
    expect(page.complete).toBe(true);
    expect(page.count).toBe(count);
    expect(
      page.rows.filter((item: { id: string }) => item.id === row.id),
    ).toHaveLength(count - 1);
  };
  await move('Filed', 1);
  await move('Hold', 1);
  expect((await post(actor, { action: 'detail', id: row.id })).status).toBe(
    403,
  );
  await move('INBOX', 2);
  expect((await call({ action: 'detail', id: row.id })).id).toBe(row.id);
});
test('P05 X01 two distinct actors, independent targets, mailbox delegation and withdrawal', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const manager = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(manager);
  const request = async (body: unknown) => {
    const r = await post(manager, body);
    expect(r.status).toBe(200);
    return (await r.json()).data;
  };
  expect((await request({ action: 'list' })).rows).toEqual([]);
  const account = accounts[0];
  const grant = {
    action: 'responsibility',
    delegate: manager.user.id,
    account,
  };
  const result = await call(grant);
  const team = await request({ action: 'catalog' });
  expect(team.accounts).toEqual([
    expect.objectContaining({ id: account, team: true }),
  ]);
  const ownerProfile = await call({
    action: 'save',
    profile: { ...blank(mid), accounts },
  });
  const teamProfile = await request({
    action: 'save',
    profile: { ...blank(mid), accounts: [account] },
  });
  const decision = async (
    send: typeof call,
    p: { id: string; revision: number },
  ) => {
    const [row] = (await send({ action: 'list', account })).rows;
    return send({
      action: 'preview',
      selection: {
        id: row.id,
        revision: row.revision,
        profileId: p.id,
        profileRevision: p.revision,
      },
    });
  };
  const ownerChoice = await decision(call, ownerProfile);
  const teamChoice = await decision(request, teamProfile);
  const contestants = await Promise.all([
    post(actor, { action: 'confirm', ...ownerChoice }),
    post(manager, { action: 'confirm', ...teamChoice }),
  ]);
  expect(contestants.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    await q.selectFrom('officeAssignmentLog').selectAll().execute(),
  ).toHaveLength(1);
  expect((await call({ action: 'list' })).count).toBe(1);
  expect((await request({ action: 'list' })).count).toBe(0);
  const winner = contestants[0].ok ? call : request;
  const receipt = (await (await contestants.find((r) => r.ok)!).json()).data;
  await winner({ action: 'undo', id: receipt.id });
  const stale = await decision(request, teamProfile);
  await call({ ...grant, remove: result.id });
  expect((await request({ action: 'catalog' })).accounts).toEqual([]);
  expect((await post(manager, { action: 'confirm', ...stale })).status).toBe(
    403,
  );
  expect((await call({ action: 'list' })).count).toBe(2);
});
test('P07 P05 owner snooze stays personal during a delegated decision and return', async ({
  testApp,
  connection: { query: q },
}) => {
  const { accounts, call } = await mailboxFixture(testApp, q);
  const manager = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(manager);
  const request = async (body: unknown) => {
    const r = await post(manager, body);
    expect(r.status).toBe(200);
    return (await r.json()).data;
  };
  const account = accounts[0];
  await call({ action: 'responsibility', delegate: manager.user.id, account });
  const p = await request({
    action: 'save',
    profile: { ...blank(mid), accounts: [account] },
  });
  const [msg] = (await call({ action: 'list', account })).rows;
  await call({
    action: 'later',
    id: msg.id,
    revision: msg.revision,
    until: new Date(Date.now() + 3600000).toISOString(),
    zone: 'Europe/Berlin',
  });
  const [row] = (await request({ action: 'list' })).rows;
  expect(row.id).toBe(msg.id);
  expect(row.later).toBeUndefined();
  const choice = await request({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      profileId: p.id,
      profileRevision: p.revision,
    },
  });
  const receipt = await request({ action: 'confirm', ...choice });
  expect((await call({ action: 'list', filter: 'later' })).rows).toEqual([]);
  await request({ action: 'undo', id: receipt.id });
  const other = await call({
    action: 'save',
    profile: { ...blank(mid), accounts },
  });
  const [returned] = (await call({ action: 'list', account })).rows;
  const preview = await call({
    action: 'preview',
    selection: {
      id: returned.id,
      revision: returned.revision,
      profileId: other.id,
      profileRevision: other.revision,
    },
  });
  await call({ action: 'confirm', ...preview });
  expect((await request({ action: 'list' })).rows).toEqual([]);
});

test('X06 P07 native comparison with concurrent insertion and removed cursor row', async ({
  testApp,
  connection: { query: q },
  app,
}) => {
  const { accounts, actor, call } = await mailboxFixture(testApp, q);
  const at = '2026-03-29T01:30:00.000Z';
  for (let i = 0; i < 9998; i += 100) {
    const messages = Array.from({ length: Math.min(100, 9998 - i) }, (_, n) => {
      const id = randomUUID(),
        accountId = accounts[(i + n) % 2];
      return {
        id,
        accountId,
        providerMessageId: id,
        subject: 'Print ' + (i + n),
        text: 'synthetic',
        sender: JSON.stringify({ address: 'user@example.test' }),
        recipients: JSON.stringify({
          to: [{ address: accountId + '@example.test' }],
          cc: [],
          bcc: [],
        }),
        replyTo: '[]',
        attachments: '[]',
        references: '[]',
        sortAt: at,
        receivedAt: at,
        createdAt: at,
        updatedAt: at,
      };
    });
    await q.insertInto('mailMessages').values(messages).execute();
    await q
      .insertInto('mailMessageFolders')
      .values(
        messages.map(({ id, accountId }) => ({
          accountId,
          messageId: id,
          providerFolderId: 'INBOX',
        })),
      )
      .execute();
  }
  const { mailServiceToken } = await import('@nocobase/app-plugin-mail/server');
  const mail = app.container.resolve(mailServiceToken);
  const begin = performance.now();
  const base = await mail.listMessages(
    { actorId: actor.user.id },
    { accountIds: accounts, limit: 40 },
  );
  const first = performance.now();
  await mail.getMessage(
    { actorId: actor.user.id },
    base.items[0].accountId,
    base.items[0].id,
  );
  const second = performance.now();
  const page = await call({ action: 'list' });
  const third = performance.now();
  await call({ action: 'detail', id: page.rows[0].id });
  const end = performance.now();
  process.stdout.write(
    'C2-measure-ms ' +
      JSON.stringify([
        first - begin,
        second - first,
        third - second,
        end - third,
      ]) +
      '\n',
  );
  const original = await call({ action: 'list', cursor: page.cursor });
  const boundary = page.rows.at(-1);
  await q
    .deleteFrom('mailMessageFolders')
    .where('messageId', '=', boundary.id)
    .execute();
  const source = await q
    .selectFrom('mailMessages')
    .selectAll()
    .where('id', '=', boundary.id)
    .executeTakeFirstOrThrow();
  const id = randomUUID(),
    now = new Date(Date.now() + 1000).toISOString();
  await q
    .insertInto('mailMessages')
    .values({
      ...source,
      id,
      providerMessageId: id,
      internetMessageId: id,
      receivedAt: now,
      sortAt: now,
    })
    .execute();
  await q
    .insertInto('mailMessageFolders')
    .values({
      accountId: boundary.account,
      messageId: id,
      providerFolderId: 'INBOX',
    })
    .execute();
  const continued = await call({ action: 'list', cursor: page.cursor });
  expect(continued.rows).toEqual(original.rows);
  expect((await call({ action: 'list' })).rows[0].id).toBe(id);
  expect(
    (
      await post(actor, {
        action: 'list',
        cursor: page.cursor,
        search: 'different',
      })
    ).status,
  ).toBe(409);
}, 60000);
test('P04 X09 X13 import into two profiles, replay and revoke without widening CRM', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, companyId, accounts, call } = await mailboxFixture(testApp, q);
  const { reviewImport, importChanges, mapImportColumns } =
    await import('../../client/c-import.js');
  const { readProfileFile } = await import('../../client/c-import-source.js');
  const contactIds: string[] = [];
  for (const name of ['Anna', 'Ben']) {
    const r = await post(
      actor,
      { name, email: name + '@example.test', companyId },
      '/contacts',
    );
    expect(r.status).toBe(201);
    const contactId = (await r.json()).data.id;
    contactIds.push(contactId);
    await q
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId: mid,
        companyId,
        contactId,
        externalId: randomUUID(),
      })
      .execute();
  }
  const csv = [
    'companyId,contactId,email',
    companyId + ',' + contactIds[0] + ',',
    companyId + ',' + contactIds[0] + ',',
    ',,noaddress',
    companyId + ',' + contactIds[1] + ',',
  ].join('\n');
  const table = await readProfileFile(
    new File([csv], 'two.csv'),
    'utf-8',
    'comma',
  );
  const map = mapImportColumns(table.columns);
  const first = await call({
    action: 'save',
    profile: { ...blank(mid), accounts },
  });
  const second = await call({
    action: 'save',
    profile: blank(mid),
    origin: { sourceId: first.id, sourceRevision: first.revision },
  });
  const original = await q.selectFrom('officeAcqPeople').selectAll().execute();
  for (const [i, p] of [first, second].entries()) {
    const catalog = await call({ action: 'catalog' });
    const rows = reviewImport(table, map, p, catalog);
    expect(rows.map((r) => r.status)).toEqual([
      'new',
      'existing',
      'invalid',
      'new',
    ]);
    const selected = new Set(i ? [5] : [2, 3, 4]);
    const changes = importChanges(rows, selected, p);
    const saved = await call({ action: 'save', profile: { ...p, ...changes } });
    expect(saved.companies).toEqual([companyId]);
    expect(saved.contacts).toEqual([contactIds[i]]);
    expect(
      importChanges(reviewImport(table, map, saved, catalog), selected, saved),
    ).toEqual({});
    expect(
      (await call({ action: 'records', profileId: p.id })).map(
        (r: { id: string }) => r.id,
      ),
    ).toEqual([companyId, contactIds[i]]);
  }
  expect(await q.selectFrom('officeAcqPeople').selectAll().execute()).toEqual(
    original,
  );
  await q
    .deleteFrom('officeAcqPeople')
    .where('contactId', '=', contactIds[0])
    .execute();
  expect(
    (
      await post(actor, {
        action: 'records',
        profileId: first.id,
        id: contactIds[0],
      })
    ).status,
  ).toBe(403);
  expect(
    await call({ action: 'records', profileId: second.id, id: contactIds[1] }),
  ).toHaveLength(1);
});
test('X07 fault after CRM creation rolls back company membership and all side effects', async ({
  testApp,
  connection: { query: q },
  app,
}) => {
  const { call, accounts, actor } = await mailboxFixture(testApp, q);
  const { crmToken } = await import('../../server/providers/crm/index.js');
  const service = app.container.resolve(crmToken);
  const p = await call({
    action: 'save',
    profile: { ...blank(mid), accounts },
  });
  const [row] = (await call({ action: 'list' })).rows;
  const preview = await call({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      roleId: p.labels[0].id,
      profileRevision: p.revision,
      profileId: p.id,
      newCompany: 'Rollback',
      newContact: 'Undo',
    },
  });
  const original = service.save.bind(service);
  const fault = vi
    .spyOn(service, 'save')
    .mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new Error('test interruption before relationship');
    });
  const operation = key();
  const response = await post(
    actor,
    { action: 'confirm', ...preview },
    path,
    operation,
  );
  expect(fault).toHaveBeenCalledOnce();
  fault.mockRestore();
  expect(response.status).toBeGreaterThanOrEqual(500);
  expect(
    await q.selectFrom('crmCompanies').select('id').execute(),
  ).toHaveLength(1);
  expect(
    await q.selectFrom('officeAcqMembers').select('id').execute(),
  ).toHaveLength(1);
  expect(
    await q.selectFrom('officeAssignmentLog').select('id').execute(),
  ).toHaveLength(0);
  expect((await call({ action: 'list' })).balance).toEqual({
    open: 2,
    assigned: 0,
    later: 0,
    visible: 2,
  });
  const receipt = await call({ action: 'confirm', ...preview }, operation);
  expect(receipt.companyId).toBeTruthy();
  expect(
    await q.selectFrom('officeAcqMembers').select('id').execute(),
  ).toHaveLength(2);
  expect(
    await q.selectFrom('officeAcqPeople').select('id').execute(),
  ).toHaveLength(1);
});
test('P02 guarded forward, shared service, functional address and competing bindings', async ({
  testApp,
  connection: { query: q },
}) => {
  const { call, accounts, actor } = await mailboxFixture(testApp, q);
  const account = accounts[0];
  const profiles = await Promise.all(
    [0, 1].map(async () =>
      call({ action: 'save', profile: { ...blank(mid), accounts } }),
    ),
  );
  const list = () => call({ action: 'list', account });
  const [first] = (await list()).rows;
  const original = await q
    .selectFrom('mailMessages')
    .selectAll()
    .where('id', '=', first.id)
    .executeTakeFirstOrThrow();
  const add = async (address: string, subject: string, delta: number) => {
    const id = randomUUID(),
      at = new Date(Date.now() + delta).toISOString();
    await q
      .insertInto('mailMessages')
      .values({
        ...original,
        id,
        providerMessageId: id,
        internetMessageId: id,
        receivedAt: at,
        sortAt: at,
        subject,
        sender: JSON.stringify({ address }),
      })
      .execute();
    await q
      .insertInto('mailMessageFolders')
      .values({ accountId: account, messageId: id, providerFolderId: 'INBOX' })
      .execute();
    return id;
  };
  const address = first.address;
  await add(address, 'second', -1000);
  for (const [index, row] of (await list()).rows.entries()) {
    const p = profiles[index];
    const decision = await call({
      action: 'preview',
      selection: {
        id: row.id,
        revision: row.revision,
        profileRevision: p.revision,
        profileId: p.id,
        future: true,
      },
    });
    await call({ action: 'confirm', ...decision });
  }
  await add(address, 'competition', 2000);
  await add(address, 'Fwd: forwarded', 3000);
  await add('demo-d9298a10d1@demo-591bfe88c8.example', 'free', 4000);
  await add('info@example.test', 'group', 5000);
  const page = await list();
  expect(page.rows).toHaveLength(4);
  expect(page.balance).toEqual({ visible: 7, assigned: 2, open: 5, later: 0 });
  expect(page.rows.at(-1).ambiguous).toBe(true);
  for (const row of page.rows.slice(0, 3)) {
    expect(row.manualOnly).toBe(true);
    const p = profiles[0];
    expect(
      (
        await post(actor, {
          action: 'preview',
          selection: {
            id: row.id,
            revision: row.revision,
            profileRevision: p.revision,
            profileId: p.id,
            future: true,
          },
        })
      ).status,
    ).toBe(403);
  }
});
test('P01 P08 X04 integrated double native sync, team-free copy, module and schema evidence', async ({
  testApp,
  connection: { query: q },
  database,
  app,
}) => {
  const { profileSchemaEvidence } =
    await import('../../server/providers/crm/railway-start-evidence.js');
  expect(await profileSchemaEvidence(database)).toBe(
    '023-028 recorded and readable',
  );
  const { call, accounts, companyId } = await mailboxFixture(testApp, q);
  const { createRequire } = await import('node:module');
  const { dirname, join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const base = dirname(
    createRequire(import.meta.url).resolve(
      '@nocobase/app-plugin-mail/package.json',
    ),
  );
  const { mailStoreToken } = (await import(
    pathToFileURL(join(base, 'dist/server/tokens.js')).href
  )) as typeof import('../../node_modules/@nocobase/app-plugin-mail/dist/server/tokens.js');
  const store = app.container.resolve(mailStoreToken);
  const accountId = accounts[0];
  const original = (await call({ action: 'list', account: accountId })).rows[0];
  const receivedAt = original.received;
  const batch: Parameters<typeof store.commitSyncBatch>[0] = {
    accountId,
    folders: [
      {
        providerFolderId: 'INBOX',
        name: 'Inbox',
        type: 'inbox',
        kind: 'folder',
      },
    ],
    messages: [
      {
        providerMessageId: 'same',
        providerFolderIds: ['INBOX'],
        from: { address: original.address },
        to: [{ address: original.alias }],
        cc: [],
        bcc: [],
        replyTo: [],
        references: [],
        subject: 'Synced',
        text: 'Hi',
        receivedAt,
        read: false,
        starred: false,
        draft: false,
        attachments: [],
      },
    ],
    deletedProviderMessageIds: [],
    nextCursor: { version: '1', value: 'c1' },
  };
  await store.commitSyncBatch(batch);
  await store.commitSyncBatch(batch);
  const listed = await call({ action: 'list' });
  expect(listed.count).toBe(2);
  expect(
    listed.rows.filter((r: { id: string }) => r.id === original.id),
  ).toHaveLength(1);
  const source = await call({
    action: 'save',
    profile: { ...blank(mid), accounts: [accountId], companies: [companyId] },
  });
  const target = await call({
    action: 'save',
    profile: { ...blank(mid), companies: [companyId] },
    origin: { sourceId: source.id, sourceRevision: source.revision },
  });
  const view = await call({ action: 'transferPlanLoad', profileId: target.id });
  expect(
    view.accounts.find((a: { id: string }) => a.id === accountId),
  ).toBeUndefined();
  const off = { mode: 'off' };
  const saved = await call({
    action: 'transferPlanSave',
    profileId: target.id,
    profileRevision: target.revision,
    sourceId: source.id,
    sourceRevision: source.revision,
    revision: view.revision,
    choices: { inbox: off, drafts: off, filing: off },
  });
  expect(saved.states.inbox).toBe('off');
  const modules = await call({
    action: 'profileModules',
    profileId: target.id,
    profileRevision: target.revision,
    module: 'chatSources',
  });
  expect(modules.rows.map((r: { id: string }) => r.id)).toContain(companyId);
  expect((await call({ action: 'list' })).count).toBe(2);
});
test('X11 P04 explicit company share stays read-only across local rename and revocation', async ({
  testApp,
  connection: { query: q },
  database,
}) => {
  const { profileSchemaEvidence } =
    await import('../../server/providers/crm/railway-start-evidence.js');
  expect(await profileSchemaEvidence(database)).toBe(
    '023-028 recorded and readable',
  );
  const { call, actor, companyId } = await mailboxFixture(testApp, q);
  const manager = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(manager);
  const request = async (body: unknown) => {
    const response = await post(manager, body);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  const src = await call({
    action: 'save',
    profile: { ...blank(mid), companies: [companyId] },
  });
  const dest = await request({ action: 'save', profile: blank(mid) });
  const from = { profileId: src.id, profileRevision: src.revision },
    to = { profileId: dest.id, profileRevision: dest.revision };
  const input = {
    action: 'offerCompany',
    ...from,
    company: companyId,
    recipient: manager.user.id,
    destination: dest.id,
  };
  const operation = key();
  const issued = await call(input, operation);
  expect(await call(input, operation)).toEqual(issued);
  const query = { action: 'sharedCompanies', ...to };
  expect(await request(query)).toMatchObject([
    { id: issued.id, company: companyId, name: 'Studio' },
  ]);
  const edit = {
    action: 'captionCompany',
    ...to,
    id: issued.id,
    caption: 'Local',
    revision: 1,
  };
  expect((await post(actor, { ...edit, ...from })).status).toBe(403);
  await request(edit);
  expect(await request(query)).toMatchObject([
    { caption: 'Local', name: 'Studio', company: companyId },
  ]);
  expect(await request({ action: 'records', profileId: dest.id })).toEqual([]);
  const [visible] = await call({ action: 'sharedCompanies', ...from });
  expect(visible.caption).toBeUndefined();
  await call({
    action: 'revokeCompany',
    ...from,
    id: issued.id,
    revision: visible.revision,
  });
  expect(await request(query)).toEqual([]);
  expect((await post(manager, { ...edit, revision: 2 })).status).toBe(403);
  expect(await call({ action: 'records', profileId: src.id })).toMatchObject([
    { id: companyId, name: 'Studio' },
  ]);
});

test('T10 moves one original atomically after review, preserves both log entries and stops stale or revoked requests', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const profile = async (name: string) =>
    call({ action: 'save', profile: { ...blank(mid), accounts, name } });
  const a = await profile('Nord'),
    b = await profile('Süd');
  const original = await q
    .selectFrom('mailMessages')
    .selectAll()
    .orderBy('id')
    .execute();
  const [mail] = (await call({ action: 'list' })).rows;
  const preview = await call({
    action: 'preview',
    selection: {
      id: mail.id,
      revision: mail.revision,
      profileId: a.id,
      profileRevision: a.revision,
    },
  });
  const receipt = await call({ action: 'confirm', ...preview });
  const history = (profileId: string) =>
    call({ action: 'history', profileId, moves: true });
  const [entry] = await history(a.id);
  expect(entry.move).toMatchObject({
    from: {
      operationId: receipt.id,
      account: mail.account,
      profileId: a.id,
      profileRevision: a.revision,
    },
    targets: [{ id: b.id }],
  });
  const originalRead = {
    action: 'assignedMail',
    source: {
      profileId: a.id,
      id: mail.id,
      account: mail.account,
      revision: entry.revision,
    },
  };
  const initial = await call(originalRead);
  const selection = {
    id: mail.id,
    revision: entry.revision,
    moveFrom: entry.move.from,
    profileId: b.id,
    profileRevision: b.revision,
  };
  const check = (patch: object) =>
    post(actor, { action: 'preview', selection: { ...selection, ...patch } });
  expect((await check({ profileId: a.id })).status).toBe(403);
  expect((await check({ future: true })).status).toBe(403);
  expect(
    (
      await check({
        moveFrom: { ...entry.move.from, profileRevision: a.revision + 1 },
      })
    ).status,
  ).toBe(409);
  const proposal = await call({ action: 'preview', selection });
  expect(await history(a.id)).toEqual([entry]);
  expect(await history(b.id)).toEqual([]);
  const submit = { action: 'confirm', ...proposal };
  const operation = key();
  const moved = await call(submit, operation);
  expect(await call(submit, operation)).toEqual(moved);
  expect((await post(actor, submit)).status).toBe(409);
  expect((await post(actor, originalRead)).status).toBe(403);
  expect(await history(a.id)).toEqual([]);
  const [after] = await history(b.id);
  expect(after).toMatchObject({
    id: mail.id,
    account: mail.account,
    operationId: moved.id,
  });
  expect(after.revision).not.toEqual(entry.revision);
  expect(
    await call({
      ...originalRead,
      source: {
        ...originalRead.source,
        profileId: b.id,
        revision: after.revision,
      },
    }),
  ).toMatchObject({ body: initial.body, profile: { id: b.id } });
  const back = await call({
    action: 'preview',
    selection: {
      id: mail.id,
      revision: after.revision,
      moveFrom: after.move.from,
      profileId: a.id,
      profileRevision: a.revision,
    },
  });
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', actor.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + mid)
    .execute();
  expect((await post(actor, { action: 'confirm', ...back })).status).toBe(403);
  expect(
    await q.selectFrom('officeMessageTargets').selectAll().execute(),
  ).toMatchObject([{ profileId: b.id, messageId: mail.id }]);
  expect(
    await q.selectFrom('mailMessages').selectAll().orderBy('id').execute(),
  ).toEqual(original);
  expect(
    await q.selectFrom('officeProfileHistory').selectAll().execute(),
  ).toEqual([]);
  const logs = await q
    .selectFrom('officeAssignmentLog')
    .select('effect')
    .execute();
  expect(logs).toHaveLength(2);
  expect(logs.map((row) => JSON.parse(String(row.effect)))).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ operationId: receipt.id, profileId: a.id }),
      expect.objectContaining({
        operationId: moved.id,
        profileId: b.id,
        moveFrom: entry.move.from,
      }),
    ]),
  );
});

test('T10 moves exclude linked messages and a new dependency invalidates a reviewed change', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const a = await call({
    action: 'save',
    profile: { ...blank(mid), accounts, name: 'Quelle' },
  });
  const b = await call({
    action: 'save',
    profile: { ...blank(mid), accounts, name: 'Ziel' },
  });
  const shared = await call({
    action: 'save',
    profile: { ...blank(mid), name: 'Freigabe' },
  });
  const { rows } = await call({ action: 'list' });
  for (const [i, row] of rows.entries()) {
    const decision = await call({
      action: 'preview',
      selection: {
        id: row.id,
        revision: row.revision,
        profileId: a.id,
        profileRevision: a.revision,
        ...(i === 1 && { roleId: a.labels[0].id }),
      },
    });
    await call({ action: 'confirm', ...decision });
  }
  const history = () =>
    call({ action: 'history', profileId: a.id, moves: true });
  const [plain, linked] = (await history()).sort(
    (x: { roleId?: string }, y: { roleId?: string }) =>
      Number(!!x.roleId) - Number(!!y.roleId),
  );
  expect(plain.move).toBeDefined();
  expect(linked.move).toBeUndefined();
  const proposal = await call({
    action: 'preview',
    selection: {
      moveFrom: plain.move.from,
      id: plain.id,
      revision: plain.revision,
      profileId: b.id,
      profileRevision: b.revision,
    },
  });
  const request = {
    mode: 'share',
    sourceId: a.id,
    sourceRevision: a.revision,
    profileId: shared.id,
    profileRevision: shared.revision,
    messageId: plain.id,
    revision: plain.revision,
  };
  const { token } = await call({ action: 'inspect', request });
  const receipt = await call({ action: 'transfer', request, token });
  expect((await post(actor, { action: 'confirm', ...proposal })).status).toBe(
    409,
  );
  expect((await history()).every((m: { move?: unknown }) => !m.move)).toBe(
    true,
  );
  expect(await call({ action: 'archive', profileId: shared.id })).toMatchObject(
    [{ id: receipt.id, mode: 'share' }],
  );
  expect(await call({ action: 'history', profileId: b.id })).toEqual([]);
});

test('Personal Gmail assignment excludes only unique current acquisition links', async ({
  testApp,
  connection: { query: q },
}) => {
  const { accounts, companyId, call } = await mailboxFixture(testApp, q);
  const gmailId = 'abcdef0123456789';
  await q
    .updateTable('mailAccounts')
    .set({ providerType: 'office-gmail' })
    .where('id', '=', accounts[0])
    .execute();
  await q
    .updateTable('mailMessages')
    .set({ providerMessageId: gmailId })
    .where('accountId', 'in', accounts)
    .execute();
  const list = () => call({ action: 'list' });
  const before = await list();
  expect(before.count).toBe(2);
  expect(
    before.rows.find((row: { account: string }) => row.account === accounts[0])
      .manualOnly,
  ).toBe(true);
  const event = (eventKey: string, revision: number, company: string) =>
    q
      .insertInto('officeAcqEvents')
      .values({
        id: randomUUID(),
        mandateId: mid,
        eventKey,
        revision,
        companyId: company,
        at: '2026-12-24T11:00',
        payload: JSON.stringify({
          gmailId,
          at: '2026-12-24T11:00',
          kind: 'EIN',
        }),
      })
      .execute();
  await event('first', 1, companyId);
  expect(
    (await list()).rows.map((r: { account: string }) => r.account),
  ).toEqual([accounts[1]]);
  await q
    .updateTable('mailAccounts')
    .set({ providerType: 'office-gmail' })
    .where('id', '=', accounts[1])
    .execute();
  expect((await list()).count).toBe(2);
  await q
    .updateTable('mailAccounts')
    .set({ providerType: 'imap-smtp' })
    .where('id', '=', accounts[1])
    .execute();
  await event('second', 1, companyId);
  expect((await list()).count).toBe(2);
  await event('first', 2, '');
  await event('second', 2, '');
  expect((await list()).count).toBe(2);
});

test('Profile drop proposes signature fields, binds types and saves exactly once', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const company = randomUUID(),
    contact = randomUUID();
  const p = blank(mid);
  p.labels = [
    { ...p.labels[0], name: 'Kunde', kind: 'company', id: company },
    {
      ...p.labels[0],
      name: 'Einkauf',
      kind: 'contact',
      id: contact,
      related: [company],
    },
  ];
  const saved = await call({ action: 'save', profile: { ...p, accounts } });
  await q
    .updateTable('mailMessages')
    .set({
      text: 'Hallo\n-- \nName: Lea\nFirma: Verlag\nTelefon: +49 12345\nPosition: Leitung\nWebsite: https://verlag.example.test\nAdresse: Markt 1\n> Firma: Andere',
    })
    .where('accountId', 'in', accounts)
    .execute();
  const row = (await call({ action: 'list' })).rows[0];
  const detail = await call({
    action: 'detail',
    id: row.id,
    signature: true,
    revision: row.revision,
  });
  const selection = assignmentPlan(
    detail,
    detail.profiles[0],
    await call({ action: 'catalog' }),
  );
  expect(selection).toMatchObject({
    profileId: saved.id,
    contactType: contact,
    companyType: company,
    phone: '+49 12345',
    jobTitle: 'Leitung',
    newCompany: 'Verlag',
    newContact: 'Lea',
    address: 'Markt 1',
  });
  expect(
    (
      await post(actor, {
        action: 'preview',
        selection: { ...selection, companyType: undefined },
      })
    ).status,
  ).toBe(403);
  const review = await call({ action: 'preview', selection });
  expect(
    (
      await post(actor, {
        action: 'confirm',
        ...review,
        selection: { ...selection, phone: '999' },
      })
    ).status,
  ).toBe(409);
  expect(await q.selectFrom('crmContacts').selectAll().execute()).toHaveLength(
    0,
  );
  const op = key(),
    submit = { action: 'confirm', ...review };
  const receipt = await call(submit, op);
  expect(await call(submit, op)).toEqual(receipt);
  expect(await q.selectFrom('crmContacts').selectAll().execute()).toMatchObject(
    [{ phone: '+4912345', jobTitle: 'Leitung', companyId: receipt.companyId }],
  );
  expect(
    await q
      .selectFrom('crmCompanies')
      .selectAll()
      .where('id', '=', receipt.companyId)
      .executeTakeFirst(),
  ).toMatchObject({
    name: 'Verlag',
    address: 'Markt 1',
    website: 'https://verlag.example.test',
  });
  expect((await call({ action: 'list' })).count).toBe(0);
  expect(await q.selectFrom('mailMessages').selectAll().execute()).toHaveLength(
    2,
  );
});

test('M01 · an email field alone does not establish a confirmed person even for its owner', async ({
  testApp,
  connection: { query: q },
}) => {
  const { accounts, call } = await mailboxFixture(testApp, q);
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const profileId = randomUUID();
  const model = {
    info: { name: 'Privat', kind: 1, private: true },
    tables: [
      {
        id: randomUUID(),
        name: 'Kontakte',
        kind: 'Kontakt',
        fields: [
          {
            id: randomUUID(),
            name: 'E-Mail',
            type: 'Text',
            read: true,
            write: true,
            options: {
              fieldEN: 'Email',
              choices: '',
              currency: '',
              relation: '',
              mandatory: false,
              initial: '',
              recordValue: 'Lea+Print@example.test',
              visible: ['Vertrieb', 'Leitung'],
              legacy: false,
            },
          },
        ],
      },
    ],
    receipts: [],
  };
  await q
    .insertInto('officeProfileData')
    .values({
      profileId,
      ownerId: admin.user.id,
      revision: 1,
      model: JSON.stringify(model),
    })
    .execute();
  expect((await call({ action: 'list' })).count).toBe(2);
  await q
    .updateTable('mailAccounts')
    .set({ userId: admin.user.id })
    .where('id', 'in', accounts)
    .execute();
  const count = async () =>
    (await (await post(admin, { action: 'list' })).json()).data.count;
  expect(await count()).toBe(2);
  model.tables[0].fields[0].read = false;
  await q
    .updateTable('officeProfileData')
    .set({ revision: 2, model: JSON.stringify(model) })
    .where('profileId', '=', profileId)
    .execute();
  expect(await count()).toBe(2);
});

test('M07 · one confirmed person without employer survives reopening and mail undo', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const base = blank(mid);
  const type = {
    ...base.labels[0],
    id: randomUUID(),
    kind: 'contact',
    name: 'Privatperson',
  };
  const p = await call({
    action: 'save',
    profile: { ...base, accounts, labels: [...base.labels, type] },
  });
  const [row] = (await call({ action: 'list' })).rows;
  const selection = {
    id: row.id,
    revision: row.revision,
    profileId: p.id,
    profileRevision: p.revision,
    newContact: 'Lea',
  };
  for (const invalid of [undefined, randomUUID(), base.labels[0].id]) {
    expect(
      (
        await post(actor, {
          action: 'preview',
          selection: { ...selection, contactType: invalid },
        })
      ).status,
    ).toBe(403);
  }
  const preview = await call({
    action: 'preview',
    selection: { ...selection, contactType: type.id },
  });
  expect(await q.selectFrom('crmContacts').selectAll().execute()).toHaveLength(
    0,
  );
  const submit = { action: 'confirm', ...preview };
  const operation = key();
  const receipt = await call(submit, operation);
  expect(await call(submit, operation)).toEqual(receipt);
  expect(await q.selectFrom('crmContacts').selectAll().execute()).toMatchObject(
    [{ id: receipt.contactId, companyId: null, name: 'Lea' }],
  );
  expect(
    await q.selectFrom('officeContactProfiles').selectAll().execute(),
  ).toMatchObject([
    {
      contactId: receipt.contactId,
      profileId: p.id,
      contactType: type.id,
      messageId: row.id,
    },
  ]);
  expect(
    await q.selectFrom('officeAcqPeople').selectAll().execute(),
  ).toHaveLength(0);
  expect((await call({ action: 'catalog' })).profiles[0].contacts).toEqual([
    receipt.contactId,
  ]);
  expect((await call({ action: 'history', profileId: p.id }))[0].id).toBe(
    row.id,
  );
  await call({ action: 'undo', id: receipt.id });
  expect((await call({ action: 'catalog' })).profiles[0].contacts).toEqual([
    receipt.contactId,
  ]);
  expect((await call({ action: 'list' })).count).toBe(0);
  expect(await q.selectFrom('mailMessages').selectAll().execute()).toHaveLength(
    2,
  );
});

test('M06 M07 · independent receipt, personal scope, stale review and withdrawal', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const base = blank(mid);
  const type = { ...base.labels[0], kind: 'contact', name: 'Privatperson' };
  const fresh = { ...base, accounts, labels: [type], personalOnly: true };
  expect((await post(actor, { action: 'save', profile: fresh })).status).toBe(
    403,
  );
  const draft = await call({
    action: 'save',
    profile: { ...fresh, draft: true },
  });
  const p = await call({ action: 'save', profile: { ...draft, draft: false } });
  expect(
    (
      await post(actor, {
        action: 'save',
        profile: { ...p, personalOnly: undefined },
      })
    ).status,
  ).toBe(403);
  expect(
    (await post(actor, { action: 'records', profileId: p.id, export: true }))
      .status,
  ).toBe(403);
  const [row] = (await call({ action: 'list' })).rows;
  const file = await call({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      profileId: p.id,
      profileRevision: p.revision,
    },
  });
  const receipt = await call({ action: 'confirm', ...file });
  const request = { action: 'detail', id: row.id, afterAssignment: receipt.id };
  const detail = await call(request);
  expect(detail.profiles.map((profile: { id: string }) => profile.id)).toEqual([
    p.id,
  ]);
  expect(
    (await post(actor, { ...request, afterAssignment: randomUUID() })).status,
  ).toBe(403);
  const selection = {
    ...file.selection,
    revision: detail.revision,
    newContact: 'Lea',
    contactType: type.id,
    afterAssignment: receipt.id,
  };
  expect(
    (
      await post(actor, {
        action: 'preview',
        selection: { ...selection, future: true },
      })
    ).status,
  ).toBe(403);
  const preview = await call({ action: 'preview', selection });
  const submit = { action: 'confirm', ...preview };
  const operation = key();
  const person = await call(submit, operation);
  expect(await call(submit, operation)).toEqual(person);
  expect(person.id).toBe(receipt.id);
  expect((await post(actor, submit)).status).toBe(409);
  expect(
    await q.selectFrom('officeMessageTargets').selectAll().execute(),
  ).toHaveLength(1);
  const recordedActions = (await q.selectFrom('officeAssignmentLog').select('effect').execute())
    .map(row => (JSON.parse(String(row.effect)) as {action:string}).action).sort();
  expect(recordedActions).toEqual(['confirm','contact','profileEdit','profileEdit']);
  expect(
    (await call({ action: 'catalog' })).contacts.map(
      (c: { id: string }) => c.id,
    ),
  ).toEqual([person.contactId]);
  const direct = await actor.fetch('/contacts/' + person.contactId);
  expect(direct.status).toBe(404);
  const list = await actor.fetch('/contacts');
  expect(list.status).toBe(200);
  expect(await list.text()).not.toContain(person.contactId);
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', actor.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + mid)
    .execute();
  expect((await call({ action: 'catalog' })).contacts).toEqual([]);
  expect((await post(actor, request)).status).toBe(403);
  expect((await post(actor, submit, path, operation)).status).toBe(403);
  expect(
    await q.selectFrom('officeContactProfiles').selectAll().execute(),
  ).toHaveLength(1);
});

test('M01 M04 V01 · private matches do not change delegated rows or counts', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const manager = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(manager);
  const grant = {
    action: 'responsibility',
    delegate: manager.user.id,
    account: accounts[0],
  };
  await call(grant);
  const teamList = async () => {
    const response = await post(manager, { action: 'list' });
    expect(response.status).toBe(200);
    const { rows, count, balance } = (await response.json()).data;
    return { rows, count, balance };
  };
  const before = await teamList();
  expect(before.count).toBe(1);
  const base = blank(mid);
  const type = { ...base.labels[0], kind: 'contact', name: 'Privatperson' };
  const input = {
    ...base,
    draft: true,
    personalOnly: true,
    labels: [type],
    accounts,
  };
  expect((await post(actor, { action: 'save', profile: input })).status).toBe(
    403,
  );
  const draft = await call({
    action: 'save',
    profile: { ...input, accounts: [accounts[1]] },
  });
  const profile = await call({
    action: 'save',
    profile: { ...draft, draft: false },
  });
  expect((await post(actor, { ...grant, account: accounts[1] })).status).toBe(
    403,
  );
  const [row] = (await call({ action: 'list', account: accounts[1] })).rows;
  const selection = {
    id: row.id,
    revision: row.revision,
    profileId: profile.id,
    profileRevision: profile.revision,
  };
  const receipt = await call({
    action: 'confirm',
    ...(await call({ action: 'preview', selection })),
  });
  const detail = await call({
    action: 'detail',
    id: row.id,
    afterAssignment: receipt.id,
  });
  const care = await call({
    action: 'preview',
    selection: {
      ...selection,
      revision: detail.revision,
      newContact: 'Lea',
      contactType: type.id,
      afterAssignment: receipt.id,
    },
  });
  await call({ action: 'confirm', ...care });
  expect((await call({ action: 'list' })).count).toBe(0);
  expect(await teamList()).toEqual(before);
  expect(
    (await post(manager, { action: 'history', profileId: profile.id })).status,
  ).toBe(403);
});

test('M04 · ambiguous people, expired employment, functional address and inaccessible relationships stay open', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, companyId, call } = await mailboxFixture(testApp, q);
  const queue = async () => (await call({ action: 'list' })).count;
  const address = 'lea+print@example.test';
  expect(await queue()).toBe(2);
  const create = async (name: string) => {
    const response = await post(
      actor,
      { name, companyId, email: address },
      '/contacts',
    );
    expect(response.status).toBe(201);
    const id = (await response.json()).data.id;
    const externalId = randomUUID();
    await q
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId: mid,
        companyId,
        contactId: id,
        externalId,
      })
      .execute();
    return id;
  };
  const first = await create('Lea');
  expect(await queue()).toBe(0);
  const second = await create('Ron');
  expect(await queue()).toBe(2);
  await q
    .updateTable('crmContacts')
    .set({ employed: false })
    .where('id', '=', second)
    .execute();
  expect(await queue()).toBe(0);
  await q
    .updateTable('crmContacts')
    .set({ email: 'info@example.test' })
    .where('id', '=', first)
    .execute();
  await q
    .updateTable('mailMessages')
    .set({ sender: JSON.stringify({ address: 'info@example.test' }) })
    .where('subject', 'is not', null)
    .execute();
  expect(await queue()).toBe(2);
  await q
    .updateTable('crmContacts')
    .set({ email: address })
    .where('id', '=', first)
    .execute();
  await q
    .updateTable('mailMessages')
    .set({ sender: JSON.stringify({ address }) })
    .where('subject', 'is not', null)
    .execute();
  expect(await queue()).toBe(0);
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', actor.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + mid)
    .execute();
  expect(await queue()).toBe(2);
});

test('T10 standalone roles require two exact choices and a fresh review for a durable return', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, accounts, call } = await mailboxFixture(testApp, q);
  const profile = (name: string) =>
    call({ action: 'save', profile: { ...blank(mid), accounts, name } });
  const a = await profile('Quelle'),
    b = await profile('Ziel');
  const [row] = (await call({ action: 'list' })).rows;
  const initial = await call({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      profileId: a.id,
      profileRevision: a.revision,
      roleId: a.labels[0].id,
    },
  });
  await call({ action: 'confirm', ...initial });
  const history = async (profileId: string) =>
    (
      await call({ action: 'history', profileId, moves: true, roleMoves: true })
    )[0];
  const source = await history(a.id);
  expect(source.move.from.roleId).toBe(a.labels[0].id);
  expect(source.move.previous).toBeUndefined();
  const selection = {
    id: row.id,
    revision: source.revision,
    profileId: b.id,
    profileRevision: b.revision,
    moveFrom: source.move.from,
    roleId: b.labels[0].id,
  };
  for (const patch of [
    { roleId: undefined },
    { roleId: a.labels[0].id },
    { moveFrom: { ...source.move.from, roleId: b.labels[0].id } },
    { moveFrom: { ...source.move.from, roleId: undefined }, roleId: undefined },
    { companyId: mid },
    { future: true },
  ]) {
    expect(
      (
        await post(actor, {
          action: 'preview',
          selection: { ...selection, ...patch },
        })
      ).status,
    ).toBe(403);
  }
  const preview = await call({ action: 'preview', selection });
  const operation = key(),
    submit = { action: 'confirm', ...preview };
  const saved = await call(submit, operation);
  expect(await call(submit, operation)).toEqual(saved);
  const moved = await history(b.id);
  expect(moved.roleId).toBe(b.labels[0].id);
  expect(moved.move.previous).toEqual({
    profileId: a.id,
    roleId: a.labels[0].id,
  });
  const back = {
    id: row.id,
    revision: moved.revision,
    profileId: a.id,
    profileRevision: a.revision,
    moveFrom: moved.move.from,
    roleId: a.labels[0].id,
  };
  const returnReview = await call({ action: 'preview', selection: back });
  const changed = await call({
    action: 'save',
    profile: { ...a, name: 'Umbenannt' },
  });
  expect((await history(b.id)).move.previous).toBeUndefined();
  expect(
    (await post(actor, { action: 'confirm', ...returnReview })).status,
  ).toBe(409);
  const fresh = await call({
    action: 'preview',
    selection: { ...back, profileRevision: changed.revision },
  });
  await call({ action: 'confirm', ...fresh });
  expect((await post(actor, submit, path, operation)).status).toBe(409);
  expect(await history(a.id)).toMatchObject({
    id: row.id,
    roleId: a.labels[0].id,
    move: { previous: { profileId: b.id, roleId: b.labels[0].id } },
  });
  expect(
    await q.selectFrom('officeMessageTargets').selectAll().execute(),
  ).toHaveLength(1);
  const logs = await q.selectFrom('officeAssignmentLog').selectAll().execute();
  const actions = logs.map(
    (l) =>
      JSON.parse(String(l.effect)) as { action: string; operationId?: string },
  );
  expect(actions.map((a) => a.action).sort()).toEqual([
    'confirm',
    'confirm',
    'confirm',
    'profileEdit',
  ]);
  expect(
    new Set(
      actions.filter((l) => l.action === 'confirm').map((l) => l.operationId),
    ).size,
  ).toBe(3);

  const current = await history(a.id);
  const proof = logs.find(
    (l) => JSON.parse(String(l.effect)).operationId === current.operationId,
  )!;
  await q
    .insertInto('officeAssignmentLog')
    .values({ ...proof, id: randomUUID() })
    .execute();
  const ambiguous = await history(a.id);
  expect(ambiguous.move.previous).toBeUndefined();
  expect(ambiguous.move.targets).toMatchObject([{ id: b.id }]);
});

test('T10 refreshes destination evidence after the mailbox read without losing unrelated choices', async ({
  testApp,
  connection: { query: q },
  app,
}) => {
  const { call, accounts } = await mailboxFixture(testApp, q);
  const profile = (name: string) =>
    call({ action: 'save', profile: { ...blank(mid), accounts, name } });
  const source = await profile('Start'),
    stale = await profile('Alt'),
    valid = await profile('Aktuell');
  const [row] = (await call({ action: 'list' })).rows;
  const preview = await call({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      profileId: source.id,
      profileRevision: source.revision,
    },
  });
  await call({ action: 'confirm', ...preview });
  const { mailServiceToken } = await import('@nocobase/app-plugin-mail/server');
  const mail = app.container.resolve(mailServiceToken);
  const read = mail.listMessages.bind(mail);
  const hold = vi
    .spyOn(mail, 'listMessages')
    .mockImplementationOnce(async (...args) => {
      const messages = await read(...args);
      await q
        .updateTable('officeProfileData')
        .set({ revision: stale.revision + 1 })
        .where('profileId', '=', stale.id)
        .execute();
      return messages;
    });
  try {
    const [entry] = await call({
      action: 'history',
      profileId: source.id,
      moves: true,
      roleMoves: true,
    });
    expect(hold).toHaveBeenCalled();
    expect(entry.move.targets).toMatchObject([{ id: valid.id }]);
    expect(JSON.stringify(entry)).not.toContain(stale.id);
  } finally {
    hold.mockRestore();
  }
});

test('T10 linked originals and dependent labels survive a reviewed round trip without adding membership', async ({
  testApp,
  connection: { query: q },
  app,
}) => {
  const { call, accounts, actor, companyId } = await mailboxFixture(testApp, q);
  const person = async (email: string) => {
    const response = await post(
      actor,
      { name: 'Lena', email, companyId },
      '/contacts',
    );
    expect(response.status).toBe(201);
    const id = (await response.json()).data.id;
    await q
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId: mid,
        companyId,
        contactId: id,
        externalId: randomUUID(),
      })
      .execute();
    return id;
  };
  const contactId = await person('lena@example.test'),
    other = await person('other@example.test');
  const make = async (name: string, contact = contactId) => {
    const base = blank(mid),
      role = base.labels[0];
    const firm = {
      ...role,
      id: randomUUID(),
      kind: 'company',
      name: 'Betrieb',
    };
    const customer = {
      ...role,
      id: randomUUID(),
      kind: 'contact',
      name: 'Einkauf',
      related: [firm.id],
    };
    return call({
      action: 'save',
      profile: {
        ...base,
        name,
        companies: [companyId],
        contacts: [contact],
        accounts,
        labels: [
          { ...role, related: [customer.id, firm.id] },
          customer,
          firm,
          { ...firm, id: randomUUID(), name: 'Anderer Betrieb' },
        ],
      },
    });
  };
  const a = await make('Nord'),
    b = await make('Süd'),
    wrong = await make('West', other);
  const classify = (p: typeof a) => ({
    profileId: p.id,
    profileRevision: p.revision,
    roleId: p.labels[0].id,
    contactType: p.labels[1].id,
    companyType: p.labels[2].id,
    companyId,
    contactId,
  });
  const [row] = (await call({ action: 'list' })).rows;
  const initial = await call({
    action: 'preview',
    selection: { id: row.id, revision: row.revision, ...classify(a) },
  });
  await call({ action: 'confirm', ...initial });
  const history = (profileId: string) => ({
    action: 'history',
    profileId,
    moves: true,
    roleMoves: true,
    linkedMoves: true,
  });
  const legacy = await call({ ...history(a.id), linkedMoves: false });
  expect(legacy[0].move).toBeUndefined();
  const [start] = await call(history(a.id));
  expect(start.move.targets).toMatchObject([{ id: b.id }]);
  expect(start.move.originals).toEqual({ company: 'Studio', contact: 'Lena' });
  expect(JSON.stringify(start)).not.toContain(other);
  const selection = {
    id: row.id,
    revision: start.revision,
    moveFrom: start.move.from,
    ...classify(b),
  };
  for (const patch of [
    classify(wrong),
    { contactId: other },
    { companyId: undefined },
    { contactType: undefined },
    { companyType: b.labels[3].id },
    { roleId: undefined },
    { moveFrom: { ...start.move.from, companyType: b.labels[2].id } },
  ]) {
    expect(
      (
        await post(actor, {
          action: 'preview',
          selection: { ...selection, ...patch },
        })
      ).status,
    ).toBe(403);
  }
  const proposal = await call({ action: 'preview', selection });
  await q
    .updateTable('crmContacts')
    .set({ name: 'Lena Neu' })
    .where('id', '=', contactId)
    .execute();
  expect((await post(actor, { action: 'confirm', ...proposal })).status).toBe(
    409,
  );
  const [fresh] = await call(history(a.id));
  expect(fresh.move.originals.contact).toBe('Lena Neu');
  const next = await call({
    action: 'preview',
    selection: { ...selection, moveFrom: fresh.move.from },
  });
  const submit = { action: 'confirm', ...next },
    op = key();
  const receipt = await call(submit, op);
  expect(receipt).toMatchObject({ contactId, companyId, profileId: b.id });
  expect(await call(submit, op)).toEqual(receipt);
  const [moved] = await call(history(b.id));
  expect(moved.move.previous).toEqual({
    profileId: a.id,
    roleId: a.labels[0].id,
    contactType: a.labels[1].id,
    companyType: a.labels[2].id,
  });
  const back = await call({
    action: 'preview',
    selection: {
      ...classify(a),
      id: row.id,
      revision: moved.revision,
      moveFrom: moved.move.from,
    },
  });
  await call({ action: 'confirm', ...back });
  const [target] = await q
    .selectFrom('officeMessageTargets')
    .selectAll()
    .execute();
  expect(target.profileId).toBe(a.id);
  expect(JSON.parse(String(target.selection))).toEqual({
    companyId,
    contactId,
    roleId: a.labels[0].id,
    contactType: a.labels[1].id,
    companyType: a.labels[2].id,
  });
  expect(
    await q.selectFrom('officeAcqPeople').selectAll().execute(),
  ).toHaveLength(2);
  const { mailServiceToken } = await import('@nocobase/app-plugin-mail/server');
  const mail = app.container.resolve(mailServiceToken),
    read = mail.listMessages.bind(mail);
  const hold = vi
    .spyOn(mail, 'listMessages')
    .mockImplementationOnce(async (...args) => {
      const messages = await read(...args);
      await q
        .updateTable('crmContacts')
        .set({ employed: false })
        .where('id', '=', contactId)
        .execute();
      return messages;
    });
  try {
    const lost = await post(actor, history(a.id));
    expect(lost.status).toBe(409);
    expect(await lost.text()).not.toContain('Lena Neu');
    expect(await call(history(a.id))).toEqual([]);
  } finally {
    hold.mockRestore();
  }
});

test('T10 interrupted or superseded reads do not present partial mail history as a current decision', async ({
  testApp,
  connection: { query: q },
  app,
}) => {
  const { call, accounts, actor } = await mailboxFixture(testApp, q);
  const save = (name: string) =>
    call({ action: 'save', profile: { ...blank(mid), accounts, name } });
  const a = await save('Nord'),
    b = await save('West');
  const [row] = (await call({ action: 'list' })).rows;
  const proposal = await call({
    action: 'preview',
    selection: {
      id: row.id,
      revision: row.revision,
      profileId: a.id,
      profileRevision: a.revision,
    },
  });
  await call({ action: 'confirm', ...proposal });
  const history = {
    action: 'history',
    profileId: a.id,
    moves: true,
    roleMoves: true,
    linkedMoves: true,
  };
  const { mailServiceToken } = await import('@nocobase/app-plugin-mail/server');
  const mail = app.container.resolve(mailServiceToken),
    read = mail.listMessages.bind(mail);
  const hold = vi.spyOn(mail, 'listMessages');
  try {
    hold.mockRejectedValueOnce(new TypeError('offline'));
    expect((await post(actor, history)).status).toBe(409);
    const [fresh] = await call(history);
    expect(fresh.move.targets).toMatchObject([{ id: b.id }]);
    hold.mockImplementationOnce(async (...args) => {
      const messages = await read(...args);
      await q
        .updateTable('officeMessageTargets')
        .set({ operationId: randomUUID(), profileId: b.id, revision: 2 })
        .where('messageId', '=', row.id)
        .execute();
      return messages;
    });
    const stale = await post(actor, history);
    expect(stale.status).toBe(409);
    expect(await stale.text()).not.toContain(row.subject);
    expect(await call(history)).toEqual([]);
  } finally {
    hold.mockRestore();
  }
});

async function groupFixture(
  testApp: Parameters<typeof signIn>[0],
  q: import('@nocobase/db').QueryAdapter,
  future = false,
) {
  const base = await mailboxFixture(testApp, q);
  const { call, accounts, companyId } = base;
  const [account] = accounts;
  const original = await q
    .selectFrom('mailMessages')
    .selectAll()
    .where('accountId', '=', account)
    .executeTakeFirstOrThrow();
  for (let i = 1; i <= 3; i++) {
    const id = randomUUID();
    await q
      .insertInto('mailMessages')
      .values({
        ...original,
        id,
        subject: 'Folge ' + i,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
      })
      .execute();
    await q
      .insertInto('mailMessageFolders')
      .values({ accountId: account, messageId: id, providerFolderId: 'INBOX' })
      .execute();
  }
  const make = (name: string) =>
    call({
      action: 'save',
      profile: { ...blank(mid), accounts, name, companies: [companyId] },
    });
  const a = await make('Team Nord'),
    b = await make('Team Süd');
  const history = (profileId: string, ruleMoves = false, shareMoves = false) =>
    call({
      action: 'history',
      profileId,
      moves: true,
      roleMoves: true,
      linkedMoves: true,
      groupMoves: true,
      ruleMoves,
      shareMoves,
    });
  const { rows } = await call({ action: 'list', account });
  expect(rows).toHaveLength(4);
  const [first, second, third, extra] = rows;
  const more = [second.id, third.id];
  const receipt = await call({
    action: 'confirm',
    ...(await call({
      action: 'preview',
      selection: {
        id: first.id,
        revision: first.revision,
        profileId: a.id,
        profileRevision: a.revision,
        roleId: a.labels[0].id,
        companyId,
        more,
        ...(future ? { future } : {}),
      },
    })),
  });
  const selection = (source: typeof rows, dest: typeof b) => ({
    id: source[0].id,
    revision: source[0].revision,
    profileId: dest.id,
    profileRevision: dest.revision,
    roleId: dest.labels[0].id,
    companyId,
    more: source.slice(1).map((m: { id: string }) => m.id),
    moveFrom: source[0].move.from,
  });
  return { ...base, receipt, a, b, extra, history, selection };
}
test('T10 batch keeps exact membership, roles and originals across replay and return', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call, history, selection, a, b, extra, companyId } =
    await groupFixture(testApp, q);
  const list = await history(a.id);
  expect(list).toHaveLength(3);
  expect(
    list.every(
      (r: { move?: { from: { groupVersion: string } } }) =>
        r.move?.from.groupVersion === list[0].move.from.groupVersion,
    ),
  ).toBe(true);
  expect(list[0].move.from.groupVersion).toBeTruthy();
  const legacy = await call({
    action: 'history',
    profileId: a.id,
    moves: true,
    roleMoves: true,
    linkedMoves: true,
  });
  expect(legacy[0].move).toBeUndefined();
  const x = selection(list, b);
  for (const patch of [
    { more: undefined },
    { more: [x.more[0]] },
    { more: [x.more[0], x.more[0]] },
    { more: [x.more[0], extra.id] },
    { moveFrom: { ...x.moveFrom, groupVersion: 'old' } },
    { companyId: undefined },
  ]) {
    const r = await post(actor, {
      action: 'preview',
      selection: { ...x, ...patch },
    });
    expect([403, 409]).toContain(r.status);
  }
  const decision = await call({ action: 'preview', selection: x });
  const op = key(),
    submit = { action: 'confirm', ...decision };
  const moved = await call(submit, op);
  expect(moved).toMatchObject({
    movedIds: [x.id, ...x.more],
    companyId,
    profileId: b.id,
  });
  expect(await call(submit, op)).toEqual(moved);
  expect(await history(a.id)).toEqual([]);
  const back = await history(b.id);
  expect(back).toHaveLength(3);
  expect(back[2].move.previous).toMatchObject({
    profileId: a.id,
    roleId: a.labels[0].id,
  });
  await call({
    action: 'confirm',
    ...(await call({
      action: 'preview',
      selection: selection(back.reverse(), a),
    })),
  });
  expect((await post(actor, submit, path, op)).status).toBe(409);
  const all = await q.selectFrom('officeMessageTargets').selectAll().execute();
  expect(all).toHaveLength(3);
  expect(
    all.every(
      (r) =>
        r.profileId === a.id &&
        JSON.parse(String(r.selection)).roleId === a.labels[0].id,
    ),
  ).toBe(true);
  expect(
    await q.selectFrom('officeAssignmentLog').selectAll().execute(),
  ).toHaveLength(9);
  expect(await q.selectFrom('mailMessages').selectAll().execute()).toHaveLength(
    5,
  );
});
test('T10 batch blocks a changed sibling, missing member and permission loss before confirmation', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call, history, selection, a, b } = await groupFixture(
    testApp,
    q,
  );
  const list = await history(a.id);
  const x = selection(list, b);
  const decision = await call({ action: 'preview', selection: x });
  const submit = { action: 'confirm', ...decision };
  await q
    .updateTable('mailMessages')
    .set({ subject: 'Geändert' })
    .where('id', '=', x.more[0])
    .execute();
  expect((await post(actor, submit)).status).toBe(409);
  const fresh = await history(a.id);
  const reviewed = await call({
    action: 'preview',
    selection: selection(fresh, b),
  });
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', actor.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + mid)
    .execute();
  expect((await post(actor, { action: 'confirm', ...reviewed })).status).toBe(
    403,
  );
  const all = await q.selectFrom('officeMessageTargets').selectAll().execute();
  expect(all.every((r) => r.profileId === a.id)).toBe(true);
  expect(
    await q.selectFrom('officeAssignmentLog').selectAll().execute(),
  ).toHaveLength(3);
});

test('T10 batch requires separate rule revocation and rejects a split before move or undo', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call, history, selection, a, b, receipt } = await groupFixture(
    testApp,
    q,
    true,
  );
  expect(
    (await history(a.id)).filter((r: { move?: unknown }) => r.move),
  ).toHaveLength(0);
  await call({ action: 'revokeRule', id: receipt.id });
  const rows = await history(a.id);
  const x = selection(rows, b);
  const decision = await call({ action: 'preview', selection: x });
  await q
    .deleteFrom('officeMessageTargets')
    .where('messageId', '=', x.more[0])
    .execute();
  const remaining = await history(a.id);
  expect(remaining).toHaveLength(2);
  expect(remaining.filter((r: { move?: unknown }) => r.move)).toHaveLength(0);
  for (const input of [
    { action: 'confirm', ...decision },
    { action: 'undo', id: receipt.id },
  ])
    expect((await post(actor, input)).status).toBe(409);
  expect(await history(a.id)).toEqual(remaining);
  expect(await history(b.id)).toEqual([]);
});

test('T10 batch blocks every member while one original is shared', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call, history, selection, a, b } = await groupFixture(
    testApp,
    q,
  );
  const shared = await call({
    action: 'save',
    profile: { ...blank(mid), name: 'Freigabe' },
  });
  const rows = await history(a.id);
  const decision = await call({
    action: 'preview',
    selection: selection(rows, b),
  });
  const request = {
    mode: 'share',
    sourceId: a.id,
    sourceRevision: a.revision,
    profileId: shared.id,
    profileRevision: shared.revision,
    messageId: rows[1].id,
    revision: rows[1].revision,
  };
  const { token } = await call({ action: 'inspect', request });
  const copy = await call({ action: 'transfer', request, token });
  expect(
    (await history(a.id)).filter((r: { move?: unknown }) => r.move),
  ).toHaveLength(0);
  expect((await post(actor, { action: 'confirm', ...decision })).status).toBe(
    409,
  );
  expect(await history(b.id)).toEqual([]);
  await call({ action: 'remove', profileId: shared.id, id: copy.id });
  expect(
    (await history(a.id)).filter((r: { move?: unknown }) => r.move),
  ).toHaveLength(3);
});

test('T10 rule transfer keeps the original cutoff, host and explicit return across replay', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call, history, a, b, extra, selection, receipt } =
    await groupFixture(testApp, q, true);
  const since = new Date(Date.now() - 60000).toISOString();
  await q
    .updateTable('officeMessageTargets')
    .set({ at: since })
    .where('operationId', '=', receipt.id)
    .execute();
  await q
    .updateTable('mailMessages')
    .set({ receivedAt: new Date(Date.now() - 30000).toISOString() })
    .where('id', '=', extra.id)
    .execute();
  const get = async (id: string) =>
    (await history(id, true)) as import('../../client/c-contract.js').MailRow[];
  const before = await get(a.id);
  expect(before).toHaveLength(4);
  const explicit = before
    .filter((r) => r.operationId)
    .sort((a, b) => Number(a.hasRule) - Number(b.hasRule));
  expect(explicit.map((r) => r.hasRule)).toEqual([false, false, true]);
  expect(explicit.map((r) => r.move?.from.ruleSince)).toEqual([
    since,
    since,
    since,
  ]);
  expect(before.find((r) => r.id === extra.id)?.move).toBeUndefined();
  expect(before.find((r) => r.id === extra.id)?.viaRule).toBe(receipt.id);
  const x = { ...selection(explicit, b), transferRule: true };
  for (const patch of [
    { transferRule: undefined },
    { moveFrom: { ...x.moveFrom, ruleSince: undefined } },
    { future: true },
    { moveFrom: { ...x.moveFrom, ruleSince: new Date().toISOString() } },
  ]) {
    expect([403, 409]).toContain(
      (await post(actor, { action: 'preview', selection: { ...x, ...patch } }))
        .status,
    );
  }
  const decision = await call({ action: 'preview', selection: x });
  const op = key(),
    submit = { action: 'confirm', ...decision };
  const moved = await call(submit, op);
  expect(moved.ruleSince).toBe(since);
  expect(await call(submit, op)).toEqual(moved);
  expect(await get(a.id)).toEqual([]);
  const after = await get(b.id);
  expect(after).toHaveLength(4);
  expect(after.find((r) => r.id === extra.id)?.viaRule).toBe(moved.id);
  expect(after.find((r) => r.hasRule)?.id).toBe(explicit[2].id);
  const back = after.filter((r) => r.operationId);
  expect(back[0].move?.previous?.profileId).toBe(a.id);
  const reverse = await call({
    action: 'preview',
    selection: { ...selection(back, a), transferRule: true },
  });
  const returned = await call({ action: 'confirm', ...reverse });
  expect((await get(a.id)).map((r) => r.id)).toContain(extra.id);
  await call({ action: 'revokeRule', id: returned.id });
  const remaining = await get(a.id);
  expect(remaining).toHaveLength(3);
  expect(
    remaining.every((r) => r.move && !r.move.from.ruleSince && !r.hasRule),
  ).toBe(true);
});
test('T10 rule transfer cannot overwrite a concurrent rule or late revocation', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call, history, a, b, extra, selection, receipt } =
    await groupFixture(testApp, q, true);
  const rows = await history(a.id, true);
  const x = { ...selection(rows, b), transferRule: true };
  const decision = await call({ action: 'preview', selection: x });
  const other = await call({
    action: 'confirm',
    ...(await call({
      action: 'preview',
      selection: {
        id: extra.id,
        revision: extra.revision,
        profileId: a.id,
        profileRevision: a.revision,
        future: true,
      },
    })),
  });
  expect(
    (await history(a.id, true)).some((r: { move?: unknown }) => r.move),
  ).toBe(false);
  expect([403, 409]).toContain(
    (await post(actor, { action: 'confirm', ...decision })).status,
  );
  await call({ action: 'revokeRule', id: other.id });
  await call({ action: 'revokeRule', id: receipt.id });
  expect((await post(actor, { action: 'confirm', ...decision })).status).toBe(
    409,
  );
  expect(await history(b.id, true)).toEqual([]);
});

async function useHistoricalRecords(q: import('@nocobase/db').QueryAdapter) {
  const targets = await q
    .selectFrom('officeMessageTargets')
    .selectAll()
    .execute();
  const logs = await q.selectFrom('officeAssignmentLog').selectAll().execute();
  expect(targets.length).toBe(3);
  expect(logs.length).toBe(3);
  function original(value: unknown) {
    const record = JSON.parse(String(value));
    expect(record.batch).toBeTruthy();
    delete record.batch;
    return JSON.stringify(record);
  }
  for (const target of targets)
    await q
      .updateTable('officeMessageTargets')
      .set({ selection: original(target.selection) })
      .where('id', '=', target.id)
      .execute();
  for (const log of logs)
    await q
      .updateTable('officeAssignmentLog')
      .set({ effect: original(log.effect) })
      .where('id', '=', log.id)
      .execute();
  return q.selectFrom('officeAssignmentLog').selectAll().execute();
}
test('T10 historical group needs every original receipt through final confirmation', async ({
  testApp,
  connection: { query: q },
}) => {
  const { actor, call, history, a, b, selection, receipt } = await groupFixture(
    testApp,
    q,
  );
  const logs = await useHistoricalRecords(q);
  const rows = await history(a.id);
  expect(rows[0].move.from.groupVersion).toBeTruthy();
  const x = selection(rows, b);
  const decision = await call({ action: 'preview', selection: x });
  const submit = { action: 'confirm', ...decision };
  const [first, second] = logs;
  await q
    .updateTable('officeAssignmentLog')
    .set({ target: second.target })
    .where('id', '=', first.id)
    .execute();
  expect((await history(a.id)).some((r: { move?: unknown }) => r.move)).toBe(
    false,
  );
  expect([403, 409]).toContain((await post(actor, submit)).status);
  await q
    .deleteFrom('officeAssignmentLog')
    .where('id', '=', first.id)
    .execute();
  expect((await history(a.id)).some((r: { move?: unknown }) => r.move)).toBe(
    false,
  );
  expect((await post(actor, { action: 'undo', id: receipt.id })).status).toBe(
    409,
  );
  expect(await history(b.id)).toEqual([]);
  await q.insertInto('officeAssignmentLog').values(first).execute();
  const moved = await call({
    action: 'confirm',
    ...(await call({ action: 'preview', selection: x })),
  });
  expect(moved.movedIds).toHaveLength(3);
  expect((await history(b.id))[0].move.previous.profileId).toBe(a.id);
});
test('T10 historical group retains exact membership after a separate rule revocation', async ({
  testApp,
  connection: { query: q },
}) => {
  const { call, history, a, receipt } = await groupFixture(testApp, q, true);
  await useHistoricalRecords(q);
  expect((await history(a.id, true))[0].move.from.ruleSince).toBeTruthy();
  await call({ action: 'revokeRule', id: receipt.id });
  const eligible = await history(a.id);
  expect(eligible).toHaveLength(3);
  expect(eligible.every((r: { move?: unknown }) => r.move)).toBe(true);
  await call({ action: 'undo', id: receipt.id });
  expect(await history(a.id)).toEqual([]);
});

async function sharedGroupFixture(
  testApp: Parameters<typeof signIn>[0],
  q: import('@nocobase/db').QueryAdapter,
) {
  const base = await groupFixture(testApp, q);
  const { a, call, accounts, companyId, history } = base;
  const recipient = await call({
    action: 'save',
    profile: {
      ...blank(mid),
      name: 'Service',
      accounts,
      companies: [companyId],
    },
  });
  const other = await call({
    action: 'save',
    profile: { ...blank(mid), name: 'Lager' },
  });
  const rows = await history(a.id);
  const share = async (index: number, dest = recipient, mode = 'share') => {
    const request = {
      mode,
      sourceId: a.id,
      sourceRevision: a.revision,
      profileId: dest.id,
      profileRevision: dest.revision,
      messageId: rows[index].id,
      revision: rows[index].revision,
      account: rows[index].account,
    };
    const { token } = await call({ action: 'inspect', request });
    return call({ action: 'transfer', request, token });
  };
  const first = await share(1);
  const live = (id: string) => history(id, true, true);
  const archive = (profileId: string) => call({ action: 'archive', profileId });
  return { ...base, recipient, other, share, first, live, archive, rows };
}
test('T10 retained shares preserve exact original references through group change, recovery and return', async ({
  testApp,
  connection: { query: q },
}) => {
  const {
    actor,
    call,
    live,
    archive,
    selection,
    rows,
    a,
    b,
    recipient,
    other,
    share,
    first,
  } = await sharedGroupFixture(testApp, q);
  await share(2);
  await share(1, other);
  const original = await archive(recipient.id),
    second = await archive(other.id);
  expect(original).toHaveLength(2);
  expect(second).toHaveLength(1);
  const members = await live(a.id);
  const move = members[0].move;
  expect(move.from.shareVersion).toBeTruthy();
  expect(move.shares).toEqual(
    expect.arrayContaining([
      {
        profileId: recipient.id,
        revision: recipient.revision,
        messageIds: expect.arrayContaining([rows[1].id, rows[2].id]),
        files: 0,
      },
      {
        profileId: other.id,
        revision: other.revision,
        messageIds: [rows[1].id],
        files: 0,
      },
    ]),
  );
  expect(move.targets.some((p: { id: string }) => p.id === recipient.id)).toBe(
    false,
  );
  const x = { ...selection(members, b), retainShares: true };
  for (const patch of [
    { retainShares: undefined },
    { moveFrom: { ...x.moveFrom, shareVersion: 'stale' } },
    {
      profileId: recipient.id,
      profileRevision: recipient.revision,
      roleId: recipient.labels[0].id,
    },
  ])
    expect([403, 409]).toContain(
      (await post(actor, { action: 'preview', selection: { ...x, ...patch } }))
        .status,
    );
  const submit = {
      action: 'confirm',
      ...(await call({ action: 'preview', selection: x })),
    },
    op = key();
  const receipt = await call(submit, op);
  expect(receipt.shareVersion).toBe(move.from.shareVersion);
  expect(await call(submit, op)).toEqual(receipt);
  expect(await archive(recipient.id)).toEqual(original);
  expect(await archive(other.id)).toEqual(second);
  const back = await live(b.id);
  expect(back[2].move.previous.profileId).toBe(a.id);
  expect(await live(a.id)).toEqual([]);
  const reversed = await call({
    action: 'confirm',
    ...(await call({
      action: 'preview',
      selection: { ...selection(back, a), retainShares: true },
    })),
  });
  expect(await archive(recipient.id)).toEqual(original);
  const links = await q
    .selectFrom('officeProfileHistory')
    .selectAll()
    .execute();
  expect(links).toHaveLength(3);
  expect(
    links.every(
      (link) =>
        link.sourceId === a.id &&
        link.sourceOperation === reversed.id &&
        link.mode === 'share' &&
        link.snapshot === null,
    ),
  ).toBe(true);
  await call({ action: 'remove', profileId: recipient.id, id: first.id });
  expect(await archive(recipient.id)).toHaveLength(1);
  expect(await archive(other.id)).toEqual(second);
});
test('T10 retained shares reject stale recipients, late revocation, unreviewed copies and receipt replay', async ({
  testApp,
  connection: { query: q },
}) => {
  const {
    actor,
    call,
    live,
    archive,
    selection,
    a,
    b,
    recipient,
    other,
    share,
    first,
  } = await sharedGroupFixture(testApp, q);
  const review = async () => ({
    action: 'confirm',
    ...(await call({
      action: 'preview',
      selection: { ...selection(await live(a.id), b), retainShares: true },
    })),
  });
  const stale = await review();
  const changed = await call({
    action: 'save',
    profile: { ...recipient, name: 'Werkstatt' },
  });
  expect((await post(actor, stale)).status).toBe(409);
  const pending = await review();
  await call({ action: 'remove', profileId: changed.id, id: first.id });
  expect((await post(actor, pending)).status).toBe(409);
  expect(await live(b.id)).toEqual([]);
  const active = await share(0, changed);
  const copy = await share(1, other, 'copy');
  expect((await live(a.id)).some((r: { move?: unknown }) => r.move)).toBe(
    false,
  );
  await call({ action: 'remove', profileId: other.id, id: copy.id });
  const submit = await review(),
    op = key();
  await call(submit, op);
  await call({ action: 'remove', profileId: changed.id, id: active.id });
  expect((await post(actor, submit, path, op)).status).toBe(409);
  expect(await archive(changed.id)).toEqual([]);
  expect(await live(b.id)).toHaveLength(3);
});
