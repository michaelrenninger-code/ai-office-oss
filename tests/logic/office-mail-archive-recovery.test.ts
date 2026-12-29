import {
  auditMailArchive,
  captureMailInventory,
} from '../../server/providers/crm/mail-archive-audit.js';
import { expect, it } from 'vitest';
import { checksum } from '../../server/providers/crm/mail-eml.js';
import {
  mailDryRunReport,
  stageMailBatch,
  type ArchivePort,
  type MailManifest,
  type MailOrigin,
} from '../../server/providers/crm/mail-import-manifest.js';

const scope = { profileId: 'synthetic', accountId: 'test' };
const start: MailManifest = { version: 1, ...scope, entries: [] };
function item(
  locator: string,
  source: MailOrigin['source'] = 'local',
  id = locator,
  year = 2026,
) {
  const raw = Buffer.from(
    [
      'From: test@example.test',
      'To: me@example.test',
      'Date: 11 Apr ' + year + ' 12:00:00 +0000',
      'Subject: Synthetic ' + locator,
      'Message-ID: <' + id + '@example.test>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary=example',
      '',
      '--example',
      'Content-Type: text/plain',
      '',
      'Text',
      '--example',
      'Content-Type: application/octet-stream',
      'Content-Disposition: attachment; filename=test.bin',
      '',
      '123',
      '--example--',
      '',
    ].join('\r\n'),
  );
  return { locator, source, direction: 'inbound' as const, raw };
}
function destination() {
  const blobs = new Map<string, Uint8Array>();
  let snapshot = start;
  const port: ArchivePort = {
    verify: async (current) => {
      if (
        current.profileId !== scope.profileId ||
        current.accountId !== scope.accountId
      )
        throw Error('destination');
    },
    preserve: async (hash, data) => {
      expect(checksum(data)).toBe(hash);
      blobs.set(hash, data);
    },
    checkpoint: async (state) => {
      snapshot = state;
    },
  };
  return {
    port,
    blobs,
    saved: () => snapshot,
    reopen: () => JSON.parse(JSON.stringify(snapshot)) as MailManifest,
  };
}
it('P06 keeps the last acknowledged checkpoint immutable across a failed commit and replay', async () => {
  const store = destination();
  const a = item('a'),
    b = item('b');
  await expect(
    stageMailBatch(scope, start, [a, b], {
      ...store.port,
      checkpoint: async (state) => {
        if (state.entries.length === 2) throw Error('interrupted');
        await store.port.checkpoint(state);
      },
    }),
  ).rejects.toThrow('interrupted');
  expect(store.saved().entries.map((e) => e.locator)).toEqual(['a']);
  expect(store.blobs.size).toBe(2);
  const resumed = await stageMailBatch(
    scope,
    store.reopen(),
    [a, b],
    store.port,
  );
  expect(resumed.entries.map((e) => e.locator)).toEqual(['a', 'b']);
  expect(store.blobs.size).toBe(2);
  for (const { raw } of [a, b])
    expect(Buffer.from(store.blobs.get(checksum(raw))!)).toEqual(raw);
});
it('P06 stops after preservation before advancing or requesting another source', async () => {
  const store = destination(),
    stop = new AbortController();
  let pulled = 0;
  function* input() {
    for (const id of ['one', 'two']) {
      pulled++;
      yield item(id);
    }
  }
  await expect(
    stageMailBatch(
      scope,
      start,
      input(),
      {
        ...store.port,
        preserve: async (hash, data) => {
          await store.port.preserve(hash, data);
          stop.abort(Error('cancelled'));
        },
      },
      stop.signal,
    ),
  ).rejects.toThrow('cancelled');
  expect(pulled).toBe(1);
  expect(store.saved()).toEqual(start);
  expect(store.blobs.size).toBe(1);
  await expect(
    stageMailBatch(
      { ...scope, accountId: 'elsewhere' },
      { ...start, accountId: 'elsewhere' },
      input(),
      store.port,
    ),
  ).rejects.toThrow('destination');
  expect(pulled).toBe(1);
});
it('P06 reconciles an anonymous inventory across years and directions after a storage retry', async () => {
  const store = destination();
  const a = item('private-a');
  const sent = {
    ...item('sent', 'outlook', 'sent', 2025),
    direction: 'sent' as const,
  };
  const inputs = [
    a,
    { ...a, source: 'drive' as const },
    sent,
    item('b', 'local', 'same'),
    item('c', 'appleMail', 'same'),
    { ...item('broken'), raw: Buffer.from('bad') },
  ];
  await stageMailBatch(scope, start, inputs, {
    ...store.port,
    preserve: async (hash, data) => {
      if (hash === checksum(sent.raw)) throw Error('full');
      await store.port.preserve(hash, data);
    },
  });
  expect(mailDryRunReport(store.reopen()).unresolvedOrigins).toBe(4);
  await stageMailBatch(scope, store.reopen(), inputs, store.port);
  const report = mailDryRunReport(store.reopen());
  expect(report).toMatchObject({
    found: 6,
    countsMatch: true,
    distinctPayloads: 5,
    distinctTopLevelAttachments: 1,
    unresolvedOrigins: 3,
    payloadBytes: [...store.blobs.values()].reduce(
      (sum, data) => sum + data.length,
      0,
    ),
  });
  expect(report.totals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        source: 'local',
        year: '2026',
        direction: 'inbound',
        found: 2,
        unique: 1,
        conflicts: 1,
        attachments: 2,
      }),
      expect.objectContaining({ source: 'drive', duplicates: 1 }),
      expect.objectContaining({
        source: 'outlook',
        year: '2025',
        direction: 'sent',
        unique: 1,
      }),
      expect.objectContaining({ source: 'appleMail', conflicts: 1 }),
      expect.objectContaining({ year: 'unknown', errors: 1 }),
    ]),
  );
  expect(JSON.stringify(report)).not.toMatch(
    /example.test|private-a|synthetic|test.bin|[a-f0-9]{64}/i,
  );
});

