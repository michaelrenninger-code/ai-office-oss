import { randomUUID } from 'node:crypto';
import type {
  ArchiveAttachment,
  ArchiveDownload,
} from '../../client/c-attachments.js';
import type {
  ArchiveEntry,
  MailRow,
  Profile,
} from '../../client/c-contract.js';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmToken } from '../../server/providers/crm/index.js';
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
      secret: 'isolated-attachment-test-fixture-secret',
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

const desk = '/workspace/profileDesk';
const operation = () => Date.now() + '.' + randomUUID();
const headers = (key = operation()) => ({
  Origin: origin,
  'Content-Type': 'application/json',
  'Idempotency-Key': key,
});
const post = (session: TestSession, body: unknown, key?: string, path = desk) =>
  session.fetch(path, {
    method: 'POST',
    headers: headers(key),
    body: JSON.stringify(body),
  });
const result = async <T>(response: Response) => {
  const body = await response.json();
  expect(response.status).toBe(200);
  return body.data as T;
};

test('P09/X01/X07 isolated attachment selection, rollback, replay and revocation', async ({
  app,
  testApp,
  request,
  connection: { query: q },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const scope = 'c'.repeat(64);
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'fixture-files',
      label: 'Fixture files',
      ownerId: admin.user.id,
      programIndustries: '[]',
    })
    .execute();

  async function user(name: string, role?: string) {
    const credentials = {
      email: name + '@example.test',
      password: randomUUID(),
    };
    const roles = role
      ? ['crm-sales-manager', 'office-acq-' + role + '-' + scope]
      : [];
    expect(
      (
        await post(
          admin,
          {
            ...credentials,
            name,
            roleScopes: { app: roles },
          },
          undefined,
          '/users',
        )
      ).status,
    ).toBe(201);
    return { credentials, session: await signIn(testApp, credentials) };
  }

  const owner = await user('fixture-owner', 'import');
  const secondTab = await signIn(testApp, owner.credentials);
  const colleague = await user('fixture-colleague', 'import');
  const reader = await user('fixture-reader', 'read');
  const outsider = await user('fixture-outsider');
  const call = async <T>(body: unknown, key?: string) =>
    result<T>(await post(owner.session, body, key));

  const mail = app.container.resolve(mailServiceToken);
  const bytes = Buffer.from([0, 1, 200, 237, 255]);
  const name = 'synthetic.bin';
  function stream(data: Uint8Array) {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(data);
        controller.close();
      },
    });
  }
  const upload = await mail.uploadAttachment(
    { actorId: owner.session.user.id },
    {
      fileName: name,
      contentType: 'application/octet-stream',
      size: bytes.length,
      stream: stream(bytes),
    },
  );
  const account = randomUUID();
  const address = 'archive@example.test';
  const id = randomUUID();
  const at = new Date().toISOString();
  await q
    .insertInto('mailAccounts')
    .values({
      id: account,
      userId: owner.session.user.id,
      address,
      providerType: 'imap-smtp',
      providerName: 'fixture-nonnetwork',
      credentialReference: 'fixture-no-credential',
      scopes: '[]',
      status: 'active',
      createdAt: at,
      updatedAt: at,
    })
    .execute();
  await q
    .insertInto('mailFolders')
    .values({
      id: randomUUID(),
      accountId: account,
      providerFolderId: 'INBOX',
      type: 'inbox',
      name: 'Inbox',
      kind: 'folder',
    })
    .execute();
  await q
    .insertInto('mailMessages')
    .values({
      id,
      accountId: account,
      providerMessageId: 'fixture-one',
      subject: 'Synthetic correspondence',
      text: 'Synthetic content',
      sender: JSON.stringify({ address: 'sender@example.test' }),
      recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
      attachments: JSON.stringify([
        {
          providerAttachmentId: 'file-one',
          outboundAttachmentId: upload.id,
          fileName: name,
          contentType: 'application/octet-stream',
          size: bytes.length,
          inline: false,
        },
        {
          providerAttachmentId: 'skip-inline',
          outboundAttachmentId: upload.id,
          fileName: 'inline.png',
          contentType: 'image/png',
          size: bytes.length,
          inline: true,
        },
      ]),
      replyTo: '[]',
      references: '[]',
      sortAt: at,
      receivedAt: at,
      createdAt: at,
      updatedAt: at,
    })
    .execute();
  await q
    .insertInto('mailMessageFolders')
    .values({ accountId: account, messageId: id, providerFolderId: 'INBOX' })
    .execute();

  const profile = (name: string, accounts: string[] = []) =>
    call<Profile>({
      action: 'save',
      profile: {
        id: '',
        name,
        scope,
        revision: 0,
        icon: 'industry',
        color: 'sand',
        labels: [],
        companies: [],
        contacts: [],
        accounts,
        domains: [],
        excluded: [],
        draft: false,
      },
    });
  const src = await profile('Source', [account]);
  const copy = await profile('Copy');
  const shared = await profile('Shared');
  const {
    rows: [row],
  } = await call<{ rows: MailRow[] }>({ action: 'list' });
  const originalAssignment = await call<{ id: string }>({
    action: 'confirm',
    ...(await call<object>({
      action: 'preview',
      selection: {
        id: row.id,
        revision: row.revision,
        profileId: src.id,
        profileRevision: src.revision,
      },
    })),
  });
  let [message] = await call<MailRow[]>({
    action: 'history',
    profileId: src.id,
  });
  const prepare = async (target: Profile, mode: 'copy' | 'share') => {
    const selection = {
      mode,
      account,
      sourceId: src.id,
      sourceRevision: src.revision,
      profileId: target.id,
      profileRevision: target.revision,
      messageId: message.id,
      revision: message.revision,
    };
    const preview = await call<{
      token: string;
      attachments: ArchiveAttachment[];
    }>({ action: 'inspect', request: selection });
    expect(preview.attachments).toEqual([
      { id: expect.any(String), name, size: bytes.length },
    ]);
    const request = {
      ...selection,
      attachmentIds: [preview.attachments[0].id],
    };
    expect(
      (
        await post(owner.session, {
          action: 'transfer',
          token: preview.token,
          request,
        })
      ).status,
    ).toBe(409);
    const { token } = await call<{ token: string }>({
      action: 'inspect',
      request,
    });
    return { action: 'transfer', token, request };
  };

  // The same live file ID survives both profile changes. An old open
  // archive tab cannot remove a link which has since changed twice.
  const next = await profile('Next', [account]);
  const retained = await call<{ id: string }>(await prepare(shared, 'share'));
  const summary = async () =>
    (
      await call<ArchiveEntry[]>({
        action: 'archive',
        profileId: shared.id,
        summary: true,
      })
    )[0];
  const initial = await summary();
  expect(initial.version).toBeTruthy();
  expect(initial.body).toBe('');
  expect(initial.attachments).toBeUndefined();
  const open = (entry: ArchiveEntry) => ({
    action: 'archive',
    profileId: shared.id,
    entry: { id: entry.id, version: entry.version },
  });
  const [opened] = await call<ArchiveEntry[]>(open(initial));
  expect(opened.sourceId).toBe(src.id);
  const originalFile = {
    action: 'attachment',
    profileId: shared.id,
    id: retained.id,
    attachmentId: opened.attachments![0].id,
  };
  const move = async (from: Profile, to: Profile) => {
    const [item] = await call<MailRow[]>({
      action: 'history',
      profileId: from.id,
      moves: true,
      shareMoves: true,
      linkedMoves: true,
    });
    expect(item.move?.shares).toEqual([
      {
        profileId: shared.id,
        revision: shared.revision,
        files: 1,
        messageIds: [item.id],
      },
    ]);
    const decision = await call<object>({
      action: 'preview',
      selection: {
        id: item.id,
        revision: item.revision,
        profileId: to.id,
        profileRevision: to.revision,
        moveFrom: item.move?.from,
        retainShares: true,
      },
    });
    return call<{ id: string }>({ action: 'confirm', ...decision });
  };
  await move(src, next);
  expect((await post(secondTab, open(initial))).status).toBe(409);
  expect((await call<ArchiveEntry[]>(open(await summary())))[0].sourceId).toBe(
    next.id,
  );
  expect(await call<ArchiveDownload>(originalFile)).toEqual({
    name,
    base64: bytes.toString('base64'),
  });
  const assignment = await move(next, src);
  expect(assignment.id).not.toBe(originalAssignment.id);
  const remove = {
    action: 'remove',
    profileId: shared.id,
    id: retained.id,
    version: initial.version,
  };
  expect((await post(secondTab, remove)).status).toBe(409);
  expect(await call<ArchiveDownload>(originalFile)).toEqual({
    name,
    base64: bytes.toString('base64'),
  });
  await call({ ...remove, version: (await summary()).version });
  expect((await post(secondTab, originalFile)).status).toBe(403);
  [message] = await call<MailRow[]>({ action: 'history', profileId: src.id });
  const copyRequest = await prepare(copy, 'copy');
  const transferKey = operation();
  const crm = app.container.resolve(crmToken);
  const nativeMutate = crm.mutate.bind(crm);
  const interrupted: typeof crm.mutate = (actor, write, submission) =>
    nativeMutate(
      actor,
      async (actor, tx) => {
        await write(actor, tx);
        throw new Error(
          'fixture simulated interruption before database commit',
        );
      },
      submission,
    );
  const failing = vi.spyOn(crm, 'mutate').mockImplementationOnce(interrupted);
  try {
    expect((await post(owner.session, copyRequest, transferKey)).status).toBe(
      500,
    );
  } finally {
    failing.mockRestore();
  }
  expect(
    await q.selectFrom('officeProfileAttachments').selectAll().execute(),
  ).toEqual([]);
  expect(
    await q.selectFrom('officeProfileHistory').selectAll().execute(),
  ).toEqual([]);

  const copied = await call<{ id: string }>(copyRequest, transferKey);
  expect(await call(copyRequest, transferKey)).toEqual(copied);
  expect(
    await q.selectFrom('officeProfileAttachments').select('id').execute(),
  ).toHaveLength(1);
  const share = await call<{ id: string }>(await prepare(shared, 'share'));
  const allFiles = await q
    .selectFrom('officeProfileAttachments')
    .selectAll()
    .execute();
  expect(allFiles).toHaveLength(2);
  expect(allFiles.find((f) => f.historyId === share.id)?.payload).toBeNull();
  const archived = (profileId: string) =>
    call<(ArchiveEntry & { attachments: ArchiveAttachment[] })[]>({
      action: 'archive',
      profileId,
    });
  const [copyEntry] = await archived(copy.id);
  const [shareEntry] = await archived(shared.id);
  const get = (profileId: string, entry: typeof copyEntry) => ({
    action: 'attachment',
    profileId,
    id: entry.id,
    attachmentId: entry.attachments[0].id,
  });
  const copyFile = get(copy.id, copyEntry);
  const shareFile = get(shared.id, shareEntry);
  expect(copyFile.attachmentId).not.toBe(shareFile.attachmentId);

  expect(
    (
      await request(desk, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(shareFile),
      })
    ).status,
  ).toBe(401);
  for (const { session } of [colleague, reader, outsider])
    expect((await post(session, shareFile)).status).toBe(403);
  expect(
    (
      await post(owner.session, {
        ...shareFile,
        attachmentId: copyFile.attachmentId,
      })
    ).status,
  ).toBe(403);
  expect(
    await result<ArchiveDownload>(await post(secondTab, shareFile)),
  ).toEqual({ name, base64: bytes.toString('base64') });

  await call({ action: 'undo', id: assignment.id });
  expect(await archived(shared.id)).toEqual([]);
  expect((await post(secondTab, shareFile)).status).toBe(403);
  expect(await call<ArchiveDownload>(copyFile)).toEqual({
    name,
    base64: bytes.toString('base64'),
  });
  expect(await call({ action: 'history', profileId: copy.id })).toEqual([]);

  await call({ action: 'remove', profileId: copy.id, id: copied.id });
  expect((await post(secondTab, copyFile)).status).toBe(403);
  expect(
    await q
      .selectFrom('officeProfileAttachments')
      .select('id')
      .where('historyId', '=', copied.id)
      .execute(),
  ).toEqual([]);

  // The account owner loses the mandate while a second session is open.
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('subjectId', '=', owner.session.user.id)
    .where('permissionSetKey', '=', 'office-acq-import-' + scope)
    .execute();
  expect(
    (await post(secondTab, { action: 'archive', profileId: shared.id })).status,
  ).toBe(403);
  expect((await post(secondTab, copyRequest, transferKey)).status).toBe(403);
});
