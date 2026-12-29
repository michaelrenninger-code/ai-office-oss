import { expect, it, vi } from 'vitest';
import { checksum } from '../../server/providers/crm/mail-eml.js';
import {
  mailDryRunReport,
  reconcileMail,
  stageMailBatch,
  type ArchivePort,
  type MailManifest,
  type MailOccurrenceBalance,
  type MailOrigin,
} from '../../server/providers/crm/mail-import-manifest.js';

const scope = {
  profileId: 'synthetic-balance',
  accountId: 'synthetic-account',
};
const empty: MailManifest = { ...scope, version: 1, entries: [] };
const goodDate = 'Sun, 01 Jan 2023 00:30:00 +0200';
const laterDate = 'Mon, 02 Jan 2023 00:30:00 +0200';

function eml({
  id,
  subject = 'Synthetische Rechnung',
  body = 'Synthetischer EML-Prüfdatensatz',
  date = goodDate,
  from = 'buchhaltung@example.test',
  attachments = false,
  headers = [],
}: {
  id: string;
  subject?: string;
  body?: string;
  date?: string | null;
  from?: string;
  attachments?: boolean;
  headers?: string[];
}) {
  return Buffer.from(
    [
      `From: ${from}`,
      'To: archive@example.test',
      ...(date ? [`Date: ${date}`] : []),
      `Subject: ${subject}`,
      `Message-ID: <${id}@example.test>`,
      ...headers,
      'MIME-Version: 1.0',
      attachments
        ? 'Content-Type: multipart/mixed; boundary=test-boundary'
        : 'Content-Type: text/plain; charset=UTF-8',
      '',
      ...(attachments
        ? [
            '--test-boundary',
            'Content-Type: text/plain; charset=UTF-8',
            '',
            body,
            '--test-boundary',
            'Content-Type: text/plain; name=beleg.txt',
            'Content-Disposition: attachment; filename=beleg.txt',
            '',
            'Synthetischer Anhang',
            '--test-boundary--',
          ]
        : [body]),
    ].join('\r\n') + '\r\n',
  );
}

function origin(
  raw: Uint8Array,
  locator: string,
  source: MailOrigin['source'] = 'local',
  direction: MailOrigin['direction'] = 'inbound',
) {
  return { raw, source, locator, direction };
}

function stageOptions(failed?: Uint8Array) {
  const contents = new Map<string, Uint8Array>();
  let saved = empty;
  const port: ArchivePort = {
    verify: async (target) => {
      expect(target).toEqual(scope);
    },
    preserve: async (hash, bytes) => {
      if (failed && hash === checksum(failed))
        throw Error('test storage unavailable');
      contents.set(hash, bytes);
    },
    read: async (hash) => contents.get(hash),
    checkpoint: async (next) => {
      saved = structuredClone(next);
    },
  };
  return { port, saved: () => saved };
}

const bucket = (found: number, patch: Partial<MailOccurrenceBalance>) => ({
  found,
  balance: {
    new: 0,
    exactDuplicates: 0,
    conflicts: 0,
    unreadable: 0,
    outstanding: 0,
    ...patch,
  },
});

