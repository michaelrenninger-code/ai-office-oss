import { mailAddress } from './mail-target.js';
import { checksum, inspectEml, type EmlMetadata } from './mail-eml.js';
import {
  reviewMailHistory,
  type HistoryMessage,
} from './mail-history-review.js';

export type MailOrigin = {
  source: 'local' | 'drive' | 'imap' | 'appleMail' | 'outlook';
  locator: string;
  direction: HistoryMessage['direction'];
};
export function validateOrigin({ source, locator, direction }: MailOrigin) {
  if (
    !['local', 'drive', 'imap', 'appleMail', 'outlook'].includes(source) ||
    !['inbound', 'sent'].includes(direction) ||
    typeof locator !== 'string' ||
    !locator.trim()
  )
    throw Error('mail-origin');
}
type Entry = MailOrigin & {
  hash: string;
  size: number;
  problem?: 'storage' | 'parse';
  metadata?: EmlMetadata;
};
export type MailManifest = {
  version: 1;
  profileId: string;
  accountId: string;
  entries: Entry[];
};
// These five buckets partition the submitted occurrences in each source group.
// The separate identity and review figures below remain available to existing callers.
export type MailOccurrenceBalance = {
  new: number;
  exactDuplicates: number;
  conflicts: number;
  unreadable: number;
  outstanding: number;
};
type Scope = Pick<MailManifest, 'accountId' | 'profileId'>;

// The caller supplies an authorized, scope-bound, content-addressed repository.
// A checkpoint must be durable before its source cursor can advance. There is
// deliberately no default disk, Mail mutation, provider login or network path.
export type ArchivePort = {
  verify: (scope: Scope) => Promise<void>;
  // A destination can supply readback to validate acknowledged objects on replay.
  read?: (hash: string) => Promise<Uint8Array | undefined>;
  preserve: (hash: string, bytes: Uint8Array) => Promise<void>;
  checkpoint: (manifest: MailManifest) => Promise<void>;
};

export async function stageMailBatch(
  scope: Scope,
  previous: MailManifest,
  items:
    | Iterable<MailOrigin & { raw: Uint8Array }>
    | AsyncIterable<MailOrigin & { raw: Uint8Array }>,
  port: ArchivePort,
  signal?: AbortSignal,
) {
  if (
    previous.version !== 1 ||
    !scope.profileId ||
    !scope.accountId ||
    scope.profileId !== previous.profileId ||
    scope.accountId !== previous.accountId
  )
    throw Error('mail-scope');
  const next = structuredClone(previous);
  for (const entry of next.entries) validateOrigin(entry);
  const known = new Map(
    next.entries.filter((e) => e.metadata).map((e) => [e.hash, e.metadata]),
  );
  const key = (e: Entry) =>
    JSON.stringify([e.source, e.locator, e.hash, e.direction]);
  const verified = new Set<string>();
  const positions = new Map(next.entries.map((e, i) => [key(e), i]));
  signal?.throwIfAborted();
  await port.verify(scope);
  signal?.throwIfAborted();
  for await (const { raw, source, locator, direction } of items) {
    signal?.throwIfAborted();
    validateOrigin({ source, locator, direction });
    const copy = Uint8Array.from(raw);
    const hash = checksum(copy);
    const entry: Entry = {
      hash,
      source,
      locator,
      direction,
      size: copy.length,
    };
    const position = positions.get(key(entry));
    await port.verify(scope);
    signal?.throwIfAborted();
    if (port.read && known.has(hash) && !verified.has(hash)) {
      const stored = await port.read(hash);
      signal?.throwIfAborted();
      await port.verify(scope);
      signal?.throwIfAborted();
      if (stored && checksum(stored) === hash) verified.add(hash);
      else known.delete(hash);
    }
    if (
      position !== undefined &&
      next.entries[position].metadata &&
      known.has(hash)
    )
      continue;
    signal?.throwIfAborted();
    entry.metadata = known.get(hash);
    if (!entry.metadata) {
      try {
        await port.preserve(hash, copy.slice());
      } catch {
        entry.problem = 'storage';
      }
      signal?.throwIfAborted();
      if (!entry.problem && port.read) {
        await port.verify(scope);
        signal?.throwIfAborted();
        const stored = await port.read(hash);
        signal?.throwIfAborted();
        if (!stored || checksum(stored) !== hash) entry.problem = 'storage';
        else verified.add(hash);
      }
      if (!entry.problem) {
        try {
          entry.metadata = (await inspectEml(copy)).metadata;
          known.set(hash, entry.metadata);
        } catch {
          entry.problem = 'parse';
        }
      }
    }
    signal?.throwIfAborted();
    const index = position ?? next.entries.length;
    next.entries[index] = entry;
    positions.set(key(entry), index);
    await port.verify(scope);
    signal?.throwIfAborted();
    // Entries are replaced, never edited. Keep the acknowledged array separate
    // even when an adapter retains its snapshot until a later flush.
    await port.checkpoint({ ...next, entries: next.entries.slice() });
    signal?.throwIfAborted();
  }
  return next;
}

function attention(metadata: EmlMetadata): boolean {
  return (
    metadata.missing.length > 0 ||
    metadata.parts.some(
      (p) => p.review || (p.enclosed && attention(p.enclosed)),
    )
  );
}

