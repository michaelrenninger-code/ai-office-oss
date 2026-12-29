import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import type { TestApp } from '@nocobase/app-testing/server';
import { crmActor } from '../../../server/providers/crm/authorization.js';
import { digest } from '../../../server/providers/crm/c-profile.js';
import { crmToken } from '../../../server/providers/crm/index.js';
import type { OfficeRun } from '../../../server/providers/crm/office-b-contract.js';
import { captureOfficeBEvent } from '../../../server/providers/crm/office-b-events.js';
import { isolatedNativeOfficeResponse } from '../../../server/providers/crm/office-b-native-response.js';
import {
  isolatedOfficeResponse,
  officeResponseApprovalId,
  type officeResponsePlan,
  type OfficeResponsePort,
} from '../../../server/providers/crm/office-b-response.js';
import type { OfficeEntry } from '../../../server/providers/crm/office-b-runtime.js';
import { crmPlansToken } from '../../../server/providers/crm/plans/engine.js';

const origin = 'http://localhost';

// Seeds the temporary database opened by startEditorTestApp. The fixture
// installs no provider: Mail's real local draft service works with these rows.
export async function setupOfficeB3NativeBrowser(app: TestApp) {
  const id = randomUUID();
  const address = 'operator-' + id + '@example.test';
  const credentials = { email: address, password: randomUUID() };
  const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
  const created = await admin.fetch('/users', {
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
  if (created.status !== 201) throw Error('Could not create fixture operator');
  const session = await signIn(app, credentials);
  const container = app.application.container;
  const crm = container.resolve(crmToken);
  const actor = crmActor(crm.authz, session.user);
  const permissionSet = 'b3-browser-' + id;
  await crm.authz.permissionSets.create({
    key: permissionSet,
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  await crm.authz.permissionSets.assign({
    permissionSet,
    subject: { type: 'user', id: actor.id },
  });

  const company = await crm.save(actor, 'companies', {
    name: 'Synthetische Firma',
  });
  const recipient = 'kunde-' + id + '@example.test';
  const contact = await crm.save(actor, 'contacts', {
    name: 'Synthetischer Kunde',
    email: recipient,
    companyId: company.id,
  });
  const accountId = randomUUID();
  const messageId = randomUUID();
  const threadId = randomUUID();
  const profileId = randomUUID();
  const runId = randomUUID();
  const definitionId = randomUUID();
  const mandateId = 'synthetic-b3-' + id;
  const at = Date.now();
  const version = new Date(at).toISOString();
  const subject = 'Bestellung 101';
  const text = 'Wir bestätigen die Bestellung.';
  const source = { source: 'mail', accountId, mandateId } as const;

  await crm.database.transaction(async ({ query: q }) => {
    await q
      .insertInto('mailAccounts')
      .values({
        id: accountId,
        userId: actor.id,
        address,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'test-no-credential',
        scopes: '[]',
        status: 'active',
        createdAt: version,
        updatedAt: version,
      })
      .execute();
    await q
      .insertInto('mailIdentities')
      .values({
        id: randomUUID(),
        accountId,
        address,
        canSend: true,
        primaryForAccountId: accountId,
      })
      .execute();
    await q
      .insertInto('mailMessages')
      .values({
        id: messageId,
        accountId,
        providerMessageId: messageId,
        providerConversationId: threadId,
        internetMessageId: '<' + id + '@example.test>',
        subject,
        text,
        sender: JSON.stringify({ address: recipient }),
        recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
        replyTo: '[]',
        references: '[]',
        attachments: '[]',
        sortAt: version,
        receivedAt: version,
        createdAt: version,
        updatedAt: version,
      })
      .execute();
    await q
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
    await q
      .insertInto('officeMessageTargets')
      .values({
        id: digest(actor.id, accountId, messageId),
        ownerId: actor.id,
        accountId,
        profileId,
        messageId,
        operationId: id,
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
  });

  const captured = await captureOfficeBEvent(
    crm.database,
    {
      ...source,
      allowed: true,
      stopped: false,
      startAt: at,
      startSequence: 0,
      maxAgeMs: 120000,
      maxCatchUp: 1,
      maxChainDepth: 0,
    },
    {
      ...source,
      origin: 'synthetic',
      sequence: 1,
      occurredAt: at,
      messageId,
      direction: 'incoming',
      chainDepth: 0,
    },
    at,
  );
  if (captured.status !== 'accepted')
    throw Error('Could not register fixture event');
  const run: OfficeRun = {
    binding: {
      version: 1,
      actorId: actor.id,
      profileId,
      mandateId,
      rightsId: id,
      kind: 'automation',
      definitionId,
      revision: 1,
      dependencyId: id,
    },
    runId,
    event: { source: 'mail', accountId, eventId: messageId },
    effect: {
      caseId: company.id,
      actionId: 'recognize',
      targetId: id,
      occurrenceId: 'first',
    },
  };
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
      agentId: id,
      agentRevision: 'b3-agent-1',
      rules: [
        {
          id: 'confirm',
          label: 'Bestätigt',
          phrases: [text],
          taskTitle: 'Synthetische Bestätigung prüfen',
          draftText: 'Danke für die Bestätigung. Wir prüfen die Bestellung.',
        },
      ],
      dueAt: new Date(at + 86400000).toISOString(),
      zone: 'Europe/Berlin',
      questionTtlMs: 60000,
    },
  };
  const event: OfficeEntry = { via: 'event', event: run.event };
  const click: OfficeEntry = {
    via: 'click',
    actorId: actor.id,
    selectionId: definitionId,
  };
  const port: OfficeResponsePort = {
    now: Date.now,
    current: async () => ({
      run,
      approved: true,
      approvedUntil: at + 300000,
      stopped: false,
      targetVersion: id,
      budget: { kind: 'free' },
      resolved: true,
      startAt: at,
      manuallyCompleted: false,
      approvedRequestId: officeResponseApprovalId(run, plan),
      allowedEntries: [event, click],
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
        operationId: id,
      },
    }),
    readResponse: async () => plan,
  };
  const initial = await isolatedOfficeResponse(
    crm.database,
    actor,
    run,
    port,
    event,
  ).start();
  if (initial.status !== 'completed')
    throw Error('Fixture classification did not complete');

  const response = isolatedOfficeResponse(
    crm.database,
    actor,
    run,
    port,
    click,
  );
  const native = isolatedNativeOfficeResponse(crm.database, actor, response, {
    crm,
    plans: container.resolve(crmPlansToken),
    mail: container.resolve(mailServiceToken),
  });
  return {
    profileId,
    runId,
    inspect: response.inspect,
    answer: response.answer,
    native,
  };
}
