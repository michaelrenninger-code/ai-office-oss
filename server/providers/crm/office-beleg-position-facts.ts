import { isDeepStrictEqual } from 'node:util';
import { validDay } from './office-fall-time.js';
import { orderText } from './office-beleg-extract.js';

type PositionPointer = {
  documentId: string;
  version: string;
  digest: string;
  positionId: string;
};
export type PositionLocation = {
  page: number;
  line: number;
  column: number;
  raw: string;
};

export type PositionFact = {
  lineId: string;
  kind: 'Rechnung' | 'Lieferung';
  quantity: number;
  unit: string;
  documentId: string;
  version: string;
  location: string;
  // Trusted source assignment. Older single-version facts keep their
  // document-level citation. A replacement needs the exact prior position.
  source?: {
    orderId: string;
    digest: string;
    positionId: string;
    fields: {
      quantity: PositionLocation;
      unit: PositionLocation;
      day?: PositionLocation;
    };
    replaces?: PositionPointer;
  };
};
type Original = {
  id: string;
  version: string;
  orderId: string;
  digest: string;
  messageId: string;
  mime: string;
  base64: string;
  unreadablePages?: number[];
};
export type VisibleFact = PositionFact & { messageId: string };

function isLocation(
  location: PositionLocation | undefined,
): location is PositionLocation {
  return (
    !!location &&
    [location.page, location.line, location.column].every(
      (part) => Number.isSafeInteger(part) && part > 0,
    ) &&
    typeof location.raw === 'string'
  );
}

export function matchesPositionCells(
  text: string,
  positionId: string,
  first: PositionLocation | undefined,
  second: PositionLocation | undefined,
  ...additional: PositionLocation[]
) {
  if (!isLocation(first) || !isLocation(second)) return false;
  const citations = [first, second, ...additional];
  if (
    citations.some(
      (cell) =>
        !isLocation(cell) ||
        cell.page !== first.page ||
        cell.line !== first.line ||
        cell.column === 1,
    ) ||
    new Set(citations.map(({ column }) => column)).size !== citations.length
  )
    return false;
  const page = text.split('\f')[first.page - 1];
  const row = page?.replace(/\r\n?/g, '\n').split('\n')[first.line - 1];
  const cells = row?.trim().split(/[ \t]+/u);
  return (
    !!cells &&
    cells[0] === positionId &&
    citations.every((cell) => cells[cell.column - 1] === cell.raw)
  );
}

async function locate(
  fact: PositionFact,
  orderId: string,
  originals: readonly Original[],
  readOriginal: (original: Original) => Promise<string>,
  requireDay: boolean,
) {
  const versions = originals.filter(
    (file) =>
      file.id === fact.documentId &&
      file.version === fact.version &&
      file.orderId === orderId,
  );
  if (versions.length !== 1 || versions[0].unreadablePages?.length) return;
  const [original] = versions;
  if (
    ![fact.location, fact.version, fact.unit].every(
      (value) => typeof value === 'string' && value.trim(),
    )
  )
    return;
  if (
    !Number.isFinite(fact.quantity) ||
    fact.quantity <= 0 ||
    (!requireDay &&
      fact.kind === 'Lieferung' &&
      !Number.isSafeInteger(fact.quantity))
  )
    return;
  if (fact.source === undefined) return requireDay ? undefined : original;
  const source = fact.source;
  if (
    !source ||
    source.orderId !== orderId ||
    source.digest !== original.digest ||
    typeof source.positionId !== 'string' ||
    !source.positionId.trim()
  )
    return;
  const quantity = source.fields?.quantity;
  const unit = source.fields?.unit;
  const day = source.fields?.day;
  const quantityFormat =
    requireDay || fact.kind === 'Rechnung'
      ? /^\d+(?:\.\d+)?$/
      : /^\d+(?:\.0+)?$/;
  if (
    !quantity ||
    !unit ||
    !quantityFormat.test(quantity.raw) ||
    Number(quantity.raw) !== fact.quantity ||
    unit.raw !== fact.unit ||
    (requireDay && (!day || !validDay(day.raw))) ||
    !matchesPositionCells(
      await readOriginal(original),
      source.positionId,
      quantity,
      unit,
      ...(day ? [day] : []),
    )
  )
    return;

  return original;
}

function resolvePosition(versions: readonly VisibleFact[]) {
  const byVersion = new Map<string, VisibleFact>();
  for (const fact of versions) {
    const existing = byVersion.get(fact.version);
    if (existing && !isDeepStrictEqual(existing, fact)) return;
    byVersion.set(fact.version, fact);
  }
  const replaced = new Set<string>();
  let roots = 0;
  for (const fact of byVersion.values()) {
    const previous = fact.source?.replaces;
    if (previous === undefined) {
      roots++;
      continue;
    }
    const original = previous && byVersion.get(previous.version);
    if (
      !original?.source ||
      original === fact ||
      previous.documentId !== fact.documentId ||
      previous.positionId !== fact.source?.positionId ||
      previous.digest !== original.source.digest ||
      replaced.has(original.version)
    )
      return;
    replaced.add(original.version);
  }
  if (roots !== 1) return;
  const heads = [...byVersion.values()].filter(
    (fact) => !replaced.has(fact.version),
  );
  if (heads.length !== 1) return;
  // One root and head are insufficient if another component is a cycle.
  let current: VisibleFact | undefined = heads[0];
  const visited = new Set<string>();
  while (current?.source?.replaces && !visited.has(current.version)) {
    visited.add(current.version);
    current = byVersion.get(current.source.replaces.version);
  }
  if (
    !current ||
    visited.has(current.version) ||
    visited.size + 1 !== byVersion.size
  )
    return;
  return heads[0];
}

