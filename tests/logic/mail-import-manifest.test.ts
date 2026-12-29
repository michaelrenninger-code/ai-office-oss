import {
  beginImapSync,
  archiveImapRun,
} from '../../server/providers/crm/mail-imap-archive.js';
import type {
  MailMessageSummary,
  MailSyncRunView,
  MailStartSyncInput,
} from '@nocobase/app-plugin-mail/server';
import { expect, it, vi } from 'vitest';
import { inspectEml, checksum } from '../../server/providers/crm/mail-eml.js';
import {
  stageMailBatch,
  reconcileMail,
  type MailManifest,
  type ArchivePort,
} from '../../server/providers/crm/mail-import-manifest.js';

const scope = { profileId: 'synthetic', accountId: 'test' };
const start: MailManifest = { version: 1, ...scope, entries: [] };
function fixture() {
  const store = new Map<string, Uint8Array>();
  let snapshot = start;
  const port: ArchivePort = {
    verify: async (current) => {
      expect(current).toEqual(scope);
    },
    preserve: async (hash, bytes) => {
      expect(checksum(bytes)).toBe(hash);
      store.set(hash, bytes);
    },
    checkpoint: async (manifest) => {
      snapshot = structuredClone(manifest);
    },
  };
  return { store, port, saved: () => snapshot };
}
function eml(
  id: string,
  subject: string,
  body: string,
  mime = 'text/plain; charset=utf-8',
) {
  return Buffer.from(
    [
      'From: Sender <info@example.test>',
      'To: <me@example.test>',
      'Date: Sat, 11 Apr 2026 10:04:12 +0200',
      'Message-ID: <' + id + '@example.test>',
      'Subject: ' + subject,
      'MIME-Version: 1.0',
      'Content-Type: ' + mime,
      '',
      body,
    ].join('\r\n'),
  );
}
const bill = eml('invoice', 'Rechnung R-1', '50 EUR für März');
const local = {
  source: 'local',
  locator: 'one',
  direction: 'inbound',
  raw: bill,
} as const;
it('P06 reads UTF-8, nested mail, inline CID and suspicious PDF as evidence without network access', async () => {
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline'));
  try {
    const mime = eml(
      'outer',
      'WG: =?UTF-8?B?TcOkcno=?=',
      [
        '--mix',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<img src="https://example.test/x"><b>Gruß</b>',
        '--mix',
        'Content-Type: image/png',
        'Content-Disposition: inline; filename="pic.png"',
        'Content-ID: <pic>',
        'Content-Transfer-Encoding: base64',
        '',
        'AQID',
        '--mix',
        'Content-Type: message/rfc822',
        'Content-Disposition: attachment; filename="invoice.eml"',
        '',
        bill.toString(),
        '--mix',
        'Content-Type: application/pdf',
        'Content-Disposition: attachment; filename="locked.pdf"',
        '',
        '%PDF-1.6',
        'trailer << /Encrypt 3 0 R >>',
        '%%EOF',
        '--mix--',
        '',
      ].join('\r\n'),
      'multipart/mixed; boundary="mix"',
    );
    const { metadata, untrustedHtml } = await inspectEml(mime);
    expect(untrustedHtml).toContain('Gruß');
    expect(metadata).toMatchObject({
      subject: 'WG: März',
      date: '2026-04-11T08:04:12.000Z',
      parts: [
        { disposition: 'inline', hash: checksum(Buffer.from([1, 2, 3])) },
        { enclosed: { subject: 'Rechnung R-1' } },
        { review: 'encrypted' },
      ],
    });
    expect(metadata.originalDate).toContain('+0200');
    expect((await inspectEml(bill)).text).toContain('für März');
    const { port } = fixture();
    expect(
      reconcileMail(
        await stageMailBatch(scope, start, [{ ...local, raw: mime }], port),
      ).queue,
    ).toHaveLength(1);
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});
it('P06 preserves both origins, balances conflicting IDs, failed parsing, delivery directions and replay', async () => {
  const { port, store, saved } = fixture();
  const inputs = [
    local,
    { ...local, source: 'drive' as const },
    { ...local, source: 'imap' as const },
    { ...local, locator: 'broken', raw: Buffer.from('bad') },
    {
      ...local,
      locator: 'sent',
      direction: 'sent' as const,
      raw: eml('reply', 'Re: R-1', 'Teilzahlung 20 EUR bestritten'),
    },
  ];
  await stageMailBatch(scope, start, inputs, port);
  const next = await stageMailBatch(scope, saved(), inputs, port);
  expect(next.entries).toHaveLength(5);
  expect(store.size).toBe(3);
  expect(Buffer.from(store.get(checksum(bill))!)).toEqual(bill);
  const { totals, queue } = reconcileMail(next);
  expect(queue).toHaveLength(1);
  expect(
    totals.map((t) => [
      t.source,
      t.direction,
      t.year,
      t.unique,
      t.duplicates,
      t.errors,
    ]),
  ).toEqual([
    ['local', 'inbound', '2026', 1, 0, 0],
    ['drive', 'inbound', '2026', 0, 1, 0],
    ['imap', 'inbound', '2026', 0, 1, 0],
    ['local', 'inbound', 'unknown', 0, 0, 1],
    ['local', 'sent', '2026', 1, 0, 0],
  ]);
  const conflict = await stageMailBatch(
    scope,
    next,
    [{ ...local, raw: eml('invoice', 'Rechnung R-1', '90 EUR') }],
    port,
  );
  expect(reconcileMail(conflict).queue).toHaveLength(5);
  expect(
    reconcileMail(conflict).totals.every(
      (t) => t.found === t.unique + t.duplicates + t.errors + t.conflicts,
    ),
  ).toBe(true);
});
it('P07 resumes after interruption, storage failure and overlap and stops on revocation or foreign profile', async () => {
  const { port, saved, store } = fixture();
  const stop = new AbortController();
  const inputs = [local, { ...local, source: 'appleMail' as const }];
  await expect(
    stageMailBatch(
      scope,
      start,
      inputs,
      {
        ...port,
        checkpoint: async (m) => {
          await port.checkpoint(m);
          stop.abort();
        },
      },
      stop.signal,
    ),
  ).rejects.toThrow();
  expect(saved().entries).toHaveLength(1);
  await stageMailBatch(scope, saved(), inputs, port);
  expect(saved().entries).toHaveLength(2);
  const gap = {
    ...local,
    source: 'outlook' as const,
    raw: eml('missing', 'Mahnung R-1', 'Frist unklar'),
  };
  await stageMailBatch(scope, saved(), [gap], {
    ...port,
    preserve: async () => {
      throw Error('full');
    },
  });
  expect(reconcileMail(saved()).queue[0].problem).toBe('storage');
  await stageMailBatch(scope, saved(), [gap], port);
  expect(reconcileMail(saved()).queue).toEqual([]);
  expect(store.size).toBe(2);
  await expect(
    stageMailBatch({ ...scope, profileId: 'other' }, saved(), inputs, port),
  ).rejects.toThrow('mail-scope');
  await expect(
    stageMailBatch(scope, saved(), inputs, {
      ...port,
      verify: async () => {
        throw Error('revoked');
      },
    }),
  ).rejects.toThrow('revoked');
});

it('P07 binds native initial and incremental runs, resumes original downloads and balances the EML overlap', async () => {
  const { port, saved, store } = fixture();
  const provider = { type: 'imap-smtp', name: 'test' };
  const receivedAfter = '2026-01-01T00:00:00Z';
  const target = {
    ...scope,
    actorId: 'owner',
    receivedAfter,
    folderIds: ['INBOX', 'Sent'],
  };
  const accountId = target.accountId;
  const folders = target.folderIds.map((id, i) => ({
    id: 'local-' + id,
    accountId,
    providerFolderId: id,
    type: i ? 'sent' : 'inbox',
    name: id,
    kind: 'folder' as const,
  }));
  let complete = false;
  const run = (mode: 'initial' | 'incremental'): MailSyncRunView => ({
    id: mode,
    accountId,
    mode,
    status: complete ? 'completed' : 'running',
    phase: complete ? 'completed' : 'history',
    policy: { receivedAfter, batchSize: 100, syncFolderIds: target.folderIds },
    processedMessages: 0,
    processedPages: 0,
    createdAt: receivedAfter,
    updatedAt: receivedAfter,
  });
  const messages: MailMessageSummary[] = ['INBOX', 'Sent'].map((folder, i) => ({
    id: String(i),
    accountId,
    folderIds: [folder],
    providerMessageId: 'server-' + i,
    to: [],
    cc: [],
    bcc: [],
    subject: 'test',
    receivedAt: receivedAfter,
    sentAt: receivedAfter,
    labelIds: [],
    read: false,
    starred: false,
    draft: false,
    hasAttachments: false,
    todo: false,
  }));
  let fail = true;
  const native = {
    listAccounts: async () => [
      {
        id: accountId,
        userId: 'owner',
        provider,
        address: 'me@example.test',
        scopes: [],
        status: 'active',
        syncFolderIds: target.folderIds,
      },
    ],
    listProviders: async () => [
      {
        ...provider,
        label: 'test',
        capabilities: { incrementalSync: true, downloadOriginal: true },
      },
    ],
    listFolderChoices: async () => ({
      complete: true,
      failed: false,
      initialSyncCompleted: complete,
      folders,
    }),
    listFolders: async () => folders,
    startSync: vi.fn(async (_ctx: unknown, input: MailStartSyncInput) =>
      run(input.mode!),
    ),
    getSyncRun: async (_ctx: unknown, id: string) =>
      run(id === 'initial' ? 'initial' : 'incremental'),
    listMessages: vi.fn(
      async (
        _ctx: unknown,
        input: { cursor?: string; folderIds?: readonly string[] },
      ) => {
        expect(input.folderIds).toEqual(target.folderIds);
        return {
          total: 2,
          items: [messages[input.cursor ? 1 : 0]],
          nextCursor: input.cursor ? undefined : 'page2',
        };
      },
    ),
    getOriginalMessage: vi.fn(
      async (_ctx: unknown, _account: string, id: string) => {
        if (id === '1' && fail) throw Error('gap');
        const data = id === '0' ? bill : eml('sent', 'Antwort', 'Synthetisch');
        return {
          fileName: 'test.eml',
          contentType: 'message/rfc822',
          size: data.length,
          stream: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(data);
              controller.close();
            },
          }),
        };
      },
    ),
  };
  const verify = vi.fn(async () => {});
  await expect(
    beginImapSync(native, { ...target, actorId: 'other' }, verify),
  ).rejects.toThrow('imap-account');
  await expect(
    beginImapSync(native, target, async (_, operation) => {
      if (operation === 'initial') throw Error('revoked');
    }),
  ).rejects.toThrow('revoked');
  expect(native.startSync).not.toHaveBeenCalled();
  const id = await beginImapSync(native, target, verify);
  expect(native.startSync.mock.calls[0][1]).toEqual({
    mode: 'initial',
    receivedAfter,
    accountId,
  });
  await stageMailBatch(scope, start, [local], port);
  const collect = () =>
    archiveImapRun(native, target, verify, id, saved(), port);
  expect(await collect()).toMatchObject({ state: 'incomplete' });
  expect(native.listMessages).not.toHaveBeenCalled();
  complete = true;
  const stop = new AbortController();
  await expect(
    archiveImapRun(
      native,
      target,
      verify,
      id,
      saved(),
      {
        ...port,
        checkpoint: async (manifest) => {
          await port.checkpoint(manifest);
          stop.abort();
        },
      },
      stop.signal,
    ),
  ).rejects.toThrow();
  expect(saved().entries).toHaveLength(2);
  expect(await collect()).toMatchObject({
    state: 'review',
    found: 2,
    counts: { reused: 1 },
    gaps: [{ id: '1', reason: 'original' }],
  });
  fail = false;
  expect(await collect()).toMatchObject({
    state: 'balanced',
    counts: { reused: 1, fetched: 1 },
    gaps: [],
  });
  expect(store.size).toBe(2);
  expect(reconcileMail(saved()).totals).toMatchObject([
    { source: 'local', unique: 1 },
    { source: 'imap', duplicates: 1 },
    { source: 'imap', direction: 'sent', unique: 1 },
  ]);
  const next = await beginImapSync(native, target, verify, id);
  expect(native.startSync.mock.calls[1][1]).toEqual({
    mode: 'incremental',
    receivedAfter,
    accountId,
  });
  expect(
    await archiveImapRun(native, target, verify, next, saved(), port),
  ).toMatchObject({ state: 'balanced', counts: { reused: 2, fetched: 0 } });
  expect(native.getOriginalMessage).toHaveBeenCalledTimes(3);
  const withLocalGap = await stageMailBatch(
    scope,
    saved(),
    [
      {
        ...local,
        locator: 'local-gap',
        raw: eml('missing', 'Lücke', 'Zusätzlicher Brief'),
      },
    ],
    port,
  );
  expect(
    await archiveImapRun(native, target, verify, next, withLocalGap, port),
  ).toMatchObject({
    state: 'review',
    coverage: {
      matched: 1,
      unmatched: [{ month: '2026-04', direction: 'inbound', count: 1 }],
    },
  });
  expect(native.getOriginalMessage).toHaveBeenCalledTimes(3);
  await expect(
    archiveImapRun(
      native,
      target,
      verify,
      next,
      { ...saved(), profileId: 'wrong' },
      port,
    ),
  ).rejects.toThrow('imap-scope');
});

