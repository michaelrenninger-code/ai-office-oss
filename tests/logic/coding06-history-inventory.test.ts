// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { origin, setup } from '../playwright/c-access-backend.mts';
import {
  data,
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';

register();

type Backend = Awaited<ReturnType<typeof setup>>;
type Session = Backend['actor'];
type Source = {
  accountId: string;
  folderId: string;
  direction: 'inbound' | 'sent';
  binding: string;
  address: string;
  folder: string;
};
type Seed = {
  folder?: string;
  receivedAt?: string | null;
  sentAt?: string | null;
  size?: number | null;
  internetMessageId?: string;
  draft?: boolean;
};

const path = '/officeMail/historyInventory';
const start = '2026-01-01T00:00:00.000Z';
const last = '2026-12-31T23:59:59.999Z';
const previous = '2025-12-31T23:59:59.999Z';
const next = '2027-01-01T00:00:00.000Z';
const subject = 'Privater Betreff der synthetischen Testnachricht';
const body = 'Vertraulicher Inhalt der synthetischen Testnachricht';

async function isolated(run: (b: Backend) => Promise<void>) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline fixture'));
  let backend: Backend | undefined;
  try {
    backend = await setup();
    const mail = backend.app.application.container.resolve(mailServiceToken);
    const guards = (
      [
        'startSync',
        'listFolderChoices',
        'getMessage',
        'getAttachment',
        'getOriginalMessage',
        'moveMessage',
        'sendMessage',
        'deleteMessage',
      ] as const
    ).map((method) =>
      vi
        .spyOn(mail, method)
        .mockRejectedValue(new Error('Unexpected mail operation: ' + method)),
    );
    await run(backend);
    for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    try {
      await backend?.close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  }
}

async function folder(
  b: Backend,
  accountId: string,
  type: string,
  key: string,
  name = key,
) {
  await b.app.database
    .query()
    .insertInto('mailFolders')
    .values({
      id: randomUUID(),
      accountId,
      type,
      providerFolderId: key,
      name,
      kind: 'folder',
    })
    .execute();
}

async function seed(b: Backend, accountId: string, entries: Seed[]) {
  const fixtures = entries.map(({ folder = 'INBOX', ...entry }) => ({
    folder,
    row: {
      id: randomUUID(),
      accountId,
      providerMessageId: randomUUID(),
      subject,
      text: body,
      sender: JSON.stringify({ address: 'private-sender@example.test' }),
      recipients: JSON.stringify({ to: [], cc: [], bcc: [] }),
      replyTo: '[]',
      attachments: '[]',
      references: '[]',
      sortAt: start,
      draft: false,
      receivedAt: start,
      createdAt: start,
      updatedAt: start,
      ...entry,
    },
  }));
  await b.app.database.transaction(async ({ query }) => {
    for (let offset = 0; offset < fixtures.length; offset += 40) {
      const batch = fixtures.slice(offset, offset + 40);
      await query
        .insertInto('mailMessages')
        .values(batch.map(({ row }) => row))
        .execute();
      await query
        .insertInto('mailMessageFolders')
        .values(
          batch.map(({ folder, row }) => ({
            accountId,
            messageId: row.id,
            providerFolderId: folder,
          })),
        )
        .execute();
    }
  });
}

async function sources(session: Session) {
  const { sources } = await data<{ sources: Source[] }>(
    await mutate(session, path, {
      action: 'sources',
      expectedUserId: session.user.id,
    }),
  );
  return sources;
}

function request(session: Session, source: Source, year = 2026) {
  const { accountId, folderId, direction, binding } = source;
  return {
    action: 'inventory',
    expectedUserId: session.user.id,
    accountId,
    folderId,
    direction,
    binding,
    year,
    purpose: 'inventory',
    confirm: true,
  };
}

const aggregate = (
  count: number,
  bytes: number | null,
  overlaps = 0,
  unknownDate = 0,
) => ({
  count,
  bytes,
  overlaps,
  unknownDate,
  coverage: 'unverified',
});

function from(list: Source[], account: string, folder: string) {
  const source = list.find(
    ({ accountId, folderId }) => accountId === account && folderId === folder,
  );
  expect(source).toBeDefined();
  return source!;
}

it('V06.04 inventories selected incoming and sent metadata across UTC years and more than 500 rows', async () => {
  await isolated(async (b) => {
    const [a, second] = b.accounts;
    await folder(b, a, 'sent', 'Sent');
    await folder(b, a, 'archive', 'Archive');

    const duplicate = '<shared-copy@example.test>';
    await seed(b, a, [
      ...Array.from({ length: 501 }, (): Seed => ({
        size: 2,
        internetMessageId: duplicate,
      })),
      { receivedAt: last, size: 7 },
      { receivedAt: previous, size: 11 },
      { receivedAt: next, size: 13 },
      { receivedAt: null, sentAt: start, size: 99 },
      { draft: true, size: 199 },
      { folder: 'Archive', size: 299 },
      {
        folder: 'Sent',
        sentAt: start,
        receivedAt: previous,
        size: 23,
        internetMessageId: duplicate,
      },
      { folder: 'Sent', sentAt: null, receivedAt: start, size: 29 },
      { folder: 'Sent', sentAt: next, receivedAt: start, size: 31 },
    ]);
    await seed(b, second, [
      { size: 41, internetMessageId: duplicate },
      { size: null },
    ]);

    const options = await sources(b.actor);
    expect(options).toHaveLength(3);
    const incoming = from(options, a, 'INBOX');
    const sent = from(options, a, 'Sent');
    const other = from(options, second, 'INBOX');
    expect(incoming).toEqual({
      accountId: a,
      folderId: 'INBOX',
      folder: 'Inbox',
      address: 'browser-0@example.test',
      direction: 'inbound',
      binding: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(sent.direction).toBe('sent');
    expect(other.direction).toBe('inbound');
    expect(new Set(options.map(({ binding }) => binding)).size).toBe(3);
    const scan = async (choice: Source, year = 2026) =>
      data(await mutate(b.actor, path, request(b.actor, choice, year)));
    expect(await scan(incoming)).toEqual(aggregate(502, 1009, 500, 1));
    expect(await scan(incoming, 2025)).toEqual(aggregate(1, 11, 0, 1));
    expect(await scan(incoming, 2027)).toEqual(aggregate(1, 13, 0, 1));
    expect(await scan(sent)).toEqual(aggregate(1, 23, 0, 1));
    expect(await scan(sent, 2025)).toEqual(aggregate(0, 0, 0, 1));
    expect(await scan(sent, 2027)).toEqual(aggregate(1, 31, 0, 1));
    expect(await scan(other)).toEqual(aggregate(2, null));
    expect(JSON.stringify(options)).not.toContain(subject);
    expect(JSON.stringify(options)).not.toContain(body);
  });
});

it('V07.03 binds inventory to the selected source and current session and rechecks access', async () => {
  await isolated(async (b) => {
    const [a, second] = b.accounts;
    await folder(b, a, 'sent', 'Sent');
    const admin = await editorSession(b.app);
    const query = b.app.database.query();
    await query
      .updateTable('mailAccounts')
      .set({ userId: admin.user.id })
      .where('id', '=', second)
      .execute();
    await seed(b, a, [{ size: 5 }]);
    await seed(b, second, [{ size: 19 }]);

    const options = await sources(b.actor);
    expect(options.map(({ accountId }) => accountId)).toEqual([a, a]);
    const incoming = from(options, a, 'INBOX');
    const baseline = request(b.actor, incoming);
    expect(await data(await mutate(b.actor, path, baseline))).toEqual(
      aggregate(1, 5),
    );
    const adminSource = from(await sources(admin), second, 'INBOX');
    const adminRequest = request(admin, adminSource);
    expect(await data(await mutate(admin, path, adminRequest))).toEqual(
      aggregate(1, 19),
    );

    const newSession = await editorSession(b.app);
    expect(newSession.user.id).toBe(admin.user.id);
    expect((await mutate(newSession, path, adminRequest)).status).toBe(403);
    const freshSource = from(await sources(newSession), second, 'INBOX');
    expect(freshSource.binding).not.toBe(adminSource.binding);
    expect(
      await data(
        await mutate(newSession, path, request(newSession, freshSource)),
      ),
    ).toEqual(aggregate(1, 19));

    for (const changed of [
      { accountId: second },
      { folderId: 'Sent' },
      { direction: 'sent' },
      { expectedUserId: admin.user.id },
      { accountId: second, binding: adminSource.binding },
    ]) {
      expect(
        (await mutate(b.actor, path, { ...baseline, ...changed })).status,
      ).toBe(403);
    }
    for (const invalid of [
      { purpose: 'profile' },
      { confirm: false },
      { year: 2101 },
    ]) {
      expect(
        (await mutate(b.actor, path, { ...baseline, ...invalid })).status,
      ).toBe(400);
    }
    const anonymous = await b.app.fetch(
      new Request(origin + b.app.publicBasePath + '/api' + path, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(baseline),
      }),
    );
    expect(anonymous.status).toBe(401);

    await query
      .updateTable('mailFolders')
      .set({ name: 'Umbenannter Posteingang' })
      .where('accountId', '=', a)
      .where('providerFolderId', '=', 'INBOX')
      .execute();
    expect((await mutate(b.actor, path, baseline)).status).toBe(403);
    const renamed = from(await sources(b.actor), a, 'INBOX');
    expect(renamed.folder).toBe('Umbenannter Posteingang');
    const renewed = request(b.actor, renamed);
    expect(await data(await mutate(b.actor, path, renewed))).toEqual(
      aggregate(1, 5),
    );

    const authz = b.app.application.container.resolve(authorizationToken);
    const role = await authz.permissionSets.get('crm-sales-manager');
    expect(role).toBeDefined();
    if (!role) throw new Error('Missing fixture role');
    await authz.permissionSets.update(role.key, {
      ...role,
      grants: role.grants.filter(
        ({ resource }) =>
          resource.type !== 'page' || resource.id !== 'mail.workspace',
      ),
    });
    expect((await mutate(b.actor, path, renewed)).status).toBe(403);
    expect(
      (
        await mutate(b.actor, path, {
          action: 'sources',
          expectedUserId: b.actor.user.id,
        })
      ).status,
    ).toBe(403);
    await authz.permissionSets.update(role.key, role);
    const restored = request(b.actor, from(await sources(b.actor), a, 'INBOX'));
    expect(await data(await mutate(b.actor, path, restored))).toEqual(
      aggregate(1, 5),
    );

    await query
      .updateTable('mailAccounts')
      .set({ userId: admin.user.id })
      .where('id', '=', a)
      .execute();
    expect(await sources(b.actor)).toEqual([]);
    expect((await mutate(b.actor, path, restored)).status).toBe(403);
  });
});

it('reopens only the currently synchronized native folder after an empty first setup and isolates repeated provider keys by mailbox', async () => {
  await isolated(async (b) => {
    const [first, second] = b.accounts;
    const q = b.app.database.query();
    const setFolders = (ids: string[]) =>
      q
        .updateTable('mailAccounts')
        .set({ syncFolderIds: JSON.stringify(ids) })
        .where('id', '=', first)
        .execute();
    await folder(b, first, 'sent', 'Sent');
    await seed(b, first, [
      { size: 23 },
      { folder: 'Sent', sentAt: start, size: 29 },
    ]);
    await seed(b, second, [{ size: 41 }]);
    await setFolders([]);
    expect((await sources(b.actor)).map(({ accountId }) => accountId)).toEqual([
      second,
    ]);
    await setFolders(['INBOX']);
    const mail = b.app.application.container.resolve(mailServiceToken);
    const listNative = mail.listFolders.bind(mail);
    const ordinary = await sources(b.actor);
    const incoming = from(ordinary, first, 'INBOX');
    const foreign = from(ordinary, second, 'INBOX');
    let duplicate = false;
    const adapter = vi
      .spyOn(mail, 'listFolders')
      .mockImplementation(async (...args) => {
        const current = await listNative(...args);
        const inbox = current.find(
          ({ providerFolderId }) => providerFolderId === 'INBOX',
        );
        if (args[1] !== first || !inbox) return current;
        return [
          ...current,
          { ...inbox, id: 'foreign-inbox', accountId: second },
          {
            ...inbox,
            id: 'unsupported-sent',
            providerFolderId: 'Sent',
            type: 'sent',
          },
          ...(duplicate ? [{ ...inbox, id: 'uncertain-inbox' }] : []),
        ];
      });
    try {
      expect(await sources(b.actor)).toEqual(ordinary);
      expect(
        await data(await mutate(b.actor, path, request(b.actor, incoming))),
      ).toEqual(aggregate(1, 23));
      duplicate = true;
      expect(
        (await sources(b.actor)).map(({ accountId }) => accountId),
      ).toEqual([second]);
      expect(
        (await mutate(b.actor, path, request(b.actor, incoming))).status,
      ).toBe(403);
      expect(
        await data(await mutate(b.actor, path, request(b.actor, foreign))),
      ).toEqual(aggregate(1, 41));
    } finally {
      adapter.mockRestore();
    }
    await setFolders(['Sent']);
    expect(
      (await mutate(b.actor, path, request(b.actor, incoming))).status,
    ).toBe(403);
    const surviving = from(await sources(b.actor), first, 'Sent');
    expect(
      await data(await mutate(b.actor, path, request(b.actor, surviving))),
    ).toEqual(aggregate(1, 29));
  });
});

it('takes each folder and account from one native snapshot and rejects an old inventory after folder changes mid-scan', async () => {
  await isolated(async (b) => {
    const [account] = b.accounts;
    const service = b.app.application.container.resolve(mailServiceToken);
    const listAccounts = vi.spyOn(service, 'listAccounts');
    const list = service.listFolders.bind(service);
    const listFolders = vi.spyOn(service, 'listFolders');
    const source = from(await sources(b.actor), account, 'INBOX');
    expect(listAccounts).toHaveBeenCalledTimes(1);
    expect(
      listFolders.mock.calls.filter(([, id]) => id === account),
    ).toHaveLength(1);
    await seed(
      b,
      account,
      Array.from({ length: 501 }, () => ({ size: 2 })),
    );
    listFolders
      .mockImplementationOnce(list)
      .mockImplementationOnce(async (...args) => {
        const folders = await list(...args);
        return folders.map((entry) =>
          entry.providerFolderId === 'INBOX'
            ? { ...entry, synced: false }
            : entry,
        );
      });
    const answer = await mutate(b.actor, path, request(b.actor, source));
    expect(answer.status).toBe(403);
    expect(await answer.text()).not.toContain('unknownDate');
  });
}, 60000);
