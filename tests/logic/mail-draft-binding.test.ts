import { randomUUID } from 'node:crypto';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import {
  mailServiceToken,
  type MailComposeInput,
  type MailMessage,
} from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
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
      secret: 'isolated-draft-test-secret-at-least-32-characters',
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

async function responseData<T>(response: Response, status: number): Promise<T> {
  const body = (await response.json()) as { data: T };
  expect({ status: response.status, body }).toMatchObject({ status });
  return body.data;
}
function post(session: TestSession, path: string, value: unknown) {
  return session.fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': Date.now() + '.' + randomUUID(),
      Origin: origin,
    },
    body: JSON.stringify(value),
  });
}

test('native Mail drafts keep the source, sender and uploads across switches and a lost acknowledgement', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const owner = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'draft-outsider@example.invalid',
    password: randomUUID(),
  };
  await responseData(
    await post(owner, '/users', {
      name: 'Isolated outsider',
      ...credentials,
      roleScopes: { app: ['crm-sales-representative'] },
    }),
    201,
  );
  const outsider = await signIn(testApp, credentials);
  const mail = app.container.resolve(mailServiceToken);
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(Error('Unexpected send'));
  const bulk = vi
    .spyOn(mail, 'sendBulk')
    .mockRejectedValue(Error('Unexpected send'));
  const at = new Date().toISOString();
  async function mailbox(address: string, userId = owner.user.id) {
    const id = randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId,
        address,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'test-no-credential',
        scopes: '[]',
        status: 'active',
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    const identity = randomUUID();
    await query
      .insertInto('mailIdentities')
      .values({
        id: identity,
        accountId: id,
        address,
        canSend: true,
        primaryForAccountId: id,
      })
      .execute();
    const message = randomUUID();
    await query
      .insertInto('mailMessages')
      .values({
        id: message,
        accountId: id,
        providerMessageId: message,
        internetMessageId: '<' + message + '@example.invalid>',
        providerConversationId: 'thread-' + address,
        sender: JSON.stringify({ address: 'buyer@example.invalid' }),
        recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        references: '[]',
        subject: 'Original ' + address,
        sortAt: at,
        receivedAt: at,
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    return { id, address, identity, message };
  }
  async function upload(session: TestSession, name: string) {
    const body = new FormData();
    body.set(
      'file',
      new File(['synthetic ' + name], name, { type: 'text/plain' }),
    );
    return responseData<{ id: string }>(
      await session.fetch('/mail/attachments', {
        method: 'POST',
        headers: { Origin: origin },
        body,
      }),
      201,
    );
  }

  const personal = await mailbox('personal@example.invalid');
  const shared = await mailbox('shared@example.invalid');
  const foreign = await mailbox('foreign@example.invalid', outsider.user.id);
  const alias = randomUUID();
  await query
    .insertInto('mailIdentities')
    .values({
      id: alias,
      accountId: personal.id,
      canSend: true,
      address: 'alias@example.invalid',
    })
    .execute();
  const personalFile = await upload(owner, 'reply.txt');
  const sharedFile = await upload(owner, 'forward.txt');
  const foreignFile = await upload(outsider, 'foreign.txt');

  const compose = (accountId: string, identityId: string) => {
    const draftKey = randomUUID();
    return {
      accountId,
      identityId,
      draftKey,
      draftRevision: 1,
      idempotencyKey: draftKey,
      to: [{ address: 'receiver@example.invalid' }],
      text: 'Synthetic draft',
      subject: 'Draft only',
    } satisfies MailComposeInput;
  };
  const path = '/mail/messages/saveDraft';
  const reply = {
    ...compose(personal.id, personal.identity),
    inReplyToMessageId: personal.message,
    attachmentIds: [personalFile.id],
  };
  const forward = {
    ...compose(shared.id, shared.identity),
    forwardOfMessageId: shared.message,
    attachmentIds: [sharedFile.id],
  };
  // Discard the first body as a client with a lost response would. Autosave
  // can recover by draftKey and must not allocate a second draft.
  expect((await post(owner, path, reply)).status).toBe(200);
  const next = {
    ...reply,
    identityId: alias,
    draftRevision: 2,
    text: 'Alias revision',
  };
  const [storedReply, storedForward] = await Promise.all([
    post(owner, path, next).then((res) => responseData<MailMessage>(res, 200)),
    post(owner, path, forward).then((res) =>
      responseData<MailMessage>(res, 200),
    ),
  ]);
  const stale = await post(owner, path, reply);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { reason: 'MAIL_DRAFT_REVISION_OUTDATED' },
  });

  const invalid = [
    {
      session: owner,
      input: { ...next, draftRevision: 3, identityId: shared.identity },
      reason: 'MAIL_IDENTITY_NOT_FOUND',
    },
    {
      session: owner,
      input: { ...next, draftRevision: 3, attachmentIds: [foreignFile.id] },
      reason: 'MAIL_ATTACHMENT_NOT_FOUND',
    },
    {
      session: owner,
      input: {
        ...forward,
        draftRevision: 2,
        forwardOfMessageId: personal.message,
      },
      reason: 'MAIL_RELATED_MESSAGE_NOT_FOUND',
    },
    {
      session: owner,
      input: {
        ...forward,
        draftRevision: 2,
        forwardOfMessageId: foreign.message,
      },
      reason: 'MAIL_RELATED_MESSAGE_NOT_FOUND',
    },
    {
      session: outsider,
      input: { ...next, draftRevision: 3 },
      reason: 'MAIL_ACCOUNT_NOT_FOUND',
    },
  ];
  for (const { session, input, reason } of invalid) {
    const response = await post(session, path, input);
    expect(response.ok).toBe(false);
    expect(await response.json()).toMatchObject({ error: { reason } });
  }
  const personalDraft = await mail.getMessage(
    { actorId: owner.user.id },
    personal.id,
    storedReply.id,
  );
  const sharedDraft = await mail.getMessage(
    { actorId: owner.user.id },
    shared.id,
    storedForward.id,
  );
  expect(personalDraft).toMatchObject({
    accountId: personal.id,
    draft: true,
    draftRevision: 2,
    from: { address: 'alias@example.invalid' },
    text: 'Alias revision',
    to: [{ address: 'receiver@example.invalid' }],
    draftSource: { replyToMessageId: personal.message },
    attachments: [
      { fileName: 'reply.txt', outboundAttachmentId: personalFile.id },
    ],
  });
  expect(sharedDraft).toMatchObject({
    accountId: shared.id,
    draft: true,
    draftRevision: 1,
    from: { address: shared.address },
    draftSource: { forwardOfMessageId: shared.message },
    attachments: [
      { fileName: 'forward.txt', outboundAttachmentId: sharedFile.id },
    ],
  });
  const persisted = await query
    .selectFrom('mailMessages')
    .select(['id'])
    .where('draft', '=', true)
    .execute();
  expect(persisted).toHaveLength(2);
  expect(send).not.toHaveBeenCalled();
  expect(bulk).not.toHaveBeenCalled();
}, 60_000);
