import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { crmToken } from '../../server/providers/crm/index.js';
import type { OfficeRun } from '../../server/providers/crm/office-b-contract.js';
import { captureOfficeBEvent } from '../../server/providers/crm/office-b-events.js';
import { isolatedNativeOfficeResponse } from '../../server/providers/crm/office-b-native-response.js';
import {
  isolatedOfficeResponse,
  officeResponseApprovalId,
  type officeResponsePlan,
  type OfficeResponsePort,
} from '../../server/providers/crm/office-b-response.js';
import type { OfficeEntry } from '../../server/providers/crm/office-b-runtime.js';
import { crmPlansToken } from '../../server/providers/crm/plans/engine.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('NOCOBASE_TEST_DB_DIALECT', 'sqlite');

const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-b3-test-secret-at-least-32-characters',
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

test('native Testfreigaben use a retained pending CRM plan and the private Mail reply draft', async ({
  app,
  connection: { query },
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'b3-owner@example.test',
    password: randomUUID(),
  };
  const invited = await admin.fetch('/users', {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify({
      ...credentials,
      name: 'Synthetische Sachbearbeitung',
      roleScopes: { app: ['crm-sales-representative'] },
    }),
  });
  expect(invited.status).toBe(201);
  const operator = await signIn(testApp, credentials);
  const crm = app.container.resolve(crmToken);
  const plans = app.container.resolve(crmPlansToken);
  const mail = app.container.resolve(mailServiceToken);
  const actor = crmActor(crm.authz, operator.user);
  // A scoped fixture grant opens the B1 gate. CRM and Mail use the seller role.
  const testPermission = 'b3-test-review';
  await crm.authz.permissionSets.create({
    key: testPermission,
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  await crm.authz.permissionSets.assign({
    permissionSet: testPermission,
    subject: { type: 'user', id: actor.id },
  });

  const company = await crm.save(actor, 'companies', {
    name: 'Synthetische Firma',
  });
  const recipient = 'kunde@example.test';
  const contact = await crm.save(actor, 'contacts', {
    name: 'Synthetischer Kunde',
    companyId: company.id,
    email: recipient,
  });
  const context = { actorId: actor.id };
  const sends = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(Error('Unexpected send'));
  const bulk = vi
    .spyOn(mail, 'sendBulk')
    .mockRejectedValue(Error('Unexpected send'));
  const saveDraft = mail.saveDraft.bind(mail);
  const save = vi
    .spyOn(mail, 'saveDraft')
    .mockImplementation(async (ctx, input) => {
      await saveDraft(ctx, input);
      throw Error('Synthetic loss of the native response');
    });
  let draftReadable = false;
  const getMessage = mail.getMessage.bind(mail);
  vi.spyOn(mail, 'getMessage').mockImplementation(async (...args) => {
    const current = await getMessage(...args);
    return current?.draft && !draftReadable ? undefined : current;
  });
  const accountId = randomUUID();
  const identityId = randomUUID();
  const threadId = randomUUID();
  const profileId = randomUUID();
  const messageId = randomUUID();
  const definitionId = randomUUID();
  const mandateId = 'synthetic-b3';
  const at = Date.now();
  const version = new Date(at).toISOString();
  const sender = 'b3-owner@example.test';
  await query
    .insertInto('mailAccounts')
    .values({
      id: accountId,
      userId: actor.id,
      address: sender,
      providerType: 'synthetic',
      providerName: 'synthetic',
      credentialReference: 'test-no-credential',
      scopes: '[]',
      status: 'active',
      createdAt: version,
      updatedAt: version,
    })
    .execute();
  await query
    .insertInto('mailIdentities')
    .values({
      id: identityId,
      accountId,
      address: sender,
      canSend: true,
      primaryForAccountId: accountId,
    })
    .execute();
  const subject = 'Bestellung 101';
  const text = 'Wir bestätigen die Bestellung.';
  await query
    .insertInto('mailMessages')
    .values({
      id: messageId,
      accountId,
      providerMessageId: 'original-101',
      providerConversationId: threadId,
      internetMessageId: '<reply@example.test>',
      subject,
      text,
      sender: JSON.stringify({ address: recipient }),
      recipients: JSON.stringify({
        to: [{ address: sender }],
        cc: [],
        bcc: [],
      }),
      replyTo: '[]',
      references: '[]',
      attachments: '[]',
      sortAt: version,
      receivedAt: version,
      createdAt: version,
      updatedAt: version,
    })
    .execute();
  const run: OfficeRun = {
    binding: {
      version: 1,
      actorId: actor.id,
      profileId,
      mandateId,
      rightsId: 'b3-rights',
      kind: 'automation',
      definitionId,
      revision: 1,
      dependencyId: 'b3-target',
    },
    runId: randomUUID(),
    event: { source: 'mail', accountId, eventId: messageId },
    effect: {
      caseId: company.id,
      actionId: 'recognize',
      targetId: 'b3-local',
      occurrenceId: 'first',
    },
  };
  const base = { source: 'mail', accountId, mandateId } as const;
  const event = await captureOfficeBEvent(
    crm.database,
    {
      ...base,
      allowed: true,
      stopped: false,
      startAt: at,
      startSequence: 0,
      maxAgeMs: 120000,
      maxCatchUp: 1,
      maxChainDepth: 0,
    },
    {
      ...base,
      origin: 'synthetic',
      sequence: 1,
      occurredAt: at,
      messageId,
      direction: 'incoming',
      chainDepth: 0,
    },
    at,
  );
  if (event.status !== 'accepted') throw Error('Fixture capture failed');

  await query
    .insertInto('officeProfileBindings')
    .values({
      id: profileId,
      ownerId: actor.id,
      scope: mandateId,
      revision: 1,
      config: JSON.stringify({
        name: 'Synthetisches Testprofil',
        icon: '',
        color: '',
        id: profileId,
        scope: mandateId,
        revision: 1,
        labels: [],
        companies: [company.id],
        contacts: [contact.id],
        accounts: [accountId],
        domains: [],
        excluded: [],
        draft: false,
      }),
    })
    .execute();
  await query
    .insertInto('officeMessageTargets')
    .values({
      id: digest(actor.id, accountId, messageId),
      ownerId: actor.id,
      accountId,
      profileId,
      messageId,
      operationId: 'fixture-assignment',
      due: '',
      zone: '',
      selection: JSON.stringify({
        companyId: company.id,
        contactId: contact.id,
      }),
      revision: 1,
      at: version,
    })
    .execute();

  const taskTitle = 'Synthetische Bestätigung prüfen';
  const draftText = 'Danke für die Bestätigung. Wir prüfen die Bestellung.';
  const dueAt = new Date(at + 86400000).toISOString();
  const plan: z.infer<typeof officeResponsePlan> = {
    scope: 'synthetic',
    message: {
      id: messageId,
      version,
      accountId,
      threadId,
      caseId: company.id,
      companyId: company.id,
      contactId: contact.id,
      address: recipient,
      subject,
      text,
    },
    policy: {
      definitionId,
      definitionRevision: 1,
      ruleRevision: 'b3-rule',
      agentId: randomUUID(),
      agentRevision: 'b3-agent-1',
      rules: [
        {
          id: 'confirm',
          label: 'Bestätigt',
          phrases: [text],
          taskTitle,
          draftText,
        },
      ],
      dueAt,
      zone: 'Europe/Berlin',
      questionTtlMs: 60_000,
    },
  };
  const entries = {
    event: { via: 'event', event: run.event },
    click: { via: 'click', actorId: actor.id, selectionId: definitionId },
  } satisfies Record<string, OfficeEntry>;
  let approved = true;
  const port: OfficeResponsePort = {
    now: Date.now,
    current: async () => ({
      run,
      approved,
      approvedUntil: at + 120000,
      stopped: false,
      targetVersion: 'b3-target',
      budget: { kind: 'free' },
      resolved: true,
      startAt: at,
      manuallyCompleted: false,
      approvedRequestId: officeResponseApprovalId(run, plan),
      allowedEntries: Object.values(entries),
      stops: {
        global: false,
        mandate: false,
        account: false,
        definition: false,
      },
      assignment: {
        profileRevision: 1,
        assignmentRevision: 1,
        transferRevision: 0,
        operationId: 'fixture-assignment',
      },
    }),
    readResponse: async () => plan,
  };
  const from = (entry: OfficeEntry) =>
    isolatedOfficeResponse(crm.database, actor, run, port, entry);
  expect(await from(entries.event).start()).toMatchObject({
    status: 'completed',
  });
  const fromEvent = isolatedNativeOfficeResponse(
    crm.database,
    actor,
    from(entries.event),
    { plans, mail, crm },
  );
  await expect(fromEvent.review('task')).rejects.toMatchObject({ status: 403 });
  const bridge = isolatedNativeOfficeResponse(
    crm.database,
    actor,
    from(entries.click),
    { plans, mail, crm },
  );
  const nativePlans = () =>
    query
      .selectFrom('crmPlans')
      .select('id')
      .where('proposerUserId', '=', actor.id)
      .execute();
  const drafts = () =>
    query
      .selectFrom('mailMessages')
      .select('id')
      .where('accountId', '=', accountId)
      .where('draft', '=', true)
      .execute();

  const task = await bridge.review('task');
  const initialDraft = await bridge.review('draft');
  expect(task).toMatchObject({
    target: 'task',
    proposal: { title: taskTitle, dueAt, ownerId: actor.id },
  });
  expect(initialDraft).toMatchObject({
    target: 'draft',
    from: sender,
    draft: { recipient, threadId },
  });
  expect(await nativePlans()).toHaveLength(0);
  expect(await drafts()).toHaveLength(0);
  await expect(
    bridge.confirm({
      target: 'task',
      token: initialDraft.token,
      confirmed: true,
    }),
  ).rejects.toMatchObject({ status: 409 });

  approved = false;
  await expect(
    bridge.confirm({
      target: 'draft',
      token: initialDraft.token,
      confirmed: true,
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(save).not.toHaveBeenCalled();
  approved = true;

  const taskCommand = { target: 'task', token: task.token, confirmed: true };
  const prepareProposal = plans.prepareOfficeTaskProposal.bind(plans);
  const simulateFailure = vi
    .spyOn(plans, 'prepareOfficeTaskProposal')
    .mockImplementationOnce(async (...args) => {
      const prepared = await prepareProposal(...args);
      return {
        ...prepared,
        persist: async (q) => {
          await prepared.persist(q);
          throw Error('Synthetic failure before the test receipt');
        },
      };
    });
  await expect(bridge.confirm(taskCommand)).rejects.toThrow(
    'Synthetic failure before the test receipt',
  );
  expect(await nativePlans()).toHaveLength(0);
  simulateFailure.mockRestore();
  const [proposal, replay] = await Promise.all([
    bridge.confirm(taskCommand),
    bridge.confirm(taskCommand),
  ]);
  expect(proposal).toEqual(replay);
  if (proposal.status !== 'proposed') throw Error('Native proposal missing');
  expect(await nativePlans()).toHaveLength(1);
  expect(await plans.get(actor, proposal.id)).toMatchObject({
    status: 'pending',
    proposerUserId: actor.id,
    steps: [
      {
        op: 'record.create',
        status: 'pending',
        params: {
          entity: 'tasks',
          values: {
            name: taskTitle,
            companyId: company.id,
            ownerId: actor.id,
            dueAt,
          },
        },
      },
    ],
  });
  expect(
    await query
      .selectFrom('crmTasks')
      .select('id')
      .where('companyId', '=', company.id)
      .execute(),
  ).toHaveLength(0);

  await crm.save(
    actor,
    'contacts',
    { email: 'changed@example.test' },
    contact.id,
  );
  await expect(
    bridge.confirm({
      target: 'draft',
      token: initialDraft.token,
      confirmed: true,
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(save).not.toHaveBeenCalled();
  await crm.save(actor, 'contacts', { email: recipient }, contact.id);
  const renewed = await bridge.review('draft');
  const mailCommand = {
    target: 'draft',
    token: renewed.token,
    confirmed: true,
  };
  const attempts = await Promise.all([
    bridge.confirm(mailCommand),
    bridge.confirm(mailCommand),
  ]);
  expect(attempts).toEqual([
    { target: 'draft', status: 'uncertain' },
    { target: 'draft', status: 'uncertain' },
  ]);
  const ledgerRevisionCount = () =>
    query
      .selectFrom('officeEditorLedger')
      .select('revision')
      .where('kind', '=', 'office-b-native-response')
      .execute();
  const revisions = await ledgerRevisionCount();
  const reopened = isolatedNativeOfficeResponse(
    crm.database,
    actor,
    from(entries.click),
    { plans, mail, crm },
  );
  expect(await reopened.inspect('task')).toEqual(proposal);
  expect(await reopened.inspect('draft')).toEqual({
    target: 'draft',
    status: 'uncertain',
  });
  draftReadable = true;
  const recovered = await reopened.inspect('draft');
  expect(await ledgerRevisionCount()).toEqual(revisions);
  if (recovered.status !== 'saved') throw Error('Native draft receipt missing');
  expect(save).toHaveBeenCalledTimes(1);
  expect(await drafts()).toHaveLength(1);
  expect(await mail.getMessage(context, accountId, recovered.id)).toMatchObject(
    {
      draft: true,
      subject: 'Re: ' + subject,
      text: draftText,
      conversationId: threadId,
      draftSource: { replyToMessageId: messageId },
      to: [{ address: recipient }],
    },
  );
  expect(sends).not.toHaveBeenCalled();
  expect(bulk).not.toHaveBeenCalled();
  expect(await mail.listSubmissions(context)).toHaveLength(0);
});
