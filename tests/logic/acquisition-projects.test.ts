// @vitest-environment node
import { verifyProjectResearch } from './acquisition-research-probe.js';
import { exerciseFollow } from './acquisition-follow-probes.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { fixture } from './acquisition-fixture.js';
// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '1');
vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'synthetic');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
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

import { profileDraft } from './helpers/coding06-mail-context.js';
test('B01.12 shared masters, disjoint projects, preview, transitions and loss of profile access', async ({
  testApp,
  connection,
}) => {
  const u = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(u);
  const base = '/workspace/acquisition',
    url = base + '/projects';
  async function request(
    path: string,
    body?: unknown,
    expected = 200,
    key = Date.now() + '.' + randomUUID(),
  ) {
    const r = await u.fetch(
      path,
      body
        ? {
            method: 'POST',
            headers: {
              Origin: 'http://localhost',
              'content-type': 'application/json',
              'Idempotency-Key': key,
            },
            body: JSON.stringify(body),
          }
        : /^\/(tasks|opportunities)\//.test(path)
          ? { headers: { 'X-Office-Profile': one } }
          : {},
    );
    const data = await r.json();
    expect(r.status).toBe(expected);
    return data.data;
  }
  const bundle = fixture('shared');
  const first = bundle.companies[0].facts[0];
  bundle.companies[0].facts.push({
    ...first,
    key: 'other',
    source: 'https://example.invalid/other',
    locator: 'distinct',
  });
  const originalAccount = randomUUID();
  const event = bundle.events![0];
  event.gmailId = '0123456789abcdef';
  bundle.events!.push({
    ...event,
    externalId: 'another',
    gmailId: '9876543210abcdef',
    title: 'Other evidence',
    people: event.people.map((x) => ({ ...x, externalId: 'otherperson' })),
  });
  const token = (await request(base + '/import', { action: 'preview', bundle }))
    .token;
  await request(base + '/import', {
    action: 'commit',
    bundle,
    confirmation: token,
  });
  const q = connection.query;
  const eventAt = '2026-12-24T11:00:00.000Z';
  await q
    .insertInto('mailAccounts')
    .values({
      id: originalAccount,
      userId: u.user.id,
      providerType: 'office-gmail',
      providerName: 'Synthetic Gmail',
      credentialReference: 'fixture-no-credential',
      address: 'synthetic@example.test',
      scopes: '[]',
      status: 'active',
      createdAt: eventAt,
      updatedAt: eventAt,
    })
    .execute();
  for (const item of bundle.events!)
    await q
      .insertInto('mailMessages')
      .values({
        id: randomUUID(),
        accountId: originalAccount,
        providerMessageId: item.gmailId,
        internetMessageId: '<' + item.gmailId + '@example.test>',
        providerConversationId: 'synthetic-thread',
        subject: item.title,
        sender: '{"address":"external@example.test"}',
        recipients: '{"to":[],"cc":[],"bcc":[]}',
        replyTo: '[]',
        references: '[]',
        attachments: '[]',
        draft: false,
        receivedAt: eventAt,
        sortAt: eventAt,
        createdAt: eventAt,
        updatedAt: eventAt,
      })
      .execute();
  const m = await q
    .selectFrom('officeAcqMandates')
    .select('id')
    .executeTakeFirstOrThrow();
  const view = await request(base + '?mandate=synthetic');
  const firm = view.rows.find(
    (x: { contacts: unknown[] }) => x.contacts.length,
  );
  const task = await request(
    '/tasks',
    {
      name: 'Project deadline',
      companyId: firm.id,
      dueAt: '2026-12-29T10:00:00Z',
    },
    201,
  );
  const one = randomUUID(),
    two = randomUUID();
  for (const id of [one, two])
    await q
      .insertInto('officeProfileBindings')
      .values({
        id,
        scope: m.id,
        ownerId: u.user.id,
        revision: 1,
        config: JSON.stringify({
          ...profileDraft(id === one ? originalAccount : randomUUID(), id),
          id,
          scope: m.id,
          tasks: [task.id],
          companies: [firm.id],
          contacts: [firm.contacts[0].id],
        }),
      })
      .execute();
  const directory = await request(url + '?profileId=' + one);
  expect(directory.options.sources).toHaveLength(2);
  expect(directory.options.events).toHaveLength(2);
  const command = (name: string, index: number, profileId = one) => ({
    definition: {
      name,
      process: {
        principal: name,
        offer: 'Angebot ' + name,
        territory: 'DACH',
        roles: 'Einkauf',
        limits: 'Intern',
        knowledge: [
          {
            name: 'Basis',
            content: 'Wissen ' + name,
            source: 'Blatt ' + name,
            validUntil: '',
            active: true,
          },
        ],
        skills: [
          {
            name: 'Fragen',
            instruction:
              'Prüfe: ' +
              (name === 'A'
                ? 'Werkstoff'
                : name === 'B'
                  ? 'Viskosität'
                  : 'Leistung'),
            active: true,
          },
        ],
        steps: [
          {
            name: 'Verlauf',
            kind: 'workflow',
            skill: 'Fragen',
            active: true,
            source: 'events',
            target: 'replyBrief',
            trigger: 'manual',
          },
          {
            name: 'Nur bewerten',
            kind: 'agent',
            skill: 'Fragen',
            active: true,
            source: 'events',
            target: 'assessment',
            trigger: 'manual',
          },
          {
            name: 'Interne Prüfung',
            after: 'Verlauf',
            kind: 'automation',
            skill: 'Fragen',
            active: true,
            source: 'events',
            target: 'taskProposal',
            trigger: 'onReview',
          },
          {
            name: 'Chance',
            kind: 'workflow',
            skill: 'Fragen',
            active: true,
            source: 'events',
            target: 'opportunityProposal',
            trigger: 'manual',
          },
          {
            name: 'Nachweise',
            kind: 'agent',
            skill: 'Fragen',
            active: true,
            source: 'sources',
            target: 'assessment',
            trigger: 'manual',
          },
        ],
      },
      description: '',
      goal: '',
      filter: { industry: '', country: '', search: '' },
      companies: [firm.id],
      contacts: [firm.contacts[0].id],
      tasks: index ? [] : [task.id],
      sources: [directory.options.sources[index].id],
      events: [directory.options.events[index].id],
    },
    action: 'activate',
    via: index ? 'developer' : 'editor',
    profileId,
    revision: 0,
  });
  async function save(input: unknown) {
    const preview = await request(url, input);
    const key = Date.now() + '.' + randomUUID();
    const confirm = { ...(input as object), confirmation: preview.token };
    const saved = await request(url, confirm, 200, key);
    expect(await request(url, confirm, 200, key)).toEqual(saved);
    return saved;
  }
  const ambiguous = command('Falsche Zuordnung', 0);
  delete ambiguous.definition.process.steps[2].after;
  await request(url, ambiguous, 400);
  const expired = command('Zu alt', 0);
  expired.definition.process.knowledge[0].validUntil = '2020-01-01';
  await request(url, expired, 400);
  await save({ ...command('Plan', 0), action: 'draft' });
  // Two profiles share this mandate. Only the chosen profile may offer
  // its companies and events during setup, even with no activated projects.
  expect((await request(base + '?mandate=synthetic')).rows).toEqual([]);
  expect(await request(base + '?mandate=synthetic&timeline=1')).toEqual([]);
  const permitted = (await request(url + '?profileId=' + one)).options;
  expect(permitted.companies).toContainEqual(
    expect.objectContaining({ id: firm.id }),
  );
  expect(permitted.events).toHaveLength(2);
  const a = await save(command('A', 0)),
    b = await save(command('B', 1));
  const other = await save(command('C', 1, two));
  await request(base + '?profileId=' + one, undefined, 403);
  const review = await request(url + '?picker=1&profileId=' + one);
  expect(review.needsReview).toBe(true);
  expect(review.profiles).not.toContainEqual(
    expect.objectContaining({ id: one }),
  );
  expect(review.projects).toEqual([]);
  const run = url + '/run';
  const baseRun = {
    profileId: one,
    projectId: a.id,
    revision: 1,
    step: 'Verlauf',
  };
  let firstRecord = '';
  for (const [id, profileId, company, missing] of [
    [a.id, one, 'A', 'Werkstoff'],
    [b.id, one, 'B', 'Viskosität'],
    [other.id, two, 'C', 'Leistung'],
  ] as const) {
    const ref = { ...baseRun, profileId, projectId: id };
    const list = await request(run, { ...ref, action: 'list' });
    expect(list.total).toBe(1);
    const record = list.records[0].id;
    if (!firstRecord) firstRecord = record;
    else
      await request(
        run,
        { ...ref, action: 'preview', record: firstRecord },
        403,
      );
    const preview = await request(run, { ...ref, action: 'preview', record });
    expect(
      preview.knowledge.map((k: { content: string }) => k.content),
    ).toEqual(['Wissen ' + company]);
    expect(preview.related.tasks.map((t: { id: string }) => t.id)).toEqual(
      id === a.id ? [task.id] : [],
    );
    expect(preview.result).toHaveLength(2);
    const separate = await request(run, {
      ...ref,
      action: 'preview',
      step: 'Nur bewerten',
      record,
    });
    expect(separate.result).toHaveLength(1);
    expect(separate.result[0].name).toBe('Nur bewerten');
    expect(preview.result[0].questions).toContain(missing + ' · Beleg fehlt');
    expect(preview.result[1].target).toBe('taskProposal');
    expect(preview.saved).toBe('');
    const commit = {
      ...ref,
      action: 'save',
      record,
      confirmation: preview.confirmation,
    };
    await request(run, { ...commit, confirmation: '0'.repeat(64) }, 409);
    const saved = await request(run, commit);
    expect(await request(run, commit)).toEqual(saved);
    expect(
      (await request(run, { ...ref, action: 'list', onlyOpen: true })).total,
    ).toBe(0);
    expect(
      (await request(run, { ...ref, action: 'list', onlyOpen: false })).total,
    ).toBe(1);
    expect(
      (await request(run, { ...ref, action: 'preview', record })).saved,
    ).toEqual(saved.saved);
    expect(
      (await request(run, { ...ref, step: 'Nachweise', action: 'list' })).total,
    ).toBe(1);
  }
  expect(
    await q.selectFrom('officeAcqRuns').select('id').execute(),
  ).toHaveLength(3);
  const read = (id: string) => base + '?projectId=' + id;
  for (const [id, index] of [
    [a.id, 0],
    [b.id, 1],
    [a.id, 0],
    [other.id, 1],
  ] as const) {
    const data = await request(read(id));
    expect(data.projectTasks).toEqual(
      index
        ? []
        : [expect.objectContaining({ id: task.id, calendarDay: '2026-12-29' })],
    );
    expect(data.rows.map((x: { id: string }) => x.id)).toEqual([firm.id]);
    const details = await request(read(id) + '&companyId=' + firm.id);
    expect(
      details[0].facts.map((x: { sourceId: string }) => x.sourceId),
    ).toEqual([directory.options.sources[index].id]);
    const timeline = await request(read(id) + '&timeline=1');
    expect(timeline.map((x: { id: string }) => x.id)).toEqual([
      directory.options.events[index].id,
    ]);
  }
  const eventKey = directory.options.events[1].id;
  const linkedMail =
    '&timeline=original&eventId=' + encodeURIComponent(eventKey);
  expect(await request(read(b.id) + linkedMail)).toMatchObject([
    { id: eventKey },
  ]);
  expect(await request(read(other.id) + linkedMail)).toEqual([]);
  expect(await request(read(a.id) + linkedMail)).toEqual([]);
  await request(read(a.id) + '&profileId=' + two, undefined, 403);
  expect((await request(base + '?mandate=synthetic')).rows).toHaveLength(0);
  const copy = await save({
    ...command('Structure', 0),
    projectId: a.id,
    revision: 1,
    action: 'copy',
  });
  const copied = (await request(url + '?profileId=' + one)).projects.find(
    (item: { id: string }) => item.id === copy.id,
  );
  expect(copied.definition.process.knowledge).toEqual([]);
  expect(
    copied.definition.process.steps.every(
      (x: { active: boolean }) => !x.active,
    ),
  ).toBe(true);
  expect(copied.status).toBe('draft');
  expect(copied.definition).toMatchObject({
    companies: [],
    contacts: [],
    tasks: [],
    roles: [],
    events: [],
    sources: [],
    chats: [],
    campaigns: [],
  });
  await request(read(copy.id), undefined, 403);
  const local = randomUUID();
  await q
    .insertInto('officeProfileData')
    .values({
      profileId: local,
      revision: 1,
      ownerId: u.user.id,
      model: JSON.stringify({ info: { name: 'Local', private: true } }),
    })
    .execute();
  await request(url, command('Out of scope', 1, local), 403);
  const privateProject = await save({
    ...command('Local only', 1, local),
    definition: {
      name: 'Local only',
      description: '',
      goal: '',
      filter: { industry: '', country: '', search: '' },
    },
  });
  expect((await request(read(privateProject.id))).rows).toEqual([]);
  const invalid = command('Stale', 1);
  const changed = await request(url, invalid);
  await request(
    url,
    {
      ...invalid,
      confirmation: changed.token,
      definition: { ...invalid.definition, name: 'Drift' },
    },
    409,
  );
  expect(
    (await request(url)).projects.every(
      (item: object) => !('definition' in item) && !('history' in item),
    ),
  ).toBe(true);
  const retryFollow = await exerciseFollow(
    request,
    baseRun,
    firstRecord,
    b.id,
    other.id,
  );
  await verifyProjectResearch(
    q,
    request,
    run,
    baseRun,
    directory.options.sources[0].id,
  );
  const rename = { ...command('New', 0), projectId: a.id, revision: 1 };
  const edit = await save(rename);
  expect(edit.id).toBe(a.id);
  await retryFollow(409);
  await request(
    run,
    { ...baseRun, action: 'preview', record: firstRecord },
    409,
  );
  await request(url, rename, 409);
  await save({ ...rename, revision: 2, action: 'rollback', targetRevision: 1 });
  expect(
    (await request(url)).projects.find((x: { id: string }) => x.id === a.id)
      .name,
  ).toBe('A');
  await save({ ...rename, action: 'archive', revision: 3 });
  await request(read(a.id), undefined, 403);
  await save({ ...rename, action: 'restore', revision: 4 });
  await request(read(a.id), undefined, 403);
  await save({ ...rename, revision: 5 });
  const empty = await save({
    ...rename,
    revision: 6,
    definition: { ...rename.definition, excludeCompanies: [firm.id] },
  });
  expect((await request(read(empty.id))).rows).toHaveLength(0);
  await q.deleteFrom('officeProfileBindings').where('id', '=', one).execute();
  await request(read(b.id), undefined, 403);
  await retryFollow(403);
  await request(run, { ...baseRun, projectId: b.id, action: 'list' }, 403);
  expect((await request(read(other.id))).rows).toHaveLength(1);
}, 60000);
