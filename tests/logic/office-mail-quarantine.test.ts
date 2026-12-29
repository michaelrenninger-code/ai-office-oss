import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import {
  mailServiceToken,
  type MailAccountView,
  type MailMessage,
  type MailProviderView,
} from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { Hono } from 'hono';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import type { MailQuarantineRequest } from '../../server/providers/crm/mail-quarantine-contract.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerMailQuarantineRoutes } from '../../server/routes/office-mail-quarantine.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'quarantine-test-secret-at-least-32-characters',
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

test('R18 API · protects exact versions and browser grants, files one message and restores only its verified copy', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  async function operator(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: randomUUID(),
    };
    const response = await admin.fetch('/users', {
      method: 'POST',
      headers: {
        Origin: origin,
        'content-type': 'application/json',
        'idempotency-key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify({
        ...credentials,
        name,
        roleScopes: { app: ['crm-sales-representative'] },
      }),
    });
    expect(response.status).toBe(201);
    return credentials;
  }
  const credentials = await operator('quarantine-reader');
  const first = await signIn(testApp, credentials);
  const second = await signIn(testApp, credentials);
  const outsider = await signIn(testApp, await operator('quarantine-outsider'));
  expect(second.cookie).not.toBe(first.cookie);

  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, first.user);
  const lead = await crm.save(actor, 'leads', {
    name: 'Synthetic customer',
    ownerId: first.user.id,
    email: 'sender@example.test',
  });
  const leadRow = () =>
    query
      .selectFrom('crmLeads')
      .selectAll()
      .where('id', '=', lead.id)
      .executeTakeFirstOrThrow();
  const before = await leadRow();

  const mail = app.container.resolve(mailServiceToken);
  const account = (id: string, userId = first.user.id): MailAccountView =>
    ({
      id,
      userId,
      address: id + '@example.test',
      status: 'active',
      provider: { type: 'imap-smtp', name: 'fixture' },
    }) as MailAccountView;
  const personal = account('personal');
  const secondary = account('second');
  const foreign = account('colleague', outsider.user.id);
  vi.spyOn(mail, 'listAccounts').mockImplementation(async ({ actorId }) =>
    actorId === first.user.id ? [personal, secondary] : [foreign],
  );
  vi.spyOn(mail, 'listProviders').mockResolvedValue([
    {
      type: 'imap-smtp',
      name: 'fixture',
      capabilities: { moveMessage: true },
    } as MailProviderView,
  ]);
  vi.spyOn(mail, 'listFolders').mockImplementation(async (_, accountId) => [
    {
      id: accountId + '/inbox',
      accountId,
      providerFolderId: accountId + '/inbox',
      name: 'Inbox',
      type: 'inbox',
      kind: 'folder',
    },
    {
      id: accountId + '/quarantine',
      accountId,
      providerFolderId: accountId + '/quarantine',
      name: 'AI Office Quarantine',
      type: 'custom',
      kind: 'folder',
    },
    {
      id: accountId + '/junk',
      accountId,
      providerFolderId: accountId + '/junk',
      name: 'Junk',
      type: 'junk',
      kind: 'folder',
    },
  ]);
  vi.spyOn(mail, 'listIdentities').mockImplementation(async (_, accountId) => [
    {
      id: 'alias',
      accountId,
      address: accountId + '-alias@example.test',
      canSend: true,
      isPrimary: false,
    },
  ]);
  const message = (
    box: MailAccountView,
    id: string,
    more: Partial<MailMessage> = {},
  ): MailMessage => ({
    id,
    accountId: box.id,
    providerMessageId: 'native-' + id,
    contentStatus: 'complete',
    updatedAt: '2027-01-01T10:00:00Z',
    subject: 'Synthetic ' + id,
    text: 'Version one',
    conversationId: 'shared-thread',
    from: { address: 'sender@example.test' },
    to: [{ address: box.id + '-alias@example.test' }],
    cc: [],
    bcc: [],
    folderIds: [box.id + '/inbox'],
    labelIds: [],
    read: true,
    starred: false,
    draft: false,
    hasAttachments: false,
    todo: false,
    replyTo: [],
    references: [],
    attachments: [],
    ...more,
  });
  const messages = new Map(
    [
      message(personal, 'main'),
      message(secondary, 'main'),
      message(personal, 'other'),
      message(personal, 'changed'),
      message(personal, 'revoked'),
      message(personal, 'unknown'),
      message(personal, 'group', { cc: [{ address: 'group@example.test' }] }),
    ].map((item) => [item.accountId + ':' + item.id, item]),
  );
  vi.spyOn(mail, 'getMessage').mockImplementation(async (_, accountId, id) =>
    messages.get(accountId + ':' + id),
  );
  const started = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const move = vi
    .spyOn(mail, 'moveMessage')
    .mockImplementation(async (_, input) => {
      if (input.messageId === 'unknown')
        throw new Error('test provider did not confirm');
      if (input.providerFolderId === 'personal/quarantine') {
        started.resolve();
        await complete.promise;
      }
      const key = input.accountId + ':' + input.messageId;
      const source = messages.get(key)!;
      expect(source.folderIds).toEqual([input.sourceProviderFolderId]);
      const moved = {
        ...source,
        updatedAt: '2027-01-01T10:01:00Z',
        folderIds: [input.providerFolderId],
      };
      messages.set(key, moved);
      return moved;
    });
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const remove = vi
    .spyOn(mail, 'deleteMessage')
    .mockRejectedValue(new Error('Unexpected delete'));

  // Exercise the standalone contribution before the lead integrates it.
  const router = new Hono<CrmEnv>().onError(crmErrorHandler);
  registerMailQuarantineRoutes(app, router);
  const call = (
    session: TestSession | undefined,
    input: MailQuarantineRequest,
  ) =>
    router.request(origin + '/officeMail/quarantine', {
      method: 'POST',
      headers: {
        Origin: origin,
        'content-type': 'application/json',
        ...(session ? { cookie: session.cookie } : {}),
      },
      body: JSON.stringify(input),
    });
  const target = { accountId: personal.id, messageId: 'main' };
  const request = (session: TestSession, id: string, accountId = personal.id) =>
    call(session, { action: 'preview', accountId, messageId: id });
  async function data(response: Response, status = 200) {
    const body = await response.json();
    expect({ status: response.status, body }).toMatchObject({ status });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    return body.data;
  }

  expect((await call(undefined, { ...target, action: 'preview' })).status).toBe(
    401,
  );
  expect((await request(outsider, 'main')).status).toBe(404);
  expect(await data(await request(first, 'group'))).toEqual({
    status: 'protected',
  });
  const initial = await data(await request(first, 'main'));
  expect(initial).toMatchObject({
    status: 'ready',
    action: 'quarantine',
    mailbox: personal.address,
    fromFolder: 'Inbox',
    toFolder: 'AI Office Quarantine',
    recipient: 'personal-alias@example.test',
  });
  const quarantine = {
    ...target,
    action: 'quarantine',
    ticket: initial.ticket,
  } as const;
  expect((await call(second, quarantine)).status).toBe(409);
  expect(
    (await call(first, { ...quarantine, accountId: secondary.id })).status,
  ).toBe(409);
  expect(move).not.toHaveBeenCalled();

  const changing = await data(await request(first, 'changed'));
  messages.set(
    'personal:changed',
    message(personal, 'changed', { text: 'Version two' }),
  );
  expect(
    (
      await call(first, {
        ...quarantine,
        messageId: 'changed',
        ticket: changing.ticket,
      })
    ).status,
  ).toBe(409);

  const alternate = await data(await request(first, 'main', secondary.id));
  expect(
    await data(
      await call(first, {
        ...quarantine,
        action: 'except',
        accountId: secondary.id,
        ticket: alternate.ticket,
      }),
    ),
  ).toEqual({ status: 'excepted' });
  expect(await data(await request(second, 'main', secondary.id))).toEqual({
    status: 'excepted',
  });
  expect(
    await data(
      await call(second, {
        action: 'reconcile',
        accountId: secondary.id,
        messageId: 'main',
      }),
    ),
  ).toEqual({ status: 'excepted' });
  expect(
    await data(await call(second, { ...target, action: 'reconcile' })),
  ).toEqual({ status: 'notRecorded' });
  expect(move).not.toHaveBeenCalled();

  const submitted = Promise.resolve(call(first, quarantine));
  try {
    await Promise.race([
      started.promise,
      submitted.then(async (response) => {
        throw new Error(
          'Move was not reached: ' +
            response.status +
            ' ' +
            (await response.clone().text()),
        );
      }),
    ]);
    expect(await data(await call(first, quarantine))).toEqual({
      status: 'pending',
    });
    expect(move).toHaveBeenCalledTimes(1);
  } finally {
    complete.resolve();
  }
  expect(await data(await submitted)).toEqual({ status: 'quarantined' });
  expect(await data(await call(first, quarantine))).toEqual({
    status: 'quarantined',
  });
  expect(messages.get('personal:other')?.folderIds).toEqual(['personal/inbox']);
  expect(messages.get('second:main')?.folderIds).toEqual(['second/inbox']);

  const undo = await data(await request(second, 'main'));
  expect(undo).toMatchObject({
    action: 'restore',
    fromFolder: 'AI Office Quarantine',
    toFolder: 'Inbox',
  });
  expect(
    await data(
      await call(second, { ...target, action: 'restore', ticket: undo.ticket }),
    ),
  ).toEqual({ status: 'restored' });
  expect(messages.get('personal:main')?.folderIds).toEqual(['personal/inbox']);

  const uncertain = await data(await request(first, 'unknown'));
  expect(
    (
      await call(first, {
        ...quarantine,
        messageId: 'unknown',
        ticket: uncertain.ticket,
      })
    ).status,
  ).toBe(500);
  expect(await data(await request(second, 'unknown'))).toEqual({
    status: 'pending',
  });
  expect(
    await data(
      await call(first, {
        ...quarantine,
        messageId: 'unknown',
        ticket: uncertain.ticket,
      }),
    ),
  ).toEqual({ status: 'pending' });

  const revocable = await data(await request(first, 'revoked'));
  const authorization = app.container.resolve(authorizationToken);
  const assignment = await query
    .selectFrom('authorizationPermissionSetAssignments')
    .select('id')
    .where('subjectId', '=', first.user.id)
    .where('permissionSetKey', '=', 'crm-sales-representative')
    .executeTakeFirstOrThrow();
  await authorization.permissionSets.revoke(String(assignment.id));
  expect(
    (
      await call(first, {
        ...quarantine,
        messageId: 'revoked',
        ticket: revocable.ticket,
      })
    ).status,
  ).toBe(403);
  expect(await leadRow()).toEqual(before);
  expect(move.mock.calls.map(([, input]) => input.messageId)).toEqual([
    'main',
    'main',
    'unknown',
  ]);
  expect(send).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});