function resolvePositions(
  facts: readonly VisibleFact[],
  originals: readonly Original[],
) {
  const documents = new Map<string, Set<string>>();
  const groups = new Map<string, VisibleFact[]>();
  for (const fact of facts) {
    const versions = documents.get(fact.documentId) ?? new Set<string>();
    versions.add(fact.version);
    documents.set(fact.documentId, versions);
    const key = JSON.stringify([
      fact.documentId,
      fact.source?.positionId ?? fact.location,
    ]);
    const group = groups.get(key) ?? [];
    group.push(fact);
    groups.set(key, group);
  }
  const delivered: VisibleFact[] = [];
  const counted = new Map<string, VisibleFact>();
  for (const group of groups.values()) {
    const head = resolvePosition(group);
    if (!head) return;
    const versions = documents.get(head.documentId)!;
    const originalsForDocument = originals.filter(
      (file) => file.id === head.documentId,
    );
    if (
      originalsForDocument.some((file) => !versions.has(file.version)) ||
      (versions.size > 1 &&
        (group.some((fact) => !fact.source) ||
          new Set(group.map((fact) => fact.version)).size !== versions.size))
    )
      return;
    const evidence = originalsForDocument.find(
      (file) => file.version === head.version,
    );
    if (!evidence) return;
    const copy = JSON.stringify([
      evidence.digest,
      head.source?.positionId ?? head.location,
    ]);
    const prior = counted.get(copy);
    if (prior) {
      if (
        prior.lineId !== head.lineId ||
        prior.quantity !== head.quantity ||
        prior.unit !== head.unit ||
        !isDeepStrictEqual(prior.source, head.source)
      )
        return;
      continue;
    }
    counted.set(copy, head);
    delivered.push(head);
  }
  return delivered;
}

export function readPositionOriginal() {
  const extracted = new Map<Original, Promise<string>>();
  return (file: Original) => {
    const existing = extracted.get(file);
    if (existing) return existing;
    const parsed = orderText(file.mime, Buffer.from(file.base64, 'base64'));
    extracted.set(file, parsed);
    return parsed;
  };
}

/** Resolve only already authorized rows and digest-checked originals. */
export async function resolvePositionFacts(
  facts: readonly PositionFact[],
  rows: readonly { lineId: string; orderId: string }[],
  originals: readonly Original[],
  fields: readonly string[],
  readOriginal = readPositionOriginal(),
  reviewKind?: PositionFact['kind'],
) {
  const visible: VisibleFact[] = [];
  const assignments = new Map<string, string>();
  const blocked = new Set<string>();
  const rowIds = new Set(rows.map((row) => row.lineId));
  for (const lineId of rowIds) {
    const matches = rows.filter((row) => row.lineId === lineId);
    const lineFacts = facts.filter(
      (fact) =>
        fact.lineId === lineId &&
        fields.includes(fact.kind) &&
        (!reviewKind || fact.kind === reviewKind),
    );
    if (!lineFacts.length) continue;
    const positions: VisibleFact[] = [];
    for (const fact of lineFacts) {
      const file =
        matches.length === 1 &&
        (await locate(
          fact,
          matches[0].orderId,
          originals,
          readOriginal,
          reviewKind !== undefined,
        ));
      if (!file) {
        if (reviewKind || fact.kind === 'Lieferung') blocked.add(lineId);
        continue;
      }
      const scoped = { ...fact, messageId: file.messageId };
      if (!reviewKind && fact.kind !== 'Lieferung') {
        visible.push(scoped);
        continue;
      }
      const position = fact.source?.positionId ?? fact.location;
      const identities = [
        ['id', file.id],
        ['digest', file.digest],
      ];
      for (const identity of identities) {
        const key = JSON.stringify([file.orderId, identity, position]);
        const assigned = assignments.get(key);
        if (assigned !== undefined && assigned !== lineId) {
          blocked.add(assigned);
          blocked.add(lineId);
        }
        assignments.set(key, lineId);
      }
      positions.push(scoped);
    }
    if (!blocked.has(lineId)) {
      const resolved = resolvePositions(
        positions,
        originals.filter((file) => file.orderId === matches[0].orderId),
      );
      if (resolved) visible.push(...resolved);
      else blocked.add(lineId);
    }
  }
  return {
    facts: visible.filter(
      (fact) =>
        (!reviewKind && fact.kind !== 'Lieferung') || !blocked.has(fact.lineId),
    ),
    blocked,
  };
}
