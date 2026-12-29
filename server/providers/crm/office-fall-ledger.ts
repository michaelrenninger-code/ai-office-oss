import { validDay } from './office-fall-time.js';
type Quantity = { order: string; line: string; unit: string; quantity: number };
export function balance(
  order: Quantity,
  receipts: (Quantity & { id: string })[],
) {
  const seen = new Map<string, number>();
  if (
    !order.order ||
    !order.line ||
    !order.unit ||
    !Number.isSafeInteger(order.quantity) ||
    order.quantity < 0
  )
    throw new RangeError('Position');
  for (const r of receipts) {
    if (r.order !== order.order || r.line !== order.line) continue;
    if (
      !r.id ||
      r.unit !== order.unit ||
      !Number.isSafeInteger(r.quantity) ||
      r.quantity < 0 ||
      (seen.has(r.id) && seen.get(r.id) !== r.quantity)
    )
      throw new RangeError('Beleg');
    seen.set(r.id, r.quantity);
  }
  const billed = [...seen.values()].reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(billed)) throw new RangeError('Menge');
  return {
    billed,
    open: Math.max(0, order.quantity - billed),
    excess: Math.max(0, billed - order.quantity),
    sources: [...seen.keys()],
  };
}
type Basis = {
  profile: string;
  account: string;
  currency: string;
  unit: string;
  priceBasis: string;
  scenario: string;
  period: string;
};
type Filter = Basis & { from: string; cutoff: string };
export type Entry = Basis & {
  id: string;
  line: string;
  day: string;
  version: string;
  reference: string;
  copyDigest?: string;
  copySource?: string;
  minor: number | null;
  quantity: number;
  truck?: string;
  kind: 'invoice' | 'credit' | 'payment' | 'claim' | 'reminder';
  receivableId?: string;
  creditor?: string;
  disputed?: boolean;
  dueDay?: string;
  assigned: boolean;
  overlap?: string;
};
function sum(a: number, b: number) {
  if (!Number.isSafeInteger(a + b)) throw new RangeError('Summe');
  return a + b;
}
// Amounts in minor units and quantities in the smallest configured unit.
export function report(filter: Filter, entries: Entry[]) {
  const { from, cutoff, ...basis } = filter;
  if (
    !validDay(from) ||
    !validDay(cutoff) ||
    from > cutoff ||
    Object.values(basis).some((x) => !x.trim())
  )
    throw new RangeError('Auswahl');
  const citations = new Map<string, Map<string, Entry>>();
  const lines = new Map<string, Entry>(),
    trucks = new Set<string>(),
    overlaps = new Map<string, Set<string>>();
  for (const e of entries) {
    if (Object.entries(basis).some(([k, v]) => e[k as keyof Basis] !== v))
      continue;
    if (!validDay(e.day)) throw new RangeError('Datum');
    if (e.day < from || e.day > cutoff) continue;
    if (
      !e.id ||
      !e.line ||
      !e.version ||
      !Number.isSafeInteger(e.quantity) ||
      e.quantity < 0 ||
      (e.minor !== null && (!Number.isSafeInteger(e.minor) || e.minor < 0))
    )
      throw new RangeError('Betrag');
    const key = JSON.stringify([e.id, e.line]);
    const old = lines.get(key);
    // Different locations are interchangeable only after both attachments
    // have been verified byte for byte. Keep all citations for reopening.
    const sameCopy =
      old &&
      e.kind === 'invoice' &&
      e.copySource &&
      old.copySource &&
      e.reference &&
      old.reference &&
      e.copyDigest &&
      /^[a-f0-9]{64}$/u.test(e.copyDigest) &&
      old.copyDigest === e.copyDigest;
    if (
      old &&
      Object.keys({ ...old, ...e }).some(
        (k) =>
          !(sameCopy && (k === 'reference' || k === 'copySource')) &&
          old[k as keyof Entry] !== e[k as keyof Entry],
      )
    )
      throw new RangeError('Fassung klären');
    const refs = citations.get(key) ?? new Map<string, Entry>();
    refs.set(JSON.stringify([e.copySource, e.reference]), e);
    citations.set(key, refs);
    if (!old) lines.set(key, e);
    if (e.overlap) {
      const group = overlaps.get(e.overlap) ?? new Set<string>();
      group.add(e.id);
      overlaps.set(e.overlap, group);
    }
  }
  // A reminder is evidence about an existing item. Never post its amount
  // as a new claim, even when the source reference is missing.
  const groups = new Map<string, Entry[]>();
  for (const e of lines.values()) {
    if (!e.receivableId) continue;
    const records = groups.get(e.receivableId) ?? [];
    records.push(e);
    groups.set(e.receivableId, records);
  }
  const items = [...groups].map(([id, records]) => {
    const originals = records.filter(
      (e) => e.kind === 'invoice' || e.kind === 'claim',
    );
    const due = new Set(records.flatMap((e) => (e.dueDay ? [e.dueDay] : [])));
    const disputed = records.some((e) => e.disputed);
    // A changed demand could reflect a payment, fees or a different item.
    // Keep both citations and require reconciliation before showing a balance.
    const principal = originals[0]?.minor;
    const conflict =
      originals.length !== 1 ||
      new Set(
        records.flatMap((row) =>
          row.creditor ? [row.creditor.normalize('NFC')] : [],
        ),
      ).size > 1 ||
      records.some(
        (e) =>
          e.kind === 'reminder' && e.minor !== null && e.minor !== principal,
      ) ||
      due.size > 1 ||
      records.some(
        (e) =>
          !e.reference ||
          !e.assigned ||
          (e.minor === null && e.kind !== 'reminder') ||
          (e.overlap && (overlaps.get(e.overlap)?.size ?? 0) > 1),
      );
    const paid = records.reduce(
      (n, e) =>
        e.kind === 'payment' || e.kind === 'credit' ? sum(n, e.minor ?? 0) : n,
      0,
    );
    const remaining =
      conflict || principal == null ? null : sum(principal, -paid);
    return {
      id,
      disputed,
      conflict,
      remaining,
      dueDay:
        !conflict &&
        !disputed &&
        remaining !== null &&
        remaining > 0 &&
        due.size === 1
          ? [...due][0]
          : undefined,
      status: conflict
        ? 'unresolved'
        : disputed
          ? 'disputed'
          : remaining === 0
            ? 'paid'
            : remaining !== null && remaining > 0
              ? 'open'
              : 'unresolved',
      evidence: records
        .flatMap((e) => [
          ...citations.get(JSON.stringify([e.id, e.line]))!.values(),
        ])
        .map(({ id, line, version, kind, reference, copySource }) => ({
          ...(copySource ? { source: copySource } : {}),
          id,
          line,
          version,
          kind,
          reference,
        })),
    } as const;
  });
  const uncertain = new Set(
    items
      .filter((item) => item.status === 'unresolved' || item.disputed)
      .map((item) => item.id),
  );
  let total = 0,
    quantity = 0;
  const rows = [...lines.values()].map((e) => {
    const issue: 'missing' | 'unknown' | 'unassigned' | 'overlap' | null =
      (e.kind === 'reminder' && !e.receivableId) ||
      (e.receivableId && uncertain.has(e.receivableId))
        ? 'unassigned'
        : !e.reference
          ? 'missing'
          : e.minor === null && e.kind !== 'reminder'
            ? 'unknown'
            : !e.assigned
              ? 'unassigned'
              : e.overlap && (overlaps.get(e.overlap)?.size ?? 0) > 1
                ? 'overlap'
                : null;
    const signed =
      issue || e.minor === null || e.kind === 'reminder'
        ? null
        : e.kind === 'credit' || e.kind === 'payment'
          ? -e.minor
          : e.minor;
    if (signed !== null) {
      total = sum(total, signed);
      if (e.kind === 'invoice') {
        quantity = sum(quantity, e.quantity);
        if (e.truck) trucks.add(JSON.stringify([e.day, e.truck]));
      }
    }
    return { ...e, signed, issue };
  });
  return {
    filter: { ...filter },
    items,
    total,
    quantity,
    deliveries: trucks.size,
    rows,
    incomplete: rows.some((r) => r.issue),
  };
}
export function compare(
  left: ReturnType<typeof report>,
  right: ReturnType<typeof report>,
) {
  for (const k of [
    'profile',
    'account',
    'currency',
    'unit',
    'priceBasis',
    'scenario',
  ] as const)
    if (left.filter[k] !== right.filter[k]) throw new RangeError('Vergleich');
  return {
    left,
    right,
    difference:
      left.incomplete || right.incomplete
        ? null
        : sum(left.total, -right.total),
  };
}
type Scope = {
  profile: string;
  user: string;
  purpose: string;
  now: number;
  cutoff: string;
  sources: string[];
  selected: string[];
};
export type RecordRef = {
  id: string;
  profile: string;
  readers: string[];
  purpose: string;
  expires: number;
  revoked: boolean;
  day: string;
  source: string;
  version: string;
  section: string;
  subject: string;
  type: string;
};
export function timeline(scope: Scope, records: RecordRef[]) {
  if (
    !validDay(scope.cutoff) ||
    !scope.profile ||
    !scope.user ||
    !scope.purpose ||
    !Number.isFinite(scope.now)
  )
    throw new RangeError('Suchraum');
  const rows = records
    .filter(
      (r) =>
        scope.selected.includes(r.id) &&
        r.profile === scope.profile &&
        r.readers.includes(scope.user) &&
        r.purpose === scope.purpose &&
        r.expires > scope.now &&
        r.revoked === false &&
        validDay(r.day) &&
        r.day <= scope.cutoff &&
        scope.sources.includes(r.source) &&
        r.version &&
        r.section,
    )
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ id, source, version, section, day, type, subject }) => ({
      id,
      source,
      version,
      section,
      day,
      type,
      subject,
    }));
  return {
    rows,
    gaps: scope.selected.filter((id) => !rows.some((r) => r.id === id)),
  };
}
export function checklist(
  subject: string,
  required: string[],
  history: ReturnType<typeof timeline>,
) {
  const missing = [...new Set(required)].filter(
    (type) =>
      !history.rows.some((r) => r.subject === subject && r.type === type),
  );
  return {
    subject,
    missing,
    count: missing.length,
    tasks: missing.map((type) => ({
      key: JSON.stringify([subject, type]),
      subject,
      type,
    })),
  };
}
export function correction(
  history: ReturnType<typeof timeline>,
  id: string,
  subject: string,
  reason: string,
) {
  const matches = history.rows.filter((r) => r.id === id);
  if (matches.length !== 1 || !subject.trim() || !reason.trim()) return null;
  return { before: matches[0], subject, reason };
}
