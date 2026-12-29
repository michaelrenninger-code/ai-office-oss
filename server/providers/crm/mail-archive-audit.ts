import { isDeepStrictEqual } from 'node:util';
import { checksum, inspectEml } from './mail-eml.js';
import {
  mailDryRunReport,
  validateOrigin,
  type MailManifest,
  type ArchivePort,
  type MailOrigin,
} from './mail-import-manifest.js';

type Inventory = Omit<MailManifest, 'entries'> & {
  entries: readonly (MailOrigin & {
    hash: string;
    size: number;
    year?: string;
  })[];
};
type Reader = Pick<ArchivePort, 'verify'> & {
  read: (hash: string) => Promise<Uint8Array | undefined>;
};

// Capture a private baseline from the supplied source stream, independently
// of the destination manifest. Only the bounded header is decoded.
export async function captureMailInventory(
  scope: Pick<Inventory, 'accountId' | 'profileId'>,
  items:
    | Iterable<MailOrigin & { raw: Uint8Array }>
    | AsyncIterable<MailOrigin & { raw: Uint8Array }>,
  reader: Pick<ArchivePort, 'verify'>,
  signal?: AbortSignal,
): Promise<Inventory> {
  const { accountId, profileId } = scope;
  if (!accountId || !profileId) throw Error('mail-scope');
  async function verify() {
    signal?.throwIfAborted();
    await reader.verify({ accountId, profileId });
    signal?.throwIfAborted();
  }
  const entries: Inventory['entries'][number][] = [];
  await verify();
  for await (const { source, locator, direction, raw } of items) {
    signal?.throwIfAborted();
    validateOrigin({ source, locator, direction });
    const hash = checksum(raw),
      size = raw.byteLength;
    const head = Buffer.from(raw.subarray(0, 65536));
    const boundary = head.toString('latin1').search(/\r?\n\r?\n/u);
    let year: string | undefined;
    if (boundary >= 0) {
      try {
        const { metadata } = await inspectEml(
          Buffer.concat([head.subarray(0, boundary), Buffer.from('\r\n\r\n')]),
        );
        year = metadata.date?.slice(0, 4);
      } catch {
        // Unreadable dates must never remove an origin from the baseline.
      }
    }
    entries.push({ source, locator, direction, hash, size, year });
    await verify();
  }
  return { accountId, profileId, version: 1, entries };
}

// A second, independently supplied inventory is required. Neither matching
// counts nor a successful checkpoint proves that every original is readable.
export async function auditMailArchive(
  inventory: Inventory,
  manifest: MailManifest,
  reader: Reader,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const { accountId, profileId } = inventory;
  if (
    !accountId ||
    !profileId ||
    inventory.version !== 1 ||
    manifest.version !== 1 ||
    accountId !== manifest.accountId ||
    profileId !== manifest.profileId
  )
    throw Error('mail-scope');
  const verify = async () => {
    signal?.throwIfAborted();
    await reader.verify({ accountId, profileId });
    signal?.throwIfAborted();
  };
  const snapshot = structuredClone(manifest);
  // The inventory may carry the independently known UTC message year.
  // Never infer a missing origin's year from another copy or its path.
  const expected = new Map<string, string | undefined>();
  function emptyGroup({ source, direction }: MailOrigin, year: string) {
    return {
      source,
      direction,
      year,
      expected: 0,
      recorded: 0,
      matched: 0,
      verified: 0,
    };
  }
  const groups = new Map<string, ReturnType<typeof emptyGroup>>();
  function group(origin: MailOrigin, year: string) {
    const key = [origin.source, origin.direction, year].join('.');
    let value = groups.get(key);
    if (!value) {
      value = emptyGroup(origin, year);
      groups.set(key, value);
    }
    return value;
  }
  function recordedYear(entry: MailManifest['entries'][number]) {
    const date = entry.metadata?.date;
    return date && /^\d{4}-/u.test(date) ? date.slice(0, 4) : 'unknown';
  }
  const archived = new Set<string>();
  const originals = new Map<string, MailManifest['entries']>();
  const identity = (entry: Inventory['entries'][number]) => {
    validateOrigin(entry);
    if (
      !entry.locator.trim() ||
      !/^[a-f0-9]{64}$/u.test(entry.hash) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0
    )
      throw Error('mail-inventory');
    return JSON.stringify([
      entry.source,
      entry.locator,
      entry.direction,
      entry.hash,
      entry.size,
    ]);
  };
  for (const entry of inventory.entries) {
    const key = identity(entry);
    if (expected.has(key)) throw Error('mail-inventory-duplicate');
    if (
      entry.year !== undefined &&
      (typeof entry.year !== 'string' || !/^\d{4}$/u.test(entry.year))
    )
      throw Error('mail-inventory-year');
    expected.set(key, entry.year);
    group(entry, entry.year ?? 'unknown').expected++;
  }
  let unexpected = 0,
    repeated = 0;
  for (const entry of snapshot.entries) {
    const key = identity(entry);
    const year = recordedYear(entry);
    const bucket = group(entry, year);
    bucket.recorded++;
    if (archived.has(key)) {
      repeated++;
      continue;
    }
    archived.add(key);
    const prior = expected.get(key);
    if ((prior !== undefined && prior !== year) || !expected.delete(key)) {
      unexpected++;
      continue;
    }
    if (prior === undefined && year !== 'unknown') {
      group(entry, 'unknown').expected--;
      bucket.expected++;
    }
    bucket.matched++;
    const copies = originals.get(entry.hash) ?? [];
    if (copies.length && copies[0].size !== entry.size)
      throw Error('mail-size-conflict');
    copies.push(entry);
    originals.set(entry.hash, copies);
  }
  await verify();
  const report = mailDryRunReport(snapshot);
  let missingObjects = 0,
    damagedObjects = 0,
    inconsistentOrigins = 0,
    verifiedBytes = 0;
  for (const [hash, copies] of originals) {
    const size = copies[0].size;
    await verify();
    const raw = await reader.read(hash);
    await verify();
    if (!raw) missingObjects++;
    else if (raw.length !== size || checksum(raw) !== hash) damagedObjects++;
    else {
      verifiedBytes += size;
      try {
        const { metadata } = await inspectEml(raw);
        for (const entry of copies) {
          if (entry.problem || !isDeepStrictEqual(entry.metadata, metadata))
            inconsistentOrigins++;
          else group(entry, recordedYear(entry)).verified++;
        }
      } catch {
        inconsistentOrigins += copies.length;
      }
    }
  }
  await verify();
  return {
    report,
    balance: [...groups.values()].filter((row) => row.expected || row.recorded),
    missingOrigins: expected.size,
    unexpectedOrigins: unexpected,
    repeatedOrigins: repeated,
    missingObjects,
    damagedObjects,
    inconsistentOrigins,
    verifiedBytes,
    reconciled:
      archived.size > 0 &&
      report.countsMatch &&
      report.unresolvedOrigins === 0 &&
      !expected.size &&
      !unexpected &&
      !repeated &&
      !missingObjects &&
      !inconsistentOrigins &&
      !damagedObjects,
  };
}