it('V08.04 reconciles disjoint source, UTC year and direction buckets even with duplicates and missing originals', async () => {
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('Offline fixture'));
  try {
    const bill = eml({ id: 'bill', attachments: true });
    const undated = eml({ id: 'undated', date: null });
    const failed = eml({ id: 'storage' });
    const { port, saved } = stageOptions(failed);
    const input = [
      origin(bill, 'bill-a'),
      origin(bill, 'bill-b', 'drive'),
      origin(undated, 'undated-a'),
      origin(undated, 'undated-b', 'drive'),
      origin(failed, 'storage'),
      origin(Buffer.from('invalid EML fixture'), 'unreadable'),
      origin(eml({ id: 'same-id' }), 'conflict-a'),
      origin(
        eml({
          id: 'same-id',
          body: 'Abweichender synthetischer Inhalt',
          date: laterDate,
        }),
        'conflict-b',
        'drive',
      ),
      origin(eml({ id: 'out', date: laterDate }), 'sent-a', 'local', 'sent'),
    ];
    await stageMailBatch(scope, empty, input, port);
    await stageMailBatch(scope, saved(), input, port);
    const { totals, queue } = reconcileMail(saved());
    expect(saved().entries).toHaveLength(input.length);
    expect(totals).toMatchObject([
      {
        source: 'local',
        year: '2022',
        direction: 'inbound',
        ...bucket(2, { new: 1, conflicts: 1 }),
        unique: 1,
        attachments: 1,
      },
      {
        source: 'drive',
        year: '2022',
        direction: 'inbound',
        ...bucket(1, { exactDuplicates: 1 }),
        duplicates: 1,
        attachments: 1,
      },
      {
        source: 'local',
        year: 'unknown',
        direction: 'inbound',
        ...bucket(3, { unreadable: 1, outstanding: 2 }),
        errors: 2,
        unique: 1,
        missing: 1,
        pending: 1,
      },
      {
        source: 'drive',
        year: 'unknown',
        direction: 'inbound',
        ...bucket(1, { outstanding: 1 }),
        duplicates: 1,
        pending: 1,
        missing: 1,
      },
      {
        source: 'drive',
        year: '2023',
        direction: 'inbound',
        ...bucket(1, { conflicts: 1 }),
      },
      {
        source: 'local',
        year: '2023',
        direction: 'sent',
        ...bucket(1, { new: 1 }),
        relevant: 1,
      },
    ]);
    expect(queue.map(({ locator }) => locator)).toEqual([
      'undated-a',
      'undated-b',
      'storage',
      'unreadable',
      'conflict-a',
      'conflict-b',
    ]);
    for (const { found, balance } of totals) {
      expect(Object.values(balance).reduce((sum, n) => sum + n, 0)).toBe(found);
    }
    expect(mailDryRunReport(saved())).toMatchObject({
      countsMatch: true,
      found: 9,
      distinctTopLevelAttachments: 1,
      unresolvedOrigins: 6,
    });
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});

it('keeps attachments, spam, relevant mail and open review classifications independent of the import balance', async () => {
  const { port } = stageOptions();
  const manifest = await stageMailBatch(
    scope,
    empty,
    [
      origin(
        eml({
          id: 'spam',
          subject: 'Casino Bonus',
          from: 'spam@example.test',
          headers: ['X-Spam-Flag: YES'],
        }),
        'spam',
      ),
      origin(eml({ id: 'relevant', attachments: true }), 'relevant'),
      origin(
        eml({
          id: 'unclear',
          subject: 'Synthetischer Hinweis',
          from: 'unclear@example.test',
        }),
        'unclear',
      ),
    ],
    port,
  );
  expect(mailDryRunReport(manifest)).toMatchObject({
    countsMatch: true,
    totals: [
      {
        ...bucket(3, { new: 3 }),
        attachments: 1,
        missing: 0,
        spam: 1,
        relevant: 1,
        unassigned: 1,
      },
    ],
  });
});

it('moves a storage gap to the exact recorded year after successful replay without creating another occurrence', async () => {
  const raw = eml({ id: 'resume', date: laterDate });
  const failed = stageOptions(raw);
  const input = [origin(raw, 'retry-one')];
  const first = await stageMailBatch(scope, empty, input, failed.port);
  const fresh = stageOptions();
  const resumed = await stageMailBatch(scope, first, input, fresh.port);
  expect(mailDryRunReport(first).totals).toMatchObject([
    { year: 'unknown', ...bucket(1, { outstanding: 1 }) },
  ]);
  expect(mailDryRunReport(resumed)).toMatchObject({
    countsMatch: true,
    unresolvedOrigins: 0,
    totals: [{ year: '2023', ...bucket(1, { new: 1 }) }],
  });
});
