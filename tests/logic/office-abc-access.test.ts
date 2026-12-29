// @vitest-environment node
import { insertEvidenceMail } from './office-evidence-mail-fixture.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import {
  mailServiceToken,
  type MailService,
} from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  DEMO_MAIL_NAME,
  DEMO_MAIL_SECRET,
  DEMO_MAIL_TYPE,
} from '../../server/providers/crm/demo-mail.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { openLocalReviewedArchive } from '../../server/providers/crm/office-archive-provider.js';
import {
  publishEvidence,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';
import { officeArchiveToken } from '../../server/providers/crm/office-modul-chat.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { samplePdf } from './office-beleg-fixtures.js';

register();

const origin = 'http://localhost';
const seller = 'crm-sales-representative';
const tenant = 'abc-isolated-tenant';
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_SAMPLE_ROUND', '0');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
vi.stubEnv('AI_OFFICE_PREVIEW_AUTOLOGIN', 'false');
vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
vi.stubEnv('APP_SERVER_PORT', '14914');
vi.stubEnv('OFFICE_TENANT_ID', tenant);
const test = createAppTest({
  createServer: createStandaloneServer,
  scope: 'test',
  connections: ['main'],
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-abc-auth-secret-at-least-32-characters',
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

function post(session: TestSession, path: string, input: unknown) {
  return session.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify(input),
  });
}

function sessionForRoles(
  admin: TestSession,
  user: TestSession,
  roles: string[],
) {
  return admin.fetch('/users/' + user.user.id, {
    method: 'PATCH',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify({ roleScopes: { app: roles } }),
  });
}

async function data(res: Response, status = 200) {
  const body = await res.json();
  expect(res.status).toBe(status);
  return body.data;
}

async function provision(
  testApp: Parameters<typeof signIn>[0],
  admin: TestSession,
  name: string,
  roles: string[],
) {
  const credentials = {
    email: name + '@example.invalid',
    password: randomUUID(),
  };
  const user = await data(
    await post(admin, '/users', {
      ...credentials,
      name,
      roleScopes: { app: roles },
    }),
    201,
  );
  expect(user.roleScopes.app).toEqual(roles);
  return { credentials, session: await signIn(testApp, credentials) };
}

function connect(mail: MailService, actorId: string, address: string) {
  return mail.connectAccount(
    { actorId },
    {
      provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
      address,
      username: address,
      password: DEMO_MAIL_SECRET,
      initialSyncReceivedAfter: new Date().toISOString(),
    },
  );
}

test('C · ordinary reviewer assigns a current relationship and archives only with live native and folder grants', async ({
  app,
  testApp,
  connection: { query },
  onTestFinished,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const { session: reviewer } = await provision(
    testApp,
    admin,
    'abc-reviewer',
    [seller],
  );
  const { session: other } = await provision(
    testApp,
    admin,
    'abc-other-reviewer',
    [seller],
  );
  const sets = app.container.resolve(authorizationToken).permissionSets;
  const permissionSet = 'synthetic-abc-review-settings';
  await sets.create({
    key: permissionSet,
    title: 'Synthetic evidence reviewer',
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
      {
        resource: { type: 'settings', id: 'crm' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  const grantSettings = () => sets.assign({
    permissionSet,
    subject: { type: 'user', id: reviewer.user.id },
  });
  let assignment = await grantSettings();
  await sets.assign({
    permissionSet,
    subject: { type: 'user', id: other.user.id },
  });

  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, reviewer.user);
  const company = await crm.save(actor, 'companies', {
    name: 'Synthetic buyer company',
  });
  const address = 'archive-buyer@example.invalid';
  const contact = await crm.save(actor, 'contacts', {
    name: 'Synthetic buyer',
    companyId: company.id,
    email: address,
    employed: true,
  });
  const forwardingAddress = 'archive-forward@example.invalid';
  const forwardingContact = await crm.save(actor, 'contacts', {
    name: 'Synthetic forwarding contact',
    companyId: company.id,
    email: forwardingAddress,
    employed: true,
  });
  const setEmployed = async (id: unknown, employed: boolean) => {
    await query
      .updateTable('crmContacts')
      .set({ employed })
      .where('id', '=', String(id))
      .execute();
  };
  const mail = app.container.resolve(mailServiceToken);
  const mailbox = 'archive-reviewer@example.invalid';
  const account = await connect(mail, actor.id, mailbox);
  const scope = {
    tenantId: tenant,
    userId: actor.id,
    profileId: randomUUID(),
    relationshipId: 'current-buyer',
  };
  await query
    .insertInto('officeProfileData')
    .values({
      ownerId: actor.id,
      profileId: scope.profileId,
      revision: 1,
      model: JSON.stringify({ tables: [], receipts: [] }),
    })
    .execute();
  const savedAt = new Date().toISOString();
  const preference = () => ({
    id: randomUUID(),
    userId: actor.id,
    createdAt: savedAt,
    updatedAt: savedAt,
  });
  // These probe preferences narrow the already native-authorized session.
  await query
    .insertInto('userPreferences')
    .values([
      {
        ...preference(),
        key: 'office.r14.' + scope.profileId + '.5.0',
        value: JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil':
            'Tabelle lesen, Mailtext, Anhänge, Preis, Freigeben, Datei ablegen',
        }),
      },
      {
        ...preference(),
        key: 'office.r14.' + scope.profileId + '.2.0',
        value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Drive' }),
      },
    ])
    .execute();

  const directory = await mkdtemp(
    join(await realpath(tmpdir()), 'office-abc-archive-'),
  );
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const archive = openLocalReviewedArchive(directory);
  onTestFinished(() => archive.close());
  app.container.instance(officeArchiveToken, archive.provider);
  const root = 'reviewed-root',
    folder = 'invoices';
  const at = Date.now(),
    until = at + 600_000;
  archive.grantFolder(scope, root, folder, until);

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
    numberRangeId: 'test',
    customerNumber: '100',
  };
  const message = {
    ...scope,
    accountId: account.id,
    messageId: randomUUID(),
    threadId: 'invoice-thread',
    folderId: 'INBOX',
    direction: 'in' as const,
    at,
    revision: 1,
    text: 'Synthetic invoice',
    readable: true,
    automatic: false,
    party: 'buyer',
  };
  const bytes = samplePdf('Synthetic invoice PO-1');
  const file = {
    ...scope,
    id: randomUUID(),
    orderId: 'order-1',
    version: 'v1',
    kind: 'invoice' as const,
    messageId: message.messageId,
    name: 'invoice.pdf',
    mime: 'application/pdf',
    readable: true,
    base64: bytes.toString('base64'),
    digest: createHash('sha256').update(bytes).digest('hex'),
  };
  const source: EvidenceSource = {
    scope,
    active: true,
    providerVerified: true,
    ruleVersion: '1',
    expiresAt: until,
    accountId: account.id,
    alias: mailbox,
    inboxId: 'INBOX',
    folderIds: ['INBOX'],
    labelId: '',
    move: false,
    actions: ['file'],
    services: ['file'],
    rows: [
      message.messageId,
      file.id,
      file.orderId,
      String(forwardingContact.id),
      String(company.id),
    ],
    forwarding: [
      {
        companyId: String(company.id),
        contactId: String(forwardingContact.id),
        address: forwardingAddress,
        role: 'buyer',
        orderId: file.orderId,
        from: relation.from,
        until,
      },
    ],
    fields: [],
    readMail: true,
    readFiles: true,
    readPrices: true,
    relation,
    relations: [relation],
    assignment: {
      messageId: message.messageId,
      providerId: 'synthetic-invoice',
    },
    messages: [message],
    files: [file],
    rootId: root,
    folders: [
      {
        ...scope,
        id: folder,
        kind: 'invoice',
        rootId: root,
        writable: true,
        archiveProviderId: archive.provider.id,
      },
    ],
    drafts: [],
    lines: [],
    evidence: [],
    editions: [],
    visits: [],
    tasks: { owners: [], owner: '', zone: 'UTC', existing: [] },
  };
  await insertEvidenceMail(query, account.id, message.messageId, at);
  await publishEvidence(query, source, 0);

  // Substitute only the provider read of the synthetic original. Mailbox
  // ownership, browser sessions, settings grants and CRM row checks are native.
  const read = vi
    .spyOn(mail, 'getMessage')
    .mockImplementation(async (ctx, accountId, id) => {
      expect([ctx.actorId, accountId, id]).toEqual([
        actor.id,
        account.id,
        message.messageId,
      ]);
      return {
        id,
        accountId,
        providerMessageId: id,
        subject: 'Synthetic',
        labelIds: [], replyTo: [], references: [], cc: [], bcc: [],
        read: true, starred: false, draft: false, todo: false, hasAttachments: true,
        conversationId: message.threadId,
        folderIds: [message.folderId],
        from: { address },
        to: [{ address: mailbox }],
        text: message.text,
        receivedAt: new Date(at).toISOString(),
        attachments: [
          {
            id: file.id,
            providerAttachmentId: file.id,
            inline: false,
            messageId: id,
            fileName: file.name,
            size: bytes.length,
            contentType: file.mime,
          },
        ],
      } satisfies Awaited<ReturnType<typeof mail.getMessage>>;
    });
  const getAttachment = vi
    .spyOn(mail, 'getAttachment')
    .mockImplementation(async (ctx, accountId, id, fileId) => {
      expect([ctx.actorId, accountId, id, fileId]).toEqual([
        actor.id,
        account.id,
        message.messageId,
        file.id,
      ]);
      return {
        fileName: file.name,
        contentType: file.mime,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      };
    });
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(Error('Unexpected mail'));
  onTestFinished(() => {
    read.mockRestore();
    getAttachment.mockRestore();
    send.mockRestore();
  });

  const flowId = randomUUID();
  await query
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: actor.id,
      flowId,
      revision: 1,
      savedAt: new Date(at).toISOString(),
      definition: JSON.stringify({
        profileId: scope.profileId,
        profileName: 'Synthetic',
        name: 'Archive current invoice',
        instructions: 'Archive the reviewed original',
        goals: ['O3'],
        event: '',
        kind: 'automation',
        mapping: [],
        start: 'manual',
      }),
    })
    .execute();
  await query
    .insertInto('officeFlowStates')
    .values({
      ownerId: actor.id,
      flowId,
      revision: 1,
      sequence: 1,
      state: 'active',
      changedAt: new Date(at).toISOString(),
    })
    .execute();
  const call = (session: TestSession, action: object) =>
    post(session, '/systemSettings/officeEvidence', {
      profileId: scope.profileId,
      relationshipId: scope.relationshipId,
      ...action,
    });
  const view = { action: 'view', filter: { phrase: '', party: '' } };
  const preview = await data(await call(reviewer, view));
  expect(preview.pending).toMatchObject({ messageId: message.messageId });
  const choose = {
    action: 'choose',
    confirmed: true,
    token: preview.pending.token,
  };
  expect((await call(other, choose)).status).toBe(403);
  expect(
    (await call(reviewer, { ...choose, relationshipId: 'foreign-buyer' }))
      .status,
  ).toBe(403);
  // Withdraw the native account after preflight but before the CRM write.
  const originalRead = read.getMockImplementation()!;
  read.mockImplementationOnce(async (...args) => {
    const original = await originalRead(...args);
    await query
      .updateTable('mailAccounts')
      .set({ address: 'changed@example.invalid' })
      .where('id', '=', account.id)
      .execute();
    return original;
  });
  expect((await call(reviewer, choose)).status).toBe(403);
  expect(read).toHaveBeenCalled();
  await query
    .updateTable('mailAccounts')
    .set({ address: mailbox })
    .where('id', '=', account.id)
    .execute();
  expect(await data(await call(reviewer, choose))).toMatchObject({
    status: 'completed',
  });
  expect((await call(reviewer, choose)).status).toBe(403);

  const { choices } = await data(await call(reviewer, view));
  expect(choices).toEqual([expect.objectContaining({ operation: 'file' })]);
  const proposed = await data(
    await call(reviewer, {
      action: 'propose',
      choices: [choices[0].id],
      flowId,
      revision: 1,
      sequence: 1,
    }),
  );
  const command = (action: string, revision: number) => ({
    action: 'review',
    command: { action, id: proposed.id, revision },
  });
  const confirm = command('confirm', proposed.revision);
  await setEmployed(forwardingContact.id, false);
  expect((await call(reviewer, confirm)).status).toBe(403);
  await setEmployed(forwardingContact.id, true);
  const confirmed = await data(
    await call(reviewer, command('confirm', proposed.revision)),
  );
  const execute = command('execute', confirmed.revision);
  const key = JSON.stringify([
    tenant,
    scope.profileId,
    scope.relationshipId,
    folder,
    file.orderId,
    file.digest,
  ]);
  const lookup = () => archive.provider.lookup(scope, root, folder, key);
  const receipts = () =>
    query
      .selectFrom('officeEditorLedger')
      .select('entry')
      .where('kind', '=', 'receipt')
      .execute();

  expect((await call(other, execute)).status).toBe(403);
  read.mockImplementationOnce(async (...args) => {
    const original = await originalRead(...args);
    await setEmployed(contact.id, false);
    return original;
  });
  expect((await call(reviewer, execute)).status).toBe(403);
  expect(await lookup()).toEqual({ status: 'missing' });
  expect(await receipts()).toEqual([]);
  await setEmployed(contact.id, true);
  read.mockImplementationOnce(async (...args) => {
    const original = await originalRead(...args);
    await sets.revoke(assignment.id);
    return original;
  });
  expect((await call(reviewer, execute)).status).toBe(403);
  expect(await lookup()).toEqual({ status: 'missing' });
  expect(await receipts()).toEqual([]);
  assignment = await grantSettings();
  archive.revokeFolder(scope, root, folder);
  expect((await call(reviewer, execute)).status).toBe(403);
  expect(await receipts()).toEqual([]);
  archive.grantFolder(scope, root, folder, until);
  expect(await lookup()).toEqual({ status: 'missing' });
  expect(await data(await call(reviewer, execute))).toMatchObject({
    status: 'completed',
    receipts: [expect.any(String)],
  });
  expect(await lookup()).toMatchObject({
    status: 'found',
    child: { digest: file.digest, name: file.name },
  });
  const archived = {
    action: 'archive',
    fileId: file.id,
    version: file.version,
  };
  expect(await data(await call(reviewer, archived))).toMatchObject({
    archived: { name: file.name, base64: file.base64, version: file.version },
  });

  await setEmployed(contact.id, false);
  expect(await data(await call(reviewer, archived))).toMatchObject({
    archived: { name: file.name, version: file.version },
  });
  expect((await call(reviewer, execute)).status).toBe(403);
  expect(await receipts()).toHaveLength(1);
  await setEmployed(contact.id, true);
  expect(await data(await call(reviewer, execute))).toMatchObject({
    status: 'completed',
    receipts: [expect.any(String)],
  });

  await sets.revoke(assignment.id);
  expect((await call(reviewer, archived)).status).toBe(403);
  expect((await call(reviewer, execute)).status).toBe(403);
  expect(await receipts()).toHaveLength(1);
  expect(send).not.toHaveBeenCalled();
});