export function reconcileMail(
  manifest: MailManifest,
  exceptions: readonly string[] = [],
) {
  const uncertain = new Set<string>();
  const identities = new Map<string, Set<string>>();
  const origins = new Map<string, Set<string>>();
  const seen = new Set<string>();
  const messages: HistoryMessage[] = [];
  for (const e of manifest.entries) {
    validateOrigin(e);
    const m = e.metadata;
    for (const id of [
      'bytes:' + e.hash,
      'origin:' + JSON.stringify([e.source, e.locator]),
      ...(m?.messageId ? ['id:' + m.messageId] : []),
    ]) {
      const variants = identities.get(id) ?? new Set<string>();
      variants.add(e.hash + e.direction);
      identities.set(id, variants);
      const ids = origins.get(e.hash) ?? new Set<string>();
      ids.add(id);
      origins.set(e.hash, ids);
    }
  }
  const conflicts = (hash: string) =>
    [...(origins.get(hash) ?? [])].some(
      (id) => (identities.get(id)?.size ?? 0) > 1,
    );
  for (const e of manifest.entries) {
    const m = e.metadata;
    if (!m) continue;
    if (conflicts(e.hash) || attention(m)) {
      // An unresolved bill or sent copy can veto a sender rule, but is
      // never counted as a verified message or an established reply.
      for (const address of e.direction === 'sent'
        ? [...m.to, ...m.cc, ...m.bcc]
        : [m.from]) {
        if (mailAddress(address)) uncertain.add(mailAddress(address));
      }
      continue;
    }
    if (!seen.has(e.hash)) {
      messages.push({
        ...m,
        to: [...m.to, ...m.cc, ...m.bcc],
        id: e.hash,
        date: m.date ?? '',
        direction: e.direction,
        hasAttachments: m.parts.length > 0,
      });
      seen.add(e.hash);
    }
  }
  for (const message of messages)
    if (message.direction === 'inbound' && uncertain.has(message.from))
      message.addressConflict = true;
  const review = reviewMailHistory(messages, exceptions);
  const candidates = new Map(
    review.flatMap((row) =>
      row.candidates.map((id) => [id, row.category] as const),
    ),
  );
  const unresolved = new Set(
    review
      .filter((row) => row.category === 'unclear')
      .flatMap((row) => row.exceptions),
  );
  const totals = new Map<
    string,
    {
      source: MailOrigin['source'];
      year: string;
      direction: MailOrigin['direction'];
      found: number;
      balance: MailOccurrenceBalance;
      unique: number;
      duplicates: number;
      conflicts: number;
      errors: number;
      attachments: number;
      bytes: number;
      missing: number;
      promotions: number;
      spam: number;
      advertising: number;
      relevant: number;
      unassigned: number;
      pending: number;
    }
  >();
  const queue: Entry[] = [];
  seen.clear();
  for (const e of manifest.entries) {
    const { source, direction, metadata: m } = e;
    const year =
      m?.date && /^\d{4}-/u.test(m.date) ? m.date.slice(0, 4) : 'unknown';
    const group = [source, direction, year].join('.');
    const row = totals.get(group) ?? {
      source,
      direction,
      year,
      found: 0,
      balance: {
        new: 0,
        exactDuplicates: 0,
        conflicts: 0,
        unreadable: 0,
        outstanding: 0,
      },
      unique: 0,
      duplicates: 0,
      conflicts: 0,
      errors: 0,
      attachments: 0,
      bytes: 0,
      missing: 0,
      promotions: 0,
      spam: 0,
      advertising: 0,
      relevant: 0,
      unassigned: 0,
      pending: 0,
    };
    totals.set(group, row);
    row.found++;
    row.bytes += e.size;
    if (!m) {
      row.errors++;
      if (e.problem === 'parse') row.balance.unreadable++;
      else row.balance.outstanding++;
      queue.push(e);
      continue;
    }
    row.attachments += m.parts.length;
    if (m.missing.length) row.missing++;
    const duplicate = seen.has(e.hash);
    seen.add(e.hash);
    if (conflicts(e.hash)) {
      row.conflicts++;
      row.balance.conflicts++;
      queue.push(e);
      continue;
    }
    if (duplicate) row.duplicates++;
    else row.unique++;
    if (attention(m)) {
      row.pending++;
      row.balance.outstanding++;
      queue.push(e);
      continue;
    }
    if (duplicate) row.balance.exactDuplicates++;
    else row.balance.new++;
    const category = candidates.get(e.hash);
    if (category) row.promotions++;
    if (category === 'spam') row.spam++;
    else if (category === 'advertising') row.advertising++;
    else if (category || unresolved.has(e.hash)) row.unassigned++;
    else row.relevant++;
  }
  return { totals: [...totals.values()], review, queue };
}

// Aggregate only. The review queue and the raw manifest contain private identifiers.
// Size refers to distinct EML payloads, excluding indexes and backup overhead.
export function mailDryRunReport(
  manifest: MailManifest,
  exceptions: readonly string[] = [],
) {
  const { totals, queue } = reconcileMail(manifest, exceptions);
  const payloads = new Map<string, number>();
  const attachments = new Set<string>();
  for (const entry of manifest.entries) {
    payloads.set(entry.hash, entry.size);
    for (const part of entry.metadata?.parts ?? []) attachments.add(part.hash);
  }
  return {
    totals,
    found: manifest.entries.length,
    distinctPayloads: payloads.size,
    payloadBytes: [...payloads.values()].reduce((sum, size) => sum + size, 0),
    distinctTopLevelAttachments: attachments.size,
    unresolvedOrigins: queue.length,
    countsMatch:
      totals.every(
        (row) =>
          row.found ===
            row.balance.new +
              row.balance.exactDuplicates +
              row.balance.conflicts +
              row.balance.unreadable +
              row.balance.outstanding &&
          row.found ===
            row.unique + row.duplicates + row.conflicts + row.errors &&
          row.found ===
            row.spam +
              row.advertising +
              row.relevant +
              row.unassigned +
              row.pending +
              row.conflicts +
              row.errors,
      ) &&
      totals.reduce((sum, row) => sum + row.found, 0) ===
        manifest.entries.length,
  };
}
