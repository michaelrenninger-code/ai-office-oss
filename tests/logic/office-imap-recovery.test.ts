import { expect, it, vi } from 'vitest';
import {
  archiveImapRun,
  beginImapSync,
} from '../../server/providers/crm/mail-imap-archive.js';
import type { MailMessageSummary } from '@nocobase/app-plugin-mail/server';
import {
  stageMailBatch,
  mailDryRunReport,
  reconcileMail,
  type ArchivePort,
  type MailManifest,
} from '../../server/providers/crm/mail-import-manifest.js';

const accountId = 'test',
  userId = 'owner',
  profileId = 'private';
const receivedAfter = '2026-01-01T00:00:00Z';
const folderIds = ['INBOX'];
const scope = { accountId, profileId };
const target = { ...scope, actorId: userId, receivedAfter, folderIds };
const provider = { type: 'imap-smtp', name: 'test' };
const runId = 'synthetic';
const raw = Buffer.from(
  [
    'From: a@example.test',
    'To: b@example.test',
    'Subject: Example',
    'Date: 11 Apr 2026 12:00:00 +0000',
    'Message-ID: <a@example.test>',
    '',
    'test',
  ].join('\r\n'),
);
const start: MailManifest = { ...scope, version: 1, entries: [] };
function fixture(selected = folderIds) {
  const requested = { ...target, folderIds: selected };
  let saved = JSON.stringify(start);
  const resume = () => JSON.parse(saved) as MailManifest;
  let allowed = true;
  const port: ArchivePort = {
    verify: async (current) => {
      expect(current).toEqual(scope);
      if (!allowed) throw Error('revoked');
    },
    checkpoint: async (state) => {
      saved = JSON.stringify(state);
    },
    preserve: vi.fn(async () => {}),
  };
  const message: MailMessageSummary = {
    id: 'a',
    accountId,
    providerMessageId: 'server-a',
    folderIds,
    to: [],
    cc: [],
    bcc: [],
    subject: 'test',
    receivedAt: receivedAfter,
    labelIds: [],
    read: false,
    starred: false,
    draft: false,
    hasAttachments: false,
    todo: false,
  };
  const list = vi.fn<Parameters<typeof archiveImapRun>[0]['listMessages']>(
    async () => ({ total: 1, items: [message] }),
  );
  const original = vi.fn(async () => ({
    fileName: 'a.eml',
    contentType: 'message/rfc822',
    size: raw.length,
    stream: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(raw);
        controller.close();
      },
    }),
  }));
  const folders = selected.map((providerFolderId) => ({
    id: 'local-' + providerFolderId,
    accountId,
    providerFolderId,
    type: providerFolderId === 'Sent' ? 'sent' : 'inbox',
    name: providerFolderId,
    kind: 'folder' as const,
  }));
  const getSyncRun = vi.fn<Parameters<typeof archiveImapRun>[0]['getSyncRun']>(
    async () => ({
      id: runId,
      accountId,
      mode: 'incremental',
      status: 'completed',
      phase: 'completed',
      policy: { receivedAfter, batchSize: 100, syncFolderIds: selected },
      processedMessages: 1,
      processedPages: 1,
      createdAt: receivedAfter,
      updatedAt: receivedAfter,
    }),
  );
  const listAccounts = vi.fn<
    Parameters<typeof archiveImapRun>[0]['listAccounts']
  >(async () => [
    {
      id: accountId,
      userId,
      provider,
      address: 'me@example.test',
      scopes: [],
      status: 'active',
      syncFolderIds: selected,
    },
  ]);
  const native: Parameters<typeof archiveImapRun>[0] = {
    listAccounts,
    listProviders: async () => [
      {
        ...provider,
        label: 'test',
        capabilities: { incrementalSync: true, downloadOriginal: true },
      },
    ],
    listFolderChoices: async () => ({
      folders,
      complete: true,
      failed: false,
      initialSyncCompleted: true,
    }),
    listFolders: async () => folders,
    getSyncRun,
    listMessages: list,
    getOriginalMessage: original,
  };
  const collect = (
    signal?: AbortSignal,
    verify: Parameters<typeof archiveImapRun>[2] = async () => {},
  ) => archiveImapRun(native, requested, verify, runId, resume(), port, signal);
  return {
    collect,
    resume,
    port,
    list,
    listAccounts,
    original,
    getSyncRun,
    native,
    message,
    requested,
    revoke: () => {
      allowed = false;
    },
  };
}
it('P07 interrupts a pending stream, resumes the same run and reuses an overlapping local and Drive copy', async () => {
  const { collect, resume, port, original } = fixture();
  const local = {
    source: 'local' as const,
    direction: 'inbound' as const,
    locator: 'one',
    raw,
  };
  await stageMailBatch(
    scope,
    start,
    [local, { ...local, source: 'drive' }],
    port,
  );
  const stop = new AbortController();
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({ cancel });
  original.mockImplementationOnce(async () => ({
    fileName: 'a.eml',
    contentType: 'message/rfc822',
    size: raw.length,
    stream,
  }));
  const pending = collect(stop.signal);
  await vi.waitFor(() => expect(stream.locked).toBe(true));
  stop.abort(Error('paused'));
  await expect(pending).rejects.toThrow('paused');
  expect(cancel).toHaveBeenCalledOnce();
  expect(resume().entries).toHaveLength(2);
  expect(await collect()).toMatchObject({
    state: 'balanced',
    found: 1,
    counts: { fetched: 1 },
    coverage: { matched: 1, unmatched: [] },
  });
  expect(await collect()).toMatchObject({
    state: 'balanced',
    counts: { reused: 1, fetched: 0 },
  });
  expect(port.preserve).toHaveBeenCalledOnce();
  expect(original).toHaveBeenCalledTimes(2);
  expect(mailDryRunReport(resume())).toMatchObject({
    found: 3,
    countsMatch: true,
    distinctPayloads: 1,
    unresolvedOrigins: 0,
  });
});
it('P07 rechecks archive access after inventory even when every original was reused', async () => {
  const { collect, list, original, revoke, resume } = fixture();
  await collect();
  const before = resume();
  const page = list.mock.results[0].value;
  list.mockImplementationOnce(async () => {
    revoke();
    return page;
  });
  await expect(collect()).rejects.toThrow('revoked');
  expect(original).toHaveBeenCalledOnce();
  expect(resume()).toEqual(before);
});
it('P07 distinguishes missing older evidence from a retention policy and retries a truncated original', async () => {
  const { collect, resume, port, original } = fixture();
  const older = Buffer.from(
    raw.toString().replace('11 Apr', '11 Feb').replace('<a@', '<b@'),
  );
  await stageMailBatch(
    scope,
    start,
    [
      {
        source: 'local',
        locator: 'february',
        direction: 'inbound',
        raw: older,
      },
    ],
    port,
  );
  original.mockImplementationOnce(async () => ({
    fileName: 'partial.eml',
    contentType: 'message/rfc822',
    size: raw.length,
    stream: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(raw.subarray(0, 30));
        controller.close();
      },
    }),
  }));
  expect(await collect()).toMatchObject({
    state: 'review',
    expected: 1,
    found: 1,
    gaps: [{ id: 'a', reason: 'original' }],
    counts: { fetched: 0 },
  });
  expect(resume().entries).toHaveLength(1);
  expect(await collect()).toMatchObject({
    state: 'review',
    gaps: [],
    counts: { fetched: 1 },
    coverage: {
      matched: 0,
      unmatched: [{ month: '2026-02', direction: 'inbound', count: 1 }],
    },
  });
  expect(resume().entries).toHaveLength(2);
  expect(port.preserve).toHaveBeenCalledTimes(2);
});
it('P07 detects a missing native-only origin after restart even when current totals match', async () => {
  const { collect, resume, list, original } = fixture();
  expect(await collect()).toMatchObject({
    state: 'balanced',
    coverage: { absentNativeOrigins: 0 },
  });
  const before = resume();
  list.mockResolvedValueOnce({ total: 0, items: [] });
  expect(await collect()).toMatchObject({
    state: 'review',
    expected: 0,
    found: 0,
    coverage: { absentNativeOrigins: 1, unmatched: [] },
    counts: { fetched: 0 },
  });
  expect(resume()).toEqual(before);
  expect(await collect()).toMatchObject({
    state: 'balanced',
    coverage: { absentNativeOrigins: 0 },
    counts: { reused: 1 },
  });
  expect(original).toHaveBeenCalledOnce();
});
it('P07 keeps other folders and pre-window originals outside the missing native count', async () => {
  const { collect, port, list, original } = fixture();
  const prior = {
    source: 'imap' as const,
    direction: 'inbound' as const,
    locator: JSON.stringify(['Other', 'b', 'old']),
    raw,
  };
  await stageMailBatch(
    scope,
    start,
    [
      prior,
      {
        ...prior,
        locator: JSON.stringify(['INBOX', 'c', 'earlier']),
        raw: Buffer.from(
          raw.toString().replace('2026', '2025').replace('<a@', '<c@'),
        ),
      },
    ],
    port,
  );
  list.mockResolvedValueOnce({ total: 0, items: [] });
  expect(await collect()).toMatchObject({
    state: 'balanced',
    coverage: { absentNativeOrigins: 0 },
  });
  expect(original).not.toHaveBeenCalled();
});

