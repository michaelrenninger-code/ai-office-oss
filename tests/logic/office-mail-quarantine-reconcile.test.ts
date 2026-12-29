import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import {
  mailServiceToken,
  type MailProviderView,
} from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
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

test('R20 · reconciles a committed IMAP move after answer loss in a fresh session only from matching native evidence', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'reconcile-reader@example.test',
    password: randomUUID(),
  };
  expect(
    (
      await admin.fetch('/users', {
        method: 'POST',
        headers: {
          Origin: origin,
          'content-type': 'application/json',
          'idempotency-key': Date.now() + '.' + randomUUID(),
        },
        body: JSON.stringify({
          ...credentials,
          name: 'Synthetic reader',
          roleScopes: { app: ['crm-sales-representative'] },
        }),
      })
    ).status,
  ).toBe(201);
  const first = await signIn(testApp, credentials);

  const mail = app.container.resolve(mailServiceToken);
  vi.spyOn(mail, 'listProviders').mockResolvedValue([
    {
      type: 'imap-smtp',
      name: 'r20-virtual',
      capabilities: { moveMessage: true },
    } as MailProviderView,
  ]);

  const baseline = '2027-01-01T10:00:00.000Z';
  const observed = '2027-01-01T10:01:00.000Z';
  const inbox = 'INBOX';
  const quarantine = 'Synthetic/Quarantine';
  const address = 'own@example.test';
  const seedAccount = async (address: string, userId = first.user.id) => {
    const id = randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId,
        address,
        providerType: 'imap-smtp',
        providerName: 'r20-virtual',
        credentialReference: 'fixture-no-credential',
        scopes: '[]',
        status: 'active',
        createdAt: baseline,
        updatedAt: baseline,
      })
      .execute();
    await query
      .insertInto('mailFolders')
      .values([
        {
          id: randomUUID(),
          accountId: id,
          providerFolderId: inbox,
          type: 'inbox',
          name: 'Inbox',
          kind: 'folder',
        },
        {
          id: randomUUID(),
          accountId: id,
          providerFolderId: quarantine,
          type: 'custom',
          name: 'AI Office Quarantine',
          kind: 'folder',
        },
      ])
      .execute();
    return id;
  };
  const accountId = await seedAccount(address);
  const otherAccount = await seedAccount('different@example.test');
  const messageId = randomUUID();
  const nativeSource = randomUUID();
  const nativeDestination = randomUUID();
  await query
    .insertInto('mailMessages')
    .values({
      id: messageId,
      accountId,
      providerMessageId: 'native-r20',
      internetMessageId: '<r20@example.test>',
      subject: 'Synthetic original',
      text: 'Original version',
      sender: JSON.stringify({ address: 'sender@example.test' }),
      recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
      replyTo: '[]',
      attachments: '[]',
      references: '[]',
      sortAt: baseline,
      createdAt: baseline,
      updatedAt: baseline,
    })
    .execute();
  await query
    .insertInto('mailMessageFolders')
    .values({ accountId, messageId, providerFolderId: inbox })
    .execute();
  await query
    .insertInto('mailMessageImapLocations')
    .values({
      id: nativeSource,
      accountId,
      messageId,
      providerFolderId: inbox,
      uidValidity: '1',
      uid: 15,
      status: 'valid',
      createdAt: baseline,
      updatedAt: baseline,
    })
    .execute();

  // Simulate the native adapter's locally committed mapping separately from
  // its lost reply. The actual Mail service reads the synthetic SQLite rows.
  const move = vi
    .spyOn(mail, 'moveMessage')
    .mockImplementation(async (_, input) => {
      expect(input).toMatchObject({
        accountId,
        messageId,
        sourceProviderFolderId: inbox,
        providerFolderId: quarantine,
      });
      throw new Error('Synthetic loss of the provider response');
    });
  const call = (session: TestSession, request: object, box = accountId) =>
    session.fetch('/officeMail/quarantine', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: box, messageId, ...request }),
    });
  const result = async (response: Response) => {
    const body = await response.json();
    expect({ status: response.status, body }).toMatchObject({ status: 200 });
    return body.data;
  };
  expect(await result(await call(first, { action: 'reconcile' }))).toEqual({
    status: 'notRecorded',
  });
  expect(move).not.toHaveBeenCalled();
  const preview = await result(await call(first, { action: 'preview' }));
  expect(preview.action).toBe('quarantine');
  expect(
    (await call(first, { action: 'quarantine', ticket: preview.ticket }))
      .status,
  ).toBe(500);
  const second = await signIn(testApp, credentials);
  expect(first.cookie).not.toBe(second.cookie);
  expect(await result(await call(second, { action: 'preview' }))).toEqual({
    status: 'pending',
  });
  expect(await result(await call(second, { action: 'reconcile' }))).toEqual({
    status: 'pending',
  });

  // A folder projection by itself is insufficient.
  await query
    .updateTable('mailMessageFolders')
    .set({ providerFolderId: quarantine })
    .where('messageId', '=', messageId)
    .execute();
  await query
    .updateTable('mailMessages')
    .set({ updatedAt: observed })
    .where('id', '=', messageId)
    .execute();
  expect(await result(await call(second, { action: 'reconcile' }))).toEqual({
    status: 'pending',
  });

  await query
    .updateTable('mailMessageImapLocations')
    .set({
      status: 'invalid',
      invalidationReason: 'moved',
      updatedAt: observed,
    })
    .where('id', '=', nativeSource)
    .execute();
  await query
    .insertInto('mailMessageImapLocations')
    .values({
      id: nativeDestination,
      accountId,
      messageId,
      providerFolderId: quarantine,
      uidValidity: '2',
      uid: 22,
      status: 'valid',
      createdAt: observed,
      updatedAt: observed,
    })
    .execute();

  expect(
    (await call(second, { action: 'reconcile' }, otherAccount)).status,
  ).toBe(404);
  expect((await call(admin, { action: 'reconcile' })).status).toBe(404);
  const duplicate = randomUUID();
  await query
    .insertInto('mailMessageImapLocations')
    .values({
      id: duplicate,
      accountId,
      messageId,
      providerFolderId: inbox,
      uidValidity: '1',
      uid: 19,
      status: 'valid',
      createdAt: observed,
      updatedAt: observed,
    })
    .execute();
  expect(await result(await call(second, { action: 'reconcile' }))).toEqual({
    status: 'pending',
  });
  await query
    .deleteFrom('mailMessageImapLocations')
    .where('id', '=', duplicate)
    .execute();
  await query
    .updateTable('mailMessages')
    .set({ text: 'Another version' })
    .where('id', '=', messageId)
    .execute();
  expect(await result(await call(second, { action: 'reconcile' }))).toEqual({
    status: 'pending',
  });
  await query
    .updateTable('mailMessages')
    .set({ text: 'Original version' })
    .where('id', '=', messageId)
    .execute();
  expect(await result(await call(second, { action: 'reconcile' }))).toEqual({
    status: 'quarantined',
  });
  expect(await result(await call(second, { action: 'reconcile' }))).toEqual({
    status: 'quarantined',
  });
  const restore = await result(await call(second, { action: 'preview' }));
  expect(restore).toMatchObject({
    action: 'restore',
    fromFolder: 'AI Office Quarantine',
    toFolder: 'Inbox',
  });

  // The return has the same lost-response boundary in the opposite direction.
  move.mockImplementationOnce(async (_, input) => {
    expect(input).toMatchObject({
      accountId,
      messageId,
      sourceProviderFolderId: quarantine,
      providerFolderId: inbox,
    });
    throw new Error('Synthetic loss of the return response');
  });
  expect(
    (await call(second, { action: 'restore', ticket: restore.ticket })).status,
  ).toBe(500);
  expect(await result(await call(first, { action: 'reconcile' }))).toEqual({
    status: 'pending',
  });
  const returnedAt = '2027-01-01T10:02:00.000Z';
  await query
    .updateTable('mailMessageFolders')
    .set({ providerFolderId: inbox })
    .where('messageId', '=', messageId)
    .execute();
  await query
    .updateTable('mailMessages')
    .set({ updatedAt: returnedAt })
    .where('id', '=', messageId)
    .execute();
  await query
    .updateTable('mailMessageImapLocations')
    .set({
      status: 'invalid',
      invalidationReason: 'moved',
      updatedAt: returnedAt,
    })
    .where('id', '=', nativeDestination)
    .execute();
  await query
    .insertInto('mailMessageImapLocations')
    .values({
      id: randomUUID(),
      accountId,
      messageId,
      providerFolderId: inbox,
      uidValidity: '1',
      uid: 28,
      status: 'valid',
      createdAt: returnedAt,
      updatedAt: returnedAt,
    })
    .execute();
  expect(await result(await call(first, { action: 'reconcile' }))).toEqual({
    status: 'restored',
  });
  const authz = app.container.resolve(authorizationToken);
  const assignment = await query
    .selectFrom('authorizationPermissionSetAssignments')
    .select('id')
    .where('subjectId', '=', first.user.id)
    .where('permissionSetKey', '=', 'crm-sales-representative')
    .executeTakeFirstOrThrow();
  await authz.permissionSets.revoke(String(assignment.id));
  expect((await call(second, { action: 'reconcile' })).status).toBe(403);
  expect(move).toHaveBeenCalledTimes(2);
});