it('holds address proposals when a sent copy lacks a date and balances separate dispositions', async () => {
  const { port } = fixture();
  const offer = (n: number) => ({
    ...local,
    locator: 'ad' + n,
    raw: eml('ad' + n, 'Newsletter Rabatt ' + n, 'Text'),
  });
  const pending = {
    ...local,
    direction: 'sent' as const,
    locator: 'out',
    raw: Buffer.from(
      eml('out', 'Re: Rückfrage', 'Text')
        .toString()
        .replace('From: Sender <info@example.test>', 'From: me@example.test')
        .replace('To: <me@example.test>', 'Cc: info@example.test')
        .replace(/^Date:.*$/mu, ''),
    ),
  };
  const review = reconcileMail(
    await stageMailBatch(scope, start, [offer(1), offer(2), pending], port),
  );
  expect(review.queue).toHaveLength(1);
  expect(review.review).toMatchObject([
    {
      rule: 'message',
      sentCount: 0,
      category: 'unclear',
      reasons: expect.arrayContaining(['addressConflict']),
    },
  ]);
  expect(review.totals).toMatchObject([
    { unassigned: 2, spam: 0, advertising: 0 },
    { pending: 1 },
  ]);
  const classified = reconcileMail(
    await stageMailBatch(
      scope,
      start,
      [
        offer(1),
        offer(2),
        {
          ...local,
          locator: 'abc',
          raw: Buffer.from(
            eml('s', 'Casino Bonus', 'Text')
              .toString()
              .replace('info@', 'win@')
              .replace('Subject:', 'X-Spam-Flag: YES\r\nSubject:'),
          ),
        },
        {
          ...local,
          locator: 'bill',
          raw: Buffer.from(bill.toString().replace('info@', 'invoice@')),
        },
      ],
      port,
    ),
  );
  expect(classified.totals).toMatchObject([
    { found: 4, advertising: 2, spam: 1, relevant: 1, unassigned: 0 },
  ]);
});
it('keeps both originals from a reused source locator even with different message identifiers', async () => {
  const { port } = fixture();
  const next = await stageMailBatch(
    scope,
    start,
    [local, { ...local, raw: eml('second', 'Rechnung 2', 'Text') }],
    port,
  );
  expect(reconcileMail(next).queue).toHaveLength(2);
});