it('P07 pins native incremental cursor recovery to the approved start and rejects a different run window', async () => {
  const { collect, getSyncRun, list, native, requested } = fixture();
  const prior = (await getSyncRun({ actorId: userId }, runId))!;
  const startSync = vi.fn<Parameters<typeof beginImapSync>[0]['startSync']>(
    async (_, input) => ({
      ...prior,
      id: 'continued',
      policy: { ...prior.policy, receivedAfter: input.receivedAfter },
    }),
  );
  const verify = vi.fn(async () => {});
  const mail = { ...native, startSync };
  expect(await beginImapSync(mail, requested, verify, runId)).toBe('continued');
  expect(startSync).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ actorId: userId }),
    { accountId, mode: 'incremental', receivedAfter },
  );
  expect(verify).toHaveBeenLastCalledWith(requested, 'incremental', runId);
  getSyncRun.mockResolvedValue({
    ...prior,
    policy: { ...prior.policy, receivedAfter: '2025-11-01T00:00:00Z' },
  });
  await expect(beginImapSync(mail, requested, verify, runId)).rejects.toThrow(
    'imap-run',
  );
  await expect(collect()).rejects.toThrow('imap-run');
  expect(startSync).toHaveBeenCalledOnce();
  expect(list).not.toHaveBeenCalled();
});