function inventoryOf(items: (MailOrigin & { raw: Uint8Array })[]) {
  return {
    ...start,
    entries: items.map(({ raw, ...origin }) => ({
      ...origin,
      hash: checksum(raw),
      size: raw.length,
    })),
  };
}

it('P06 compares independent origins and reads each approved original once after restart', async () => {
  const store = destination();
  const a = item('a');
  const inputs = [
    a,
    { ...a, source: 'drive' as const, locator: 'copy' },
    item('other'),
  ];
  const inventory = inventoryOf(inputs);
  await stageMailBatch(scope, start, inputs, store.port);
  const reopened = store.reopen();
  let reads = 0;
  const reader = {
    verify: store.port.verify,
    read: async (hash: string) => {
      reads++;
      return store.blobs.get(hash);
    },
  };
  const result = await auditMailArchive(inventory, reopened, reader);
  expect(reads).toBe(2);
  expect(result).toMatchObject({
    reconciled: true,
    verifiedBytes: a.raw.length + inputs[2].raw.length,
    report: { found: 3, distinctPayloads: 2 },
  });
  expect(JSON.stringify(result)).not.toMatch(
    /example.test|synthetic|test.bin|[a-f0-9]{64}/iu,
  );
  const swapped = inventoryOf([
    a,
    inputs[1],
    { ...inputs[2], direction: 'sent' },
  ]);
  reads = 0;
  expect(await auditMailArchive(swapped, reopened, reader)).toMatchObject({
    reconciled: false,
    missingOrigins: 1,
    unexpectedOrigins: 1,
    report: { countsMatch: true },
  });
  expect(reads).toBe(1);
  reopened.entries[2] = reopened.entries[0];
  expect(await auditMailArchive(inventory, reopened, reader)).toMatchObject({
    reconciled: false,
    repeatedOrigins: 1,
    missingOrigins: 1,
  });
});
it('P06 detects missing and same-size damaged originals despite a balanced manifest', async () => {
  const store = destination();
  const inputs = [item('one'), item('two')];
  const inventory = inventoryOf(inputs);
  await stageMailBatch(scope, start, inputs, store.port);
  store.blobs.delete(inventory.entries[0].hash);
  store.blobs.get(inventory.entries[1].hash)![0] ^= 1;
  const reader = {
    verify: store.port.verify,
    read: async (hash: string) => store.blobs.get(hash),
  };
  expect(
    await auditMailArchive(inventory, store.reopen(), reader),
  ).toMatchObject({
    reconciled: false,
    missingObjects: 1,
    damagedObjects: 1,
    verifiedBytes: 0,
    report: { countsMatch: true },
  });
  await expect(
    auditMailArchive(
      inventoryOf([inputs[0], inputs[0]]),
      store.reopen(),
      reader,
    ),
  ).rejects.toThrow('mail-inventory-duplicate');
});
it('P06 stops original verification at a changed scope, cancellation or revoked read', async () => {
  const store = destination();
  const inputs = [item('a'), item('b')];
  const inventory = inventoryOf(inputs);
  await stageMailBatch(scope, start, inputs, store.port);
  let reads = 0;
  const reader = {
    verify: async () => {
      if (reads) throw Error('withdrawn');
    },
    read: async (hash: string) => {
      reads++;
      return store.blobs.get(hash);
    },
  };
  await expect(
    auditMailArchive(
      { ...inventory, profileId: 'other' },
      store.reopen(),
      reader,
    ),
  ).rejects.toThrow('mail-scope');
  await expect(
    auditMailArchive(
      inventory,
      store.reopen(),
      reader,
      AbortSignal.abort(Error('cancelled')),
    ),
  ).rejects.toThrow('cancelled');
  expect(reads).toBe(0);
  await expect(
    auditMailArchive(inventory, store.reopen(), reader),
  ).rejects.toThrow('withdrawn');
  expect(reads).toBe(1);
});
it('P06 rederives MIME evidence for every copy even when the object hash still matches', async () => {
  const store = destination();
  const a = item('a');
  const inputs = [a, { ...a, source: 'drive' as const }];
  await stageMailBatch(scope, start, inputs, store.port);
  const reopened = store.reopen();
  reopened.entries[1].metadata!.parts[0].hash = '0'.repeat(64);
  const reader = {
    verify: store.port.verify,
    read: async (hash: string) => store.blobs.get(hash),
  };
  expect(
    await auditMailArchive(inventoryOf(inputs), reopened, reader),
  ).toMatchObject({
    reconciled: false,
    damagedObjects: 0,
    inconsistentOrigins: 1,
  });
});

