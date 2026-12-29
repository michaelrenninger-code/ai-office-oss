import { validDay } from '../../../server/providers/crm/office-fall-time.js';
import type { OutcomeEvidenceReference } from './office-business-outcome-values.js';
import {
  isObject,
  readEvidenceSource,
  type Value,
} from './office-evidence-source.js';

type CalloffKind = 'Lieferung' | 'Rechnung' | 'Avis';
type Line = {
  position: string;
  amount: string;
  unit: string;
  day: string;
};

export type OriginalDocumentExcerpt = {
  id: string;
  version: string;
} & (
  | {
      type: 'document';
      original: string;
      kind?: CalloffKind;
      received?: string;
      lines?: Line[];
    }
  | {
      type: 'certificate';
      row: NonNullable<OutcomeEvidenceReference['row']>;
    }
);

function calloffLines(original: string): Line[] | undefined {
  const lines: Line[] = [];
  for (const raw of original.trimEnd().split(/\r?\n/u)) {
    const cells = raw.trim().split(/[ \t]+/u);
    const [position, amount, unit, day] = cells;
    if (
      cells.length !== 4 ||
      !position ||
      !/^\d+(?:\.\d+)?$/u.test(amount) ||
      !unit ||
      !validDay(day)
    )
      return;
    lines.push({ position, amount, unit, day });
  }
  return lines;
}

function documentExcerpt(
  documents: Value[],
  reference: OutcomeEvidenceReference,
) {
  const { id, version, row } = reference;
  const matches = documents.filter(
    (document) =>
      isObject(document) && document.id === id && document.version === version,
  );
  const document = matches[0];
  if (matches.length !== 1 || !isObject(document)) return;
  const title = id + ' · ' + version;
  if (!row) {
    if (typeof document.original !== 'string') return;
    const kind =
      document.kind === 'Lieferung' ||
      document.kind === 'Rechnung' ||
      document.kind === 'Avis'
        ? document.kind
        : undefined;
    const received =
      typeof document.received === 'string' &&
      Number.isFinite(Date.parse(document.received))
        ? document.received
        : undefined;
    return {
      title,
      kind: 'document' as const,
      excerpt: {
        type: 'document',
        id,
        version,
        original: document.original,
        kind,
        received,
        lines: kind ? calloffLines(document.original) : undefined,
      } satisfies OriginalDocumentExcerpt,
    };
  }
  if (
    document.reference !== row.documentReference ||
    !Array.isArray(document.rows)
  )
    return;
  const exact = document.rows.filter(
    (entry) =>
      isObject(entry) &&
      entry.reference === row.rowReference &&
      entry.location === row.location &&
      entry.position === row.position &&
      entry.article === row.article &&
      entry.batch === row.batch,
  );
  if (exact.length !== 1) return;
  return {
    title: title + ' · ' + row.location,
    kind: 'certificate' as const,
    excerpt: {
      type: 'certificate',
      id,
      version,
      row,
    } satisfies OriginalDocumentExcerpt,
  };
}

export function evidenceDocumentReader(source: string, _language: string) {
  const documents = readEvidenceSource(source)?.documents;
  if (Array.isArray(documents)) {
    return (reference: OutcomeEvidenceReference) =>
      documentExcerpt(documents, reference);
  }
}