it('P07 stops between asynchronous approval and native inventory reads', async () => {
  const { collect, getSyncRun, listAccounts, list, original, resume } =
    fixture();
  const stop = new AbortController();
  const cause = Error('paused before inventory');
  await expect(
    collect(stop.signal, async () => stop.abort(cause)),
  ).rejects.toBe(cause);
  expect(listAccounts).not.toHaveBeenCalled();
  expect(getSyncRun).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
  expect(original).not.toHaveBeenCalled();
  expect(resume()).toEqual(start);
});

it('P07 checks the exact run grant before looking up native metadata', async () => {
  const { collect, getSyncRun, listAccounts, requested } = fixture();
  const verify = vi.fn(async () => {
    throw Error('revoked for run');
  });
  await expect(collect(undefined, verify)).rejects.toThrow('revoked for run');
  expect(verify).toHaveBeenCalledExactlyOnceWith(requested, 'inventory', runId);
  expect(listAccounts).not.toHaveBeenCalled();
  expect(getSyncRun).not.toHaveBeenCalled();
});

it('P07 returns an acknowledged run after a concurrent abort so the caller can observe it later', async () => {
  const { getSyncRun, native, requested } = fixture();
  const previous = (await getSyncRun({ actorId: userId }, runId))!;
  const stop = new AbortController();
  const startSync = vi.fn<Parameters<typeof beginImapSync>[0]['startSync']>(
    async () => {
      stop.abort();
      return { ...previous, id: 'continued', status: 'pending' };
    },
  );
  expect(
    await beginImapSync(
      { ...native, startSync },
      requested,
      async () => {},
      runId,
      stop.signal,
    ),
  ).toBe('continued');
  expect(startSync).toHaveBeenCalledOnce();
});

it('P07 keeps a genuine Sent reply distinct from drafts and protects its recipient on replay', async () => {
  const { collect, resume, port, message, list, original } = fixture([
    'INBOX',
    'Sent',
  ]);
  const outgoing: MailMessageSummary = {
    ...message,
    id: 'sent',
    providerMessageId: 'server-sent',
    folderIds: ['Sent'],
    receivedAt: undefined,
    sentAt: receivedAfter,
  };
  list.mockResolvedValue({
    total: 3,
    items: [
      outgoing,
      { ...outgoing, id: 'draft', draft: true },
      {
        ...outgoing,
        id: 'scheduled',
        scheduledSend: { id: 'scheduled', accountId, status: 'scheduled' },
      },
    ],
  });
  const marketing = (id: string) =>
    Buffer.from(
      raw
        .toString()
        .replace('<a@example.test>', `<${id}@example.test>`)
        .replace('Subject: Example', `Subject: Newsletter Rabatt ${id}`),
    );
  const previous = await stageMailBatch(
    scope,
    start,
    ['one', 'two'].map((locator) => ({
      source: 'local' as const,
      direction: 'inbound' as const,
      locator,
      raw: marketing(locator),
    })),
    port,
  );
  expect(reconcileMail(previous).review[0]).toMatchObject({ rule: 'address' });
  const sent = Buffer.from(
    raw
      .toString()
      .replace('From: a@example.test', 'From: me@example.test')
      .replace('To: b@example.test', 'To: a@example.test'),
  );
  original.mockImplementation(async () => ({
    fileName: 'a.eml',
    contentType: 'message/rfc822',
    size: sent.length,
    stream: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(sent);
        controller.close();
      },
    }),
  }));
  expect(await collect()).toMatchObject({
    counts: { fetched: 1, drafts: 2 },
    gaps: [],
  });
  expect(await collect()).toMatchObject({
    counts: { fetched: 0, reused: 1, drafts: 2 },
  });
  expect(original).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ actorId: userId }),
    accountId,
    'sent',
  );
  expect(reconcileMail(resume()).review[0]).toMatchObject({
    address: 'a@example.test',
    sentCount: 1,
    candidates: [],
    rule: 'none',
  });
});
it('P07 refuses to count missing or damaged native originals as reused without a new fetch', async () => {
  const { collect, port, original } = fixture();
  await collect();
  for (const bytes of [undefined, Buffer.from('bad')]) {
    port.read = async () => bytes;
    expect(await collect()).toMatchObject({
      state: 'review',
      counts: { fetched: 0, reused: 0 },
      gaps: [{ id: 'a', reason: 'storage' }],
    });
  }
  port.read = async () => raw;
  expect(await collect()).toMatchObject({
    state: 'balanced',
    counts: { reused: 1 },
  });
  expect(original).toHaveBeenCalledOnce();
});