it('reopens a protected temporary destination, restores missing objects from authorized replay and verifies the backup', async () => {
  const fs = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await fs.mkdtemp(join(tmpdir(), 'office-synthetic-'));
  try {
    const active = join(root, 'active'),
      backup = join(root, 'backup'),
      restored = join(root, 'restored');
    await fs.mkdir(active, { mode: 0o700 });
    function storeAt(directory: string) {
      const read = async (hash: string) =>
        fs
          .readFile(join(directory, hash))
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
            return undefined;
          });
      const save = async (name: string, bytes: Uint8Array | string) => {
        const staging = join(directory, name + '.tmp');
        await fs.writeFile(staging, bytes, { mode: 0o600, flush: true });
        await fs.rename(staging, join(directory, name));
      };
      return {
        read,
        verify: destination().port.verify,
        preserve: save,
        checkpoint: async (state: MailManifest) =>
          save('manifest', JSON.stringify(state)),
        reopen: async () =>
          JSON.parse(
            await fs.readFile(join(directory, 'manifest'), 'utf8'),
          ) as MailManifest,
      };
    }
    const a = item('a'),
      b = item('b');
    const inputs = [a, { ...a, source: 'drive' as const }, b],
      inventory = inventoryOf(inputs);
    const first = storeAt(active);
    await stageMailBatch(scope, start, inputs, first);
    await fs.cp(active, backup, { recursive: true });
    await fs.unlink(join(active, checksum(a.raw)));
    await fs.writeFile(join(active, checksum(b.raw)), 'broken');
    const reopened = storeAt(active);
    expect(
      await auditMailArchive(inventory, await reopened.reopen(), reopened),
    ).toMatchObject({
      missingObjects: 1,
      damagedObjects: 1,
      reconciled: false,
    });
    const replay = await stageMailBatch(
      scope,
      await reopened.reopen(),
      inputs,
      reopened,
    );
    expect(replay.entries).toHaveLength(3);
    expect(
      await auditMailArchive(inventory, await reopened.reopen(), reopened),
    ).toMatchObject({ reconciled: true });
    await fs.cp(backup, restored, { recursive: true });
    const recovery = storeAt(restored);
    expect(
      await auditMailArchive(inventory, await recovery.reopen(), recovery),
    ).toMatchObject({
      reconciled: true,
      report: { found: 3, distinctPayloads: 2 },
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
it('P06 rejects unrecognized source labels in a reopened manifest before reporting or writing', async () => {
  const store = destination();
  const previous = await stageMailBatch(
    scope,
    start,
    [item('source')],
    store.port,
  );
  const corrupted = structuredClone(previous);
  corrupted.entries[0].source = 'other@example.test' as MailOrigin['source'];
  expect(() => mailDryRunReport(corrupted)).toThrow('mail-origin');
  await expect(
    stageMailBatch(scope, corrupted, [item('next')], store.port),
  ).rejects.toThrow('mail-origin');
  expect(store.blobs.size).toBe(1);
});

it('P06 exposes source/year/direction gaps even with equal totals and counts only reread origins', async () => {
  const store = destination();
  const a = item('a');
  const b = { ...item('b', 'drive', 'b', 2025), direction: 'sent' as const };
  const inputs = [a, b];
  await stageMailBatch(scope, start, inputs, store.port);
  const inventory = inventoryOf(inputs);
  const reader = {
    verify: store.port.verify,
    read: async (hash: string) => store.blobs.get(hash),
  };
  const mismatch = {
    ...inventory,
    entries: [inventory.entries[0], { ...inventory.entries[1], year: '2024' }],
  };
  const result = await auditMailArchive(mismatch, store.reopen(), reader);
  expect(result).toMatchObject({
    reconciled: false,
    missingOrigins: 1,
    unexpectedOrigins: 1,
    report: { countsMatch: true },
  });
  expect(result.balance).toEqual(
    expect.arrayContaining([
      {
        source: 'drive',
        direction: 'sent',
        year: '2024',
        expected: 1,
        recorded: 0,
        matched: 0,
        verified: 0,
      },
      {
        source: 'drive',
        direction: 'sent',
        year: '2025',
        expected: 0,
        recorded: 1,
        matched: 0,
        verified: 0,
      },
      {
        source: 'local',
        direction: 'inbound',
        year: '2026',
        expected: 1,
        recorded: 1,
        matched: 1,
        verified: 1,
      },
    ]),
  );
  store.blobs.delete(checksum(b.raw));
  const failed = await auditMailArchive(inventory, store.reopen(), reader);
  expect(failed.balance.find((row) => row.source === 'drive')).toMatchObject({
    year: '2025',
    expected: 1,
    recorded: 1,
    matched: 1,
    verified: 0,
  });
  await expect(
    auditMailArchive(
      { ...inventory, entries: [{ ...inventory.entries[0], year: 'private' }] },
      store.reopen(),
      reader,
    ),
  ).rejects.toThrow('mail-inventory-year');
});

it('P06 captures the source baseline before any checkpoint and keeps unparseable and missing origins visible', async () => {
  const store = destination();
  const a = item('a');
  const b = { ...item('b', 'local', 'b', 2023), direction: 'sent' as const };
  const unreadable = { ...item('c', 'outlook'), raw: Buffer.from('broken') };
  const inventory = await captureMailInventory(
    scope,
    [a, b, unreadable],
    store.port,
  );
  expect(store.blobs.size).toBe(0);
  expect(inventory.entries.map((row) => row.year)).toEqual([
    '2026',
    '2023',
    undefined,
  ]);
  expect(JSON.stringify(inventory)).not.toMatch(
    /Synthetic |example.test|test.bin/,
  );
  await stageMailBatch(scope, start, [a], store.port);
  const result = await auditMailArchive(inventory, store.reopen(), {
    verify: store.port.verify,
    read: async (hash) => store.blobs.get(hash),
  });
  expect(result.missingOrigins).toBe(2);
  expect(result.balance).toEqual(
    expect.arrayContaining([
      {
        source: 'local',
        direction: 'sent',
        year: '2023',
        expected: 1,
        recorded: 0,
        matched: 0,
        verified: 0,
      },
      {
        source: 'outlook',
        direction: 'inbound',
        year: 'unknown',
        expected: 1,
        recorded: 0,
        matched: 0,
        verified: 0,
      },
    ]),
  );
  let checks = 0;
  await expect(
    captureMailInventory(scope, [a, b], {
      verify: async () => {
        if (++checks === 2) throw Error('withdrawn');
      },
    }),
  ).rejects.toThrow('withdrawn');
});
