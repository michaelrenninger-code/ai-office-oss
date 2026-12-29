import {
  prepareOfficeTarget,
  applyOfficeTarget,
  type OfficeTargetAdapter,
} from '../../server/providers/crm/office-b-targets.js';
import { insertEvidenceMail } from './office-evidence-mail-fixture.js';
import { randomUUID, createHash } from 'node:crypto';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { CrmError } from '../../server/providers/crm/schema.js';
import {
  publishEvidence,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('NOCOBASE_TEST_DB_DIALECT', 'sqlite');
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
vi.stubEnv('APP_SERVER_PORT', '14914');
vi.stubEnv('OFFICE_TENANT_ID', 'fall-api-test');

const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'fall-api-test-secret-at-least-32-characters',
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

const operationKey = () => Date.now() + '.' + randomUUID();
function post(
  session: TestSession,
  path: string,
  input: unknown,
  key = operationKey(),
) {
  return session.fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': key,
      Origin: origin,
    },
    body: JSON.stringify(input),
  });
}

async function data(res: Response, status = 200) {
  const body = await res.json();
  expect({ status: res.status, body }).toMatchObject({ status });
  return body.data;
}

test('F1 · two cookie sessions consume one confirmed effect and read the same receipt', async ({
  app,
  testApp,
  connection: { query },
  request,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  async function operator(name: string, roles: string[]) {
    const credentials = {
      email: name + '@example.invalid',
      password: randomUUID(),
    };
    await data(
      await post(admin, '/users', {
        name,
        ...credentials,
        roleScopes: { app: roles },
      }),
      201,
    );
    return credentials;
  }
  const credentials = await operator('f1-owner', [
    'root',
    'crm-sales-representative',
  ]);
  const first = await signIn(testApp, credentials);
  const second = await signIn(testApp, credentials);
  expect(second.user.id).toBe(first.user.id);
  expect(second.cookie !== first.cookie).toBe(true);

  const outsider = await signIn(
    testApp,
    await operator('foreign-operator', ['root']),
  );
  expect(outsider.user.id).not.toBe(first.user.id);

  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, { id: first.user.id });
  const company = await crm.save(actor, 'companies', {
    name: 'Synthetic F1 works',
  });
  const address = 'buyer@example.invalid';
  const contact = await crm.save(actor, 'contacts', {
    name: 'Synthetic buyer',
    companyId: company.id,
    email: address,
    employed: true,
  });
  const scope = {
    userId: first.user.id,
    tenantId: 'fall-api-test',
    profileId: randomUUID(),
    relationshipId: 'synthetic-buyer',
  };
  const flowId = randomUUID();
  const flowDefinition = {
    profileId: scope.profileId,
    profileName: 'Synthetic F1',
    name: 'Read order and record task',
    instructions: 'Review the synthetic request',
    goals: ['O5'],
    event: '',
    kind: 'automation',
    mapping: [],
    start: 'manual',
  };
  async function activate(revision: number) {
    await query
      .insertInto('officeFlowVersions')
      .values({
        id: randomUUID(),
        ownerId: scope.userId,
        flowId,
        revision,
        definition: JSON.stringify(flowDefinition),
        savedAt: new Date().toISOString(),
      })
      .execute();
    await query
      .insertInto('officeFlowStates')
      .values({
        ownerId: scope.userId,
        flowId,
        revision,
        sequence: revision,
        state: 'active',
        changedAt: new Date().toISOString(),
      })
      .execute();
  }
  await activate(1);
  await query
    .insertInto('officeProfileData')
    .values({
      ownerId: scope.userId,
      profileId: scope.profileId,
      revision: 1,
      model: JSON.stringify({ tables: [], receipts: [] }),
    })
    .execute();
  const roleKey = 'office.r14.' + scope.profileId + '.5.0';
  const rights = (approve: boolean) =>
    JSON.stringify({
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil':
        'Tabelle lesen, Mailtext, Aufgabe' + (approve ? ', Freigeben' : ''),
    });
  const savedAt = new Date().toISOString();
  const preference = () => ({
    id: randomUUID(),
    userId: scope.userId,
    createdAt: savedAt,
    updatedAt: savedAt,
  });
  await query
    .insertInto('userPreferences')
    .values([
      {
        ...preference(),
        key: roleKey,
        value: rights(true),
      },
      {
        ...preference(),
        key: 'office.r14.' + scope.profileId + '.2.0',
        value: JSON.stringify({ 'Verbundene Dienste': 'Mail' }),
      },
    ])
    .execute();

  const mailbox = 'f1-operator@example.invalid';
  const accountId = randomUUID();
  const messageId = randomUUID();
  const at = Date.now();
  const until = at + 240_000;
  const title = 'Bitte prüfen bis 2038-07-12 10:30';
  const text = title + '!';
  const dueAt = '2038-07-12T08:30:00.000Z';
  const relation = {
    ...scope,
    companyId: String(company.id),
    contactId: String(contact.id),
    address,
    direction: 'in' as const,
    role: 'buyer',
    from: at - 60_000,
    until,
    archived: false,
    sourceId: 'synthetic-erp',
    numberRangeId: 'sample',
    customerNumber: '100',
  };
  const source: EvidenceSource = {
    scope,
    active: true,
    providerVerified: true,
    ruleVersion: '1',
    expiresAt: at + 600_000,
    accountId,
    alias: mailbox,
    inboxId: 'INBOX',
    folderIds: ['INBOX'],
    labelId: '',
    move: false,
    actions: ['task'],
    services: ['task'],
    rows: [messageId],
    fields: [],
    readMail: true,
    readFiles: false,
    readPrices: false,
    relation,
    relations: [relation],
    messages: [
      {
        ...scope,
        accountId,
        messageId,
        direction: 'in',
        folderId: 'INBOX',
        threadId: 'synthetic-thread',
        text,
        party: 'Buyer',
        automatic: false,
        readable: true,
        revision: 1,
        at,
      },
    ],
    rootId: 'synthetic-root',
    files: [],
    folders: [],
    drafts: [],
    lines: [],
    evidence: [],
    editions: [],
    visits: [],
    tasks: {
      owner: scope.userId,
      owners: [scope.userId],
      zone: 'Europe/Berlin',
      existing: [],
    },
    taskTarget: 'synthetic-crm',
  };
  await publishEvidence(query, source, 0);
  // Substitute just the Mail read boundary. The router, sessions, reviewer
  // transaction and CRM writes below all use the real isolated application.
  const mail = app.container.resolve(mailServiceToken);
  const now = new Date(at).toISOString();
  await query
    .insertInto('mailAccounts')
    .values({
      id: accountId,
      userId: scope.userId,
      providerType: 'synthetic',
      providerName: 'synthetic',
      credentialReference: 'fixture-no-credential',
      address: mailbox,
      scopes: '[]',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  await insertEvidenceMail(query, accountId, messageId, at);
  vi.spyOn(mail, 'getMessage').mockImplementation(async (ctx, account, id) => {
    expect([ctx.actorId, account]).toEqual([scope.userId, accountId]);
    const original = source.messages.find((m) => m.messageId === id);
    if (!original) throw Error('Unexpected synthetic original');
    return {
      id,
      accountId,
      providerMessageId: id,
      labelIds: [],
      cc: [],
      bcc: [],
      subject: 'Prüfung',
      read: true,
      starred: false,
      draft: false,
      hasAttachments: false,
      todo: false,
      replyTo: [],
      references: [],
      conversationId: original.threadId,
      folderIds: [original.folderId],
      from: { address },
      to: [{ address: mailbox }],
      text: original.text,
      receivedAt: new Date(original.at).toISOString(),
      attachments: [],
    };
  });
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(Error('Unexpected mail'));
  let afterSave: (() => Promise<void>) | undefined;
  const nativeSave = crm.save.bind(crm);
  const save = vi.spyOn(crm, 'save').mockImplementation(async (...args) => {
    const row = await nativeSave(...args);
    if (args[1] === 'tasks') await afterSave?.();
    return row;
  });

  const path = '/systemSettings/officeEvidence';
  const base = {
    profileId: scope.profileId,
    relationshipId: scope.relationshipId,
  };
  const call = (session: TestSession, action: object, key?: string) =>
    post(session, path, { ...base, ...action }, key);
  const view = (session: TestSession) =>
    call(session, {
      action: 'view',
      filter: { phrase: '', party: '' },
    }).then((res) => data(res));
  const review = (
    session: TestSession,
    id: string,
    revision: number,
    action: 'confirm' | 'execute',
    key?: string,
  ) =>
    call(session, { action: 'review', command: { id, revision, action } }, key);
  const choices = (await view(first)).choices;
  expect(choices).toHaveLength(1);
  expect(choices[0]).toMatchObject({ operation: 'task' });
  async function confirm(session: TestSession) {
    const proposed = await data(
      await call(session, {
        action: 'propose',
        choices: [choices[0].id],
        flowId,
        revision: 1,
        sequence: 1,
      }),
    );
    return data(
      await review(session, proposed.id, proposed.revision, 'confirm'),
    );
  }
  const main = await confirm(first);
  const rival = await confirm(second);
  expect(rival.id).not.toBe(main.id);
  const execute = (session: TestSession, id = main.id, key?: string) =>
    review(session, id, main.revision, 'execute', key);
  const tasks = () =>
    query
      .selectFrom('crmTasks')
      .select([
        'id',
        'ownerId',
        'companyId',
        'name',
        'dueAt',
        'status',
        'updatedAt',
      ])
      .where('companyId', '=', String(company.id))
      .execute();
  const receipts = () =>
    query
      .selectFrom('officeEditorLedger')
      .select(['kind', 'revision', 'entry'])
      .where('kind', '=', 'receipt')
      .execute();
  const history = () =>
    query
      .selectFrom('officeEditorLedger')
      .select(['kind', 'revision'])
      .where(
        'stream',
        '=',
        createHash('sha256')
          .update(
            JSON.stringify(['review', scope.tenantId, scope.userId, main.id]),
          )
          .digest('hex'),
      )
      .orderBy('revision', 'asc')
      .execute();

  expect(
    (
      await request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...base,
          action: 'review',
          command: {
            id: main.id,
            revision: main.revision,
            action: 'execute',
          },
        }),
      })
    ).status,
  ).toBe(401);
  const denial = await execute(outsider);
  expect(denial.status).toBe(403);
  expect(await denial.text()).not.toContain(main.id);
  expect(
    (await review(second, main.id, main.revision + 1, 'execute')).status,
  ).toBe(409);

  async function afterAssignmentExpires(check: () => Promise<void>) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(until + 1);
    try {
      await check();
    } finally {
      vi.useRealTimers();
    }
  }
  await afterAssignmentExpires(async () => {
    expect((await execute(second)).status).toBe(403);
  });
  expect(await tasks()).toEqual([]);
  expect(await receipts()).toEqual([]);

  const storedTargets = () =>
    query.selectFrom('officeEvidenceObjects').select(['id']).execute();
  const taskHistory = () =>
    query
      .selectFrom('crmHistory')
      .select('recordId')
      .where('entity', '=', 'tasks')
      .execute();
  const priorHistory = await history();
  afterSave = async () => {
    throw new CrmError('conflict', 409);
  };
  expect((await execute(first)).status).toBe(409);
  expect(await tasks()).toEqual([]);
  expect(await receipts()).toEqual([]);
  expect(await storedTargets()).toEqual([]);
  expect(await taskHistory()).toEqual([]);
  expect(await history()).toEqual(priorHistory);
  expect(save.mock.calls.filter(([, type]) => type === 'tasks')).toHaveLength(
    1,
  );
  save.mockClear();

  const taskWritten = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  afterSave = async () => {
    taskWritten.resolve();
    await finish.promise;
  };
  const keys = [operationKey(), operationKey()];
  // B8-T. The B service can request only the already confirmed A command.
  // Read its receipt through a second session and then inspect the CRM row.
  const taskProposal = prepareOfficeTarget({
    run: {
      binding: {
        version: 1,
        actorId: scope.userId,
        mandateId: scope.tenantId,
        profileId: scope.profileId,
        rightsId: roleKey,
        kind: 'automation',
        definitionId: flowId,
        revision: 1,
        dependencyId: scope.relationshipId,
      },
      event: { source: 'mail', accountId, eventId: messageId },
      runId: String(main.id),
      effect: {
        caseId: String(main.id),
        actionId: 'recognize',
        targetId: String(company.id),
        occurrenceId: String(choices[0].id),
      },
    },
    sourceVersion: String(source.messages[0].revision),
    targetVersion: String(main.revision),
    action: {
      kind: 'recognize',
      title,
      ownerId: scope.userId,
      zone: source.tasks.zone,
      dueAt,
    },
  });
  if (taskProposal.status !== 'ready') throw Error(taskProposal.reason);
  const responses: Response[] = [];
  const target: OfficeTargetAdapter = {
    scope: 'synthetic',
    deduplication: 'atomicPersistent',
    async check() {
      const latest = await history();
      if (latest.at(-1)?.kind !== 'confirmed' || (await tasks()).length)
        return { status: 'blocked' };
      return {
        status: 'ready',
        taskState: 'open',
        sourceVersion: String(source.messages[0].revision),
        targetVersion: String(latest.at(-1)?.revision),
      };
    },
    async submit(plan) {
      expect(plan).toEqual(taskProposal.plan);
      responses.push(await execute(first, main.id, keys[0]));
      throw Error('Simulated loss after native commit');
    },
    async read(plan) {
      if (plan.effectKey !== taskProposal.plan.effectKey)
        return { status: 'unknown' };
      const reviews = (await view(second)).caseView.recovery.reviews as {
        id: string;
        status: string;
        lastReceipt?: string;
      }[];
      const visible = reviews.find((r) => r.id === main.id);
      if (!visible) return { status: 'unknown' };
      const rows = await tasks();
      if (!rows.length && visible.status === 'confirmed')
        return { status: 'notAccepted', final: true };
      const found = rows.find((row) => row.id === visible.lastReceipt);
      if (!found || found.status !== 'open' || visible.status !== 'completed')
        return { status: 'unknown' };
      return {
        status: 'accepted',
        receipt: {
          effectKey: plan.effectKey,
          mandateId: scope.tenantId,
          targetId: String(found.companyId),
          targetVersion: String(main.revision),
          resultId: String(found.id),
          resultVersion: String(found.updatedAt),
          observed: {
            effect: 'taskProposal',
            kind: 'recognize',
            ownerId: String(found.ownerId),
            title: String(found.name),
            zone: source.tasks.zone,
            dueAt: String(found.dueAt),
          },
        },
      };
    },
  };
  const submitConfirmed = () =>
    applyOfficeTarget(
      taskProposal.plan,
      target,
      async () => first.user.id === scope.userId && main.status === 'confirmed',
    );
  const working = submitConfirmed().then((result) => {
    expect(result).toMatchObject({ status: 'accepted' });
    return responses[0];
  });
  await Promise.race([
    taskWritten.promise,
    working.then((res) => {
      throw new Error('Task not written before response ' + res.status);
    }),
  ]);
  const concurrent = execute(second, main.id, keys[1]);
  finish.resolve();
  const completed = await Promise.all(
    [working, concurrent].map(async (response) => data(await response)),
  );
  expect(completed[1]).toEqual(completed[0]);
  const storedTasks = await tasks();
  expect(await submitConfirmed()).toMatchObject({
    status: 'accepted',
    receipt: { resultId: storedTasks[0].id },
  });
  expect(responses).toHaveLength(1);
  expect(storedTasks).toEqual([
    {
      id: completed[0].receipts[0],
      ownerId: scope.userId,
      name: title,
      dueAt,
      status: 'open',
      updatedAt: expect.anything(),
      companyId: company.id,
    },
  ]);
  expect(save.mock.calls.filter(([, type]) => type === 'tasks')).toHaveLength(
    1,
  );
  expect(completed[0]).toMatchObject({
    id: main.id,
    revision: 3,
    status: 'completed',
  });
  expect(
    (await receipts()).map((row) => ({
      ...row,
      entry: jsonValue(row.entry),
    })),
  ).toEqual([
    {
      kind: 'receipt',
      revision: 1,
      entry: {
        id: main.id,
        revision: 1,
        eventId: choices[0].id,
        receipt: storedTasks[0].id,
      },
    },
  ]);
  expect(await history()).toEqual([
    { kind: 'proposed', revision: 1 },
    { kind: 'confirmed', revision: 2 },
    { kind: 'completed', revision: 3 },
  ]);
  expect((await execute(second, rival.id)).status).toBe(403);
  expect((await view(second)).caseView.recovery.reviews).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: main.id,
        status: 'completed',
        definitionRevision: 1,
        lastReceipt: storedTasks[0].id,
      }),
    ]),
  );

  await afterAssignmentExpires(async () => {
    const recovered = (await view(second)).caseView.recovery.reviews;
    expect(recovered).not.toContainEqual(
      expect.objectContaining({ id: main.id }),
    );
    expect(recovered).toContainEqual(
      expect.objectContaining({ id: rival.id, status: 'forbidden' }),
    );
  });

  await query
    .updateTable('userPreferences')
    .set({ value: rights(false) })
    .where('userId', '=', scope.userId)
    .where('key', '=', roleKey)
    .execute();
  const deniedReplay = await execute(second);
  expect(deniedReplay.status).toBe(403);
  expect(await deniedReplay.text()).not.toContain(String(storedTasks[0].id));
  await query
    .updateTable('userPreferences')
    .set({ value: rights(true) })
    .where('userId', '=', scope.userId)
    .where('key', '=', roleKey)
    .execute();
  await activate(2);
  expect((await execute(second, rival.id)).status).toBe(409);
  expect((await execute(second)).status).toBe(409);
  expect((await view(second)).caseView.recovery.reviews).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: rival.id,
        status: 'versionChanged',
        definitionRevision: 1,
      }),
    ]),
  );
  expect(await receipts()).toHaveLength(1);
  expect(await storedTargets()).toHaveLength(1);
  expect(await taskHistory()).toEqual([{ recordId: storedTasks[0].id }]);
  expect(await tasks()).toEqual(storedTasks);
  // The same manual route stages a reminder and reviews its effect. A
  // counter-reply published between confirmation and execution disarms it.
  const reference = {
    customer: scope.relationshipId,
    object: 'Preisliste',
    period: 'Testperiode',
    thread: 'synthetic-thread',
    started: at - 7_200_000,
  };
  const wait = {
    id: 'api-reminder',
    version: 'v1',
    purpose: 'Preisrunde',
    expires: source.expiresAt,
    revoked: false,
    allowed: ['plan', 'resume'],
  };
  source.casePlans = [
    {
      work: wait,
      revision: 0,
      command: {
        kind: 'plan',
        reference,
        proof: messageId,
        rule: {
          unit: 'hours',
          count: 1,
          version: wait.version,
          zone: 'UTC',
          holidays: [],
        },
      },
    },
    {
      work: wait,
      revision: 1,
      command: { kind: 'resume', replies: [], cancel: false },
    },
    {
      work: wait,
      revision: 2,
      command: { kind: 'resume', replies: [], cancel: true },
    },
  ];
  await publishEvidence(query, source, 1);
  const stage = async (session: TestSession, kind: string) => {
    const next = (await view(session)).caseView.choices.find(
      (choice: { kind: string }) => choice.kind === kind,
    );
    expect(next).toBeDefined();
    return data(
      await call(session, {
        action: 'case',
        confirmed: true,
        token: next.token,
      }),
    );
  };
  await stage(first, 'plan');
  await stage(second, 'resume');
  const prepared = (await view(first)).choices.find(
    (choice: { detail?: { title?: string } }) =>
      choice.detail?.title === 'Wiedervorlage · Preisliste',
  );
  expect(prepared).toBeDefined();
  const proposal = {
    action: 'propose',
    choices: [prepared.id],
    flowId,
    revision: 2,
    sequence: 2,
  };
  const pending = await data(await call(first, proposal));
  await data(await review(first, pending.id, 1, 'confirm'));

  const replyId = randomUUID();
  const received = Date.now();
  source.rows.push(replyId);
  source.messages.push({
    ...source.messages[0],
    messageId: replyId,
    at: received,
    text: 'Synthetische Korrektur',
  });
  source.casePlans.push({
    work: wait,
    revision: 2,
    command: {
      kind: 'resume',
      cancel: false,
      replies: [{ ...reference, at: received, kind: 'counter' }],
    },
  });
  await insertEvidenceMail(query, accountId, replyId, received);
  await publishEvidence(query, source, 2);
  expect((await review(second, pending.id, 2, 'execute')).status).toBe(403);
  expect((await call(second, proposal)).status).toBe(403);
  const current = await view(second);
  expect(current.caseView.recovery.pauses).toEqual([
    { id: wait.id, reason: 'reply' },
  ]);
  expect(current.caseView.recovery.reviews).toContainEqual(
    expect.objectContaining({ id: pending.id, status: 'blocked' }),
  );
  expect(current.choices).not.toContainEqual(
    expect.objectContaining({ id: prepared.id }),
  );
  await stage(first, 'resume'); // The only offered resume command is explicit cancellation.
  expect((await view(second)).caseView.status).toContainEqual(
    expect.objectContaining({ id: wait.id, revision: 3, decision: 'stop' }),
  );
  expect(await receipts()).toHaveLength(1);
  expect(await tasks()).toEqual(storedTasks);
  expect(send).not.toHaveBeenCalled();
}, 60_000);
