import { expect, it } from 'vitest';
import { inspectExportInventory } from '../../server/providers/crm/mail-export-inventory.js';
const owner = 'self@example.test';
function sample(from: string, n: number, to = owner) {
  const raw = Buffer.from(
    [
      'From: ' + from,
      'To: ' + to,
      'Subject: Newsletter Rabatt ' + n,
      'Date: 11 Apr 2026 10:00:00 +0200',
      '',
      'Rechnung und vertraulicher Text',
    ].join('\r\n'),
  );
  return {
    source: 'local' as const,
    folder: 'inbox',
    direction: 'inbound' as const,
    raw,
  };
}
it('P01 counts both folders, reviews each distinct message once and protects sent correspondents and exceptions', async () => {
  const address = 'offers@example.test',
    a = sample(address, 1),
    b = sample(address, 2);
  const reply = sample(owner, 3, 'reply@example.test');
  const result = await inspectExportInventory(
    [
      a,
      b,
      { ...a, source: 'drive' },
      sample('reply@example.test', 1),
      sample('reply@example.test', 2),
      { ...reply, folder: 'outbox', direction: 'sent' },
      sample('safe@example.test', 1),
      sample('safe@example.test', 2),
    ],
    [owner],
    ['safe@example.test'],
  );
  expect(result).toMatchObject({
    distinct: 7,
    overlap: 1,
    unresolved: 0,
    classes: {
      advertising: 1,
      legitimate: 1,
      protected: 1,
      spam: 0,
      unclear: 0,
    },
  });
  expect(result.folders).toMatchObject([
    { found: 6, first: '2026-04-11T08:00:00.000Z' },
    { source: 'drive', found: 1, bytes: a.raw.length },
    { direction: 'sent', found: 1 },
  ]);
  expect(
    result.review.map((row) => [row.address, row.rule, row.candidates.length]),
  ).toEqual([
    [address, 'address', 2],
    ['reply@example.test', 'none', 0],
    ['safe@example.test', 'none', 0],
  ]);
  expect(JSON.stringify(result)).not.toMatch(
    /vertraulich|Rechnung|self@example|Newsletter/,
  );
});
it('P01 separates conflicting directions and unreadable headers without guessing or writing', async () => {
  const a = sample('conflict@example.test', 1);
  const items = [
    a,
    { ...a, source: 'drive' as const, direction: 'sent' as const },
    { ...a, raw: Buffer.from('bad') },
    sample(owner, 5),
  ];
  const result = await inspectExportInventory(items, [owner]);
  expect(result).toMatchObject({
    distinct: 3,
    overlap: 1,
    unresolved: 3,
    review: [],
  });
  expect(result.folders[0].unreadable).toBe(1);
  await expect(inspectExportInventory(items, [])).rejects.toThrow(
    'mail-identity',
  );
});
it('P01 keeps attachment hints out of an address rule and aborts before asking for the next export', async () => {
  const input = [1, 2].map((n) => sample('mixed@example.test', n));
  input[0].raw = Buffer.from(
    'Content-Disposition: attachment\r\n' + input[0].raw.toString(),
  );
  const result = await inspectExportInventory(input, [owner]);
  expect(result.review[0]).toMatchObject({
    category: 'unclear',
    rule: 'message',
  });
  expect(result.review[0].exceptions).toHaveLength(1);
  const stop = new AbortController();
  let reads = 0;
  function* source() {
    for (const item of input) {
      reads++;
      yield item;
    }
  }
  stop.abort(Error('paused'));
  await expect(
    inspectExportInventory(source(), [owner], [], stop.signal),
  ).rejects.toThrow('paused');
  expect(reads).toBe(0);
});
it('P01 distinguishes years, missing sources and unverified replies without losing byte counts', async () => {
  const address = 'offer@example.test';
  const one = sample(address, 1),
    two = sample(address, 2);
  one.raw = Buffer.from(one.raw.toString().replace('2026', '2024'));
  const undated = sample(owner, 3, address);
  undated.raw = Buffer.from(undated.raw.toString().replace(' +0200', ''));
  const bad = { ...one, raw: Buffer.from('bad') };
  const items = [one, two, bad, { ...undated, direction: 'unknown' as const }];
  const result = await inspectExportInventory(items, [owner]);
  expect(result).toMatchObject({
    absentSources: ['drive'],
    unresolved: 2,
    review: [{ address, rule: 'message', category: 'unclear', sentCount: 0 }],
    folders: [
      {
        years: [
          { year: '2024', found: 1 },
          { year: '2026', found: 1 },
          { year: 'unknown', found: 1, bytes: 3 },
        ],
      },
      { undated: 1, years: [{ year: 'unknown', found: 1 }] },
    ],
  });
  for (const folder of result.folders) {
    expect(folder.years.reduce((n, row) => n + row.found, 0)).toBe(
      folder.found,
    );
    expect(folder.years.reduce((n, row) => n + row.bytes, 0)).toBe(
      folder.bytes,
    );
  }
  expect((await inspectExportInventory([], [owner])).absentSources).toEqual([
    'local',
    'drive',
  ]);
});
it('P01 counts but never attributes exports without a verified recipient', async () => {
  const batch = [1, 2].map((n) =>
    sample('offers@example.test', n, 'other@example.test'),
  );
  expect(await inspectExportInventory(batch, [owner])).toMatchObject({
    folders: [{ found: 2 }],
    distinct: 2,
    unresolved: 2,
    review: [],
  });
});
it('P01/P02 holds recipients of an ambiguous Sent export without introducing a foreign sender row', async () => {
  const address = 'offer@example.test';
  const reply = sample('alias@example.test', 3, address);
  const data = await inspectExportInventory(
    [
      sample(address, 1),
      sample(address, 2),
      { ...reply, direction: 'sent', folder: 'sent' },
    ],
    [owner],
  );
  expect(data.review).toHaveLength(1);
  expect(data.review[0]).toMatchObject({
    address,
    rule: 'message',
    sentCount: 0,
    category: 'unclear',
  });
  expect(data.unresolved).toBe(1);
  await expect(
    inspectExportInventory([{ ...reply, folder: ' ' }], [owner]),
  ).rejects.toThrow('mail-origin');
});