test('B · ordinary operator prepares a personal draft and a stale plan cannot draft after native role withdrawal', async ({
  app,
  testApp,
  connection: { query },
  onTestFinished,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const { session: owner } = await provision(testApp, admin, 'abc-drafter', [
    seller,
  ]);
  const { session: other } = await provision(
    testApp,
    admin,
    'abc-foreign-drafter',
    [seller],
  );
  const current = 'a'.repeat(64),
    foreign = 'b'.repeat(64);
  await query
    .insertInto('officeAcqMandates')
    .values([
      {
        id: current,
        slug: 'abc-current',
        label: 'Current',
        ownerId: admin.user.id,
        programIndustries: '[]',
      },
      {
        id: foreign,
        slug: 'abc-foreign',
        label: 'Foreign',
        ownerId: admin.user.id,
        programIndustries: '[]',
      },
    ])
    .execute();
  const sets = app.container.resolve(authorizationToken).permissionSets;
  // Assignment options are created from mandate rows by the native Users service.
  const role = (id: string) => 'office-acq-read-' + id;
  for (const [session, id] of [
    [owner, current],
    [other, foreign],
  ] as const) {
    await data(await sessionForRoles(admin, session, [seller, role(id)]));
  }
  expect(
    (await owner.fetch('/workspace/acquisition?mandate=abc-current')).status,
  ).toBe(200);
  expect(
    (await owner.fetch('/workspace/acquisition?mandate=abc-foreign')).status,
  ).toBe(403);
  const crm = app.container.resolve(crmToken);
  async function recipient(session: TestSession, email: string) {
    const actor = crmActor(crm.authz, session.user);
    const company = await crm.save(actor, 'companies', { name: email });
    return crm.save(actor, 'contacts', {
      name: email,
      companyId: company.id,
      email,
      employed: true,
    });
  }
  const address = 'abc-recipient@example.invalid';
  const foreignAddress = 'abc-foreign-recipient@example.invalid';
  const contact = await recipient(owner, address);
  const foreignContact = await recipient(other, foreignAddress);
  const mail = app.container.resolve(mailServiceToken);
  const context = { actorId: owner.user.id };
  const account = await connect(
    mail,
    context.actorId,
    'abc-personal@example.invalid',
  );
  const [identity] = await mail.listIdentities(context, account.id);
  const save = vi.spyOn(mail, 'saveDraft');
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(Error('Unexpected mail'));
  onTestFinished(() => {
    save.mockRestore();
    send.mockRestore();
  });
  const propose = (recordId: unknown, to: string) =>
    post(owner, '/plans', {
      title: 'Synthetic personal draft',
      steps: [
        {
          op: 'mail.draft',
          params: {
            entity: 'contacts',
            recordId,
            accountId: account.id,
            identityId: identity.id,
            to: [to],
            subject: 'Synthetic subject',
            text: 'Manual draft body',
          },
        },
      ],
    });
  const execute = (plan: { id: string; revision: number }) =>
    post(owner, '/plans/' + plan.id + '/execute', { revision: plan.revision });

  for (const [record, mandateId] of [
    [contact, current],
    [foreignContact, foreign],
  ] as const) {
    await query
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        mandateId,
        companyId: String(record.companyId),
        externalId: String(record.companyId),
        industry: 'synthetic',
      })
      .execute();
    await query
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId,
        companyId: String(record.companyId),
        externalId: String(record.id),
        contactId: String(record.id),
      })
      .execute();
  }
  expect((await propose(foreignContact.id, foreignAddress)).status).toBe(400);
  const initial = await data(await propose(contact.id, address), 201);
  expect(save).not.toHaveBeenCalled();
  const confirmed = await data(await execute(initial));
  expect(confirmed.steps).toEqual([
    expect.objectContaining({
      status: 'done',
      result: expect.objectContaining({
        draftId: expect.any(String),
        draftRevision: 1,
      }),
    }),
  ]);
  const draftId = confirmed.steps[0].result.draftId;
  expect(await mail.getMessage(context, account.id, draftId)).toMatchObject({
    draft: true,
    accountId: account.id,
    subject: 'Synthetic subject',
    to: [{ address }],
  });

  const changed = await data(await propose(contact.id, address), 201);
  await query
    .updateTable('officeAcqPeople')
    .set({ id: randomUUID() })
    .where('contactId', '=', String(contact.id))
    .execute();
  expect(await data(await execute(changed))).toMatchObject({
    status: 'failed',
    steps: [{ status: 'pending', result: null }],
  });
  expect(save).toHaveBeenCalledTimes(1);
  const stale = await data(await propose(contact.id, address), 201);
  const assignment = await query
    .selectFrom('authorizationPermissionSetAssignments')
    .select('id')
    .where('subjectId', '=', owner.user.id)
    .where('permissionSetKey', '=', seller)
    .executeTakeFirstOrThrow();
  await sets.revoke(String(assignment.id));
  const result = await data(await execute(stale));
  expect(result).toMatchObject({
    status: 'stale',
    steps: [{ status: 'pending', result: null }],
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(
    await query
      .selectFrom('mailMessages')
      .select('id')
      .where('accountId', '=', account.id)
      .where('draft', '=', true)
      .execute(),
  ).toEqual([{ id: draftId }]);
  expect(send).not.toHaveBeenCalled();
});
