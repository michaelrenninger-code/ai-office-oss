import { randomUUID } from 'node:crypto';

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
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server/tokens';
import { createAppTest } from '@nocobase/app-testing/server';
import { Hono } from 'hono';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';

import { registerOfficePreferenceWriteRoutes } from '../../server/routes/office-preference-write.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerMailReviewRoutes } from '../../server/routes/office-mail-review.js';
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

test('Personal sender review · scoped, read only and reversible', async ({
  app,
  testApp,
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
  const mail = app.container.resolve(mailServiceToken);
  const account = (id: string, userId = first.user.id): MailAccountView =>
    ({
      id,
      userId,
      address: id + '@example.test',
      scopes: [],
      status: 'active',
      provider: { type: 'imap-smtp', name: 'fixture' },
    }) as MailAccountView;
  const outsider = await signIn(testApp, await operator('other-reviewer'));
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
      id: accountId + '/sent',
      accountId,
      providerFolderId: 'sent',
      type: 'sent',
      name: 'Sent',
      kind: 'folder',
    },
    {
      id: 'local-inbox',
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
      id: 'local-junk',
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
    read: false,
    receivedAt: '2026-12-01T10:00:00Z',
    starred: false,
    draft: false,
    hasAttachments: false,
    todo: false,
    replyTo: [],
    references: [],
    attachments: [],
    ...more,
  });

  const move = vi.spyOn(mail, 'moveMessage');
  const read = vi.spyOn(mail, 'getMessage');
  const list = vi
    .spyOn(mail, 'listMessages')
    .mockImplementation(async (_, input) =>
      input.cursor
        ? {
            items: [
              message(personal, 'second', {
                folderIds: ['personal/junk'],
                subject: 'Claim your prize',
              }),
              message(personal, 'response', {
                sentAt: '2026-10-28T04:00:00Z',
                from: { address: personal.address },
                folderIds: ['sent'],
                to: [{ address: 'replied@example.test' }],
              }),
            ],
          }
        : {
            items: [
              message(secondary, 'foreign'),
              message(personal, 'one', {
                folderIds: ['personal/junk'],
                subject: 'Claim your prize',
              }),
              message(personal, 'draft', { draft: true }),
              message(personal, 'wrong', {
                to: [{ address: 'someone@example.test' }],
              }),
              message(personal, 'replied', {
                from: { address: 'replied@example.test' },
                subject: 'Newsletter',
                folderIds: ['personal/junk'],
              }),
            ],
            nextCursor: 'two',
          },
    );
  const router = new Hono<CrmEnv>().onError(crmErrorHandler);
  registerMailReviewRoutes(app, router);
  registerOfficePreferenceWriteRoutes(app, router);
  const call = (
    session?: TestSession,
    accountId = 'personal',
    owner = first.user.id,
  ) =>
    router.request(origin + '/officeMail/review', {
      method: 'POST',
      headers: {
        Origin: origin,
        'content-type': 'application/json',
        ...(session ? { cookie: session.cookie } : {}),
      },
      body: JSON.stringify({ expectedUserId: owner, accountId }),
    });
  expect((await call()).status).toBe(401);
  expect((await call(outsider, 'personal', outsider.user.id)).status).toBe(403);
  expect((await call(first, 'personal', outsider.user.id)).status).toBe(403);
  expect(list).not.toHaveBeenCalled();
  const res = await call(first);
  expect(res.status).toBe(200);
  expect(res.headers.get('Cache-Control')).toContain('no-store');
  const { data } = (await res.json()) as {
    data: import('../../server/providers/crm/mail-review.js').ReviewResult;
  };
  expect(data).toMatchObject({
    incoming: 3,
    sent: 1,
    skipped: 2,
    months: [
      { period: '2026-12', incoming: 3, sent: 0 },
      { period: '2026-11', incoming: 0, sent: 0 },
      { period: '2026-10', incoming: 0, sent: 1 },
    ],
    rows: [
      { rule: 'address', candidates: 2 },
      { rule: 'none', sentCount: 1 },
    ],
  });
  expect(JSON.stringify(data)).not.toContain('Claim your prize');
  expect(move).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  const save = async (expected: unknown, value: unknown) =>
    router.request(origin + '/officePreferences/write', {
      method: 'POST',
      headers: {
        Origin: origin,
        cookie: first.cookie,
        'content-type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify({
        expectedUserId: first.user.id,
        key: data.key,
        expected,
        value,
      }),
    });
  const selection = { [data.rows[0]!.id]: 'propose' };
  expect((await save(null, { 'sender@example.test': 'keep' })).status).toBe(
    403,
  );
  expect((await save(null, selection)).status).toBe(200);
  const reopened = await call(first);
  expect(await reopened.json()).toMatchObject({ data: { selection } });
  expect((await save(null, {})).status).toBe(409);
  const bulk = Object.fromEntries(
    Array.from({ length: 5000 }, (_, i) => [
      i.toString(16).padStart(32, '0'),
      i % 2 ? 'spam' : 'keep',
    ]),
  );
  expect((await save(selection, bulk)).status).toBe(200);
  expect((await (await call(first)).json()).data.selection).toEqual(bulk);
  expect((await save(selection, {})).status).toBe(409);
  expect((await save(bulk, { ...bulk, ['f'.repeat(32)]: 'spam' })).status).toBe(
    403,
  );
  expect((await (await call(first)).json()).data.selection).toEqual(bulk);
  const preferences = app.container.resolve(userPreferencesServiceToken);
  const write = preferences.set.bind(preferences);
  const failSecond = vi
    .spyOn(preferences, 'set')
    .mockImplementation(async (id, key, value, transaction) => {
      if (key === data.key + '.part.1')
        throw Error('Synthetic interrupted submission');
      await write(id, key, value, transaction);
    });
  try {
    await expect(
      save(bulk, { ...bulk, ['0'.repeat(32)]: 'spam' }),
    ).rejects.toThrow('Synthetic interrupted submission');
    expect(failSecond).toHaveBeenCalledTimes(2);
  } finally {
    failSecond.mockRestore();
  }
  expect((await (await call(first)).json()).data.selection).toEqual(bulk);
  expect(
    await preferences.get(outsider.user.id, data.key + '.part.0'),
  ).toBeUndefined();
  expect((await save(bulk, selection)).status).toBe(200);
  expect(
    await preferences.get(first.user.id, data.key + '.part.0'),
  ).toBeUndefined();
  expect((await (await call(first)).json()).data.selection).toEqual(selection);
  expect((await save(selection, {})).status).toBe(200);
  const offers = [1, 2].map((n) =>
    message(personal, 'offer' + n, { subject: 'Newsletter Rabatt ' + n }),
  );
  const archived = message(personal, 'archived', {
    from: { address: personal.address },
    to: [],
    cc: [],
    bcc: [{ address: 'sender@example.test' }],
    folderIds: ['unknown'],
  });
  list.mockResolvedValueOnce({ items: [...offers, archived] });
  expect(await (await call(first)).json()).toMatchObject({
    data: {
      sent: 0,
      skipped: 1,
      rows: [
        {
          rule: 'message',
          category: 'unclear',
          reasons: expect.arrayContaining(['addressConflict']),
        },
      ],
    },
  });
  list
    .mockResolvedValueOnce({ items: offers, nextCursor: 'later' })
    .mockResolvedValueOnce({
      items: [{ ...archived, id: offers[0].id, folderIds: ['sent'] }],
    });
  expect((await call(first)).status).toBe(409);
  expect(read).not.toHaveBeenCalled();
  list.mockResolvedValue({ items: [], nextCursor: 'repeat' });
  expect((await call(first)).status).toBe(500);
});
