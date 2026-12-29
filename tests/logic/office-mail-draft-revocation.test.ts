import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import {
  mailServiceToken,
  type NormalizedMailMessage,
} from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  DEMO_FOLDERS,
  DEMO_MAIL_NAME,
  DEMO_MAIL_ROW,
  DEMO_MAIL_SECRET,
  DEMO_MAIL_TYPE,
} from '../../server/providers/crm/demo-mail.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { crmPlansToken } from '../../server/providers/crm/plans/engine.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');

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

test('rejects a draft when the pinned identity loses write access at native handoff', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const email = 'mail-rep@example.test';
  const created = await admin.fetch('/users', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': `${Date.now()}.${crypto.randomUUID()}`,
      Origin: 'http://localhost',
    },
    body: JSON.stringify({
      name: 'Synthetic Mail Rep',
      email,
      password: 'synthetic-mail-rep-123',
      roleScopes: { app: ['crm-sales-representative'] },
    }),
  });
  expect(created.status).toBe(201);
  const { id } = await query
    .selectFrom('user')
    .select('id')
    .where('email', '=', email)
    .executeTakeFirstOrThrow();
  const crm = app.container.resolve(crmToken);
  const plans = app.container.resolve(crmPlansToken);
  const actor = crmActor(crm.authz, { id });
  const context = { actorId: actor.id };
  const mail = app.container.resolve(mailServiceToken);
  const buyer = await crm.save(actor, 'leads', {
    name: 'Synthetic buyer',
    email: 'buyer@example.test',
    source: 'website',
  });
  const originalAddress = 'original@example.test';
  const subject = 'Synthetic incoming message';
  const now = new Date();
  const incoming: NormalizedMailMessage = {
    providerMessageId: 'incoming',
    providerFolderIds: [DEMO_FOLDERS.inbox],
    from: { address: 'buyer@example.test' },
    to: [{ address: originalAddress }],
    cc: [],
    bcc: [],
    replyTo: [],
    references: [],
    subject,
    text: 'Incoming synthetic mail',
    receivedAt: now.toISOString(),
    read: true,
    starred: false,
    draft: false,
    attachments: [],
  };
  await query
    .insertInto('crmSettings')
    .values({
      id: DEMO_MAIL_ROW,
      updatedAt: now,
      value: JSON.stringify({ [originalAddress]: [incoming] }),
    })
    .execute();

  const connect = (address: string) =>
    mail.connectAccount(context, {
      provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
      address,
      username: address,
      password: DEMO_MAIL_SECRET,
      initialSyncReceivedAfter: new Date(now.getTime() - 60_000).toISOString(),
    });
  const original = await connect(originalAddress);
  const replacement = await connect('replacement@example.test');
  const [identity] = await mail.listIdentities(context, original.id);
  const [replacementIdentity] = await mail.listIdentities(
    context,
    replacement.id,
  );
  expect(identity.canSend).toBe(true);
  expect(replacementIdentity.canSend).toBe(true);

  await vi.waitFor(
    async () => {
      const inbox = await mail.listMessages(context, {
        accountIds: [original.id],
      });
      expect(inbox.items).toMatchObject([{ accountId: original.id, subject }]);
    },
    { timeout: 10_000 },
  );

  const plan = await plans.create(
    actor,
    {
      title: 'Synthetic draft',
      steps: [
        {
          op: 'mail.draft',
          params: {
            accountId: original.id,
            identityId: identity.id,
            entity: 'leads',
            recordId: buyer.id,
            to: [buyer.email],
            subject: 'Must not be saved',
            text: 'Test only',
          },
        },
      ],
    },
    { agentId: null, agentName: null, runId: null, conversationId: null },
  );

  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const nativeSaveDraft = mail.saveDraft.bind(mail);
  let refusal: unknown;
  const handoff = vi
    .spyOn(mail, 'saveDraft')
    .mockImplementation(async (call, input) => {
      // At the last call boundary, after the CRM's own preview and rechecks,
      // emulate the provider withdrawing the identity's write capability.
      await query
        .updateTable('mailIdentities')
        .set({ canSend: false })
        .where('accountId', '=', original.id)
        .where('id', '=', identity.id)
        .execute();
      try {
        return await nativeSaveDraft(call, input);
      } catch (error) {
        refusal = error;
        throw error;
      }
    });

  try {
    const result = await plans.execute(actor, plan.id, {
      revision: plan.revision,
    });
    expect(result.steps[0]).toMatchObject({ status: 'failed' });
    expect(refusal).toMatchObject({
      reason: 'MAIL_IDENTITY_NOT_FOUND',
      field: 'identityId',
    });
    expect(handoff).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(context),
      expect.objectContaining({
        accountId: original.id,
        identityId: identity.id,
      }),
    );
    expect(send).not.toHaveBeenCalled();

    expect(await mail.listIdentities(context, original.id)).toMatchObject([
      { canSend: false },
    ]);
    expect(await mail.listIdentities(context, replacement.id)).toMatchObject([
      { canSend: true },
    ]);
    expect(
      (await mail.listMessages(context, { accountIds: [original.id] })).items,
    ).toMatchObject([{ accountId: original.id, subject, draft: false }]);
    const drafts = await query
      .selectFrom('mailMessages')
      .select('id')
      .where('accountId', 'in', [original.id, replacement.id])
      .where('draft', '=', true)
      .execute();
    expect(drafts).toEqual([]);
  } finally {
    send.mockRestore();
    handoff.mockRestore();
  }
}, 30_000);
