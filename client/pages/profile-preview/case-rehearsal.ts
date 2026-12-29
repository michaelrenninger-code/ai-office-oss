import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { caseDay } from '../settings/office-case-day.js';
import { caseKey } from './case-questions.js';

export const caseTools = ['pr-index', 'pr-record', 'pr-find'] as const;
export type CaseTool = (typeof caseTools)[number];

// Filter before joining. A filename, contact or task label is never an ID.
// The caller supplies only the rows already visible under the current grant.
export function caseRehearsal(
  scope: CaseRow[],
  anchor: CaseRow,
  today: string,
  now: number,
  tool: CaseTool,
  selected: readonly string[],
) {
  const visible = scope.filter(
    (row) =>
      caseKey(row) === caseKey(anchor) &&
      row.binding?.views.includes(9) &&
      row.expires > now,
  );
  const { history, items, rowCounts } = caseDay(visible, today, true);
  const available = history.filter(
    (row) =>
      rowCounts.get(row.id) === 1 &&
      !row.evidenceIssue &&
      row.proof &&
      row.copyDigest &&
      row.source.startsWith('archive:'),
  );
  const current = available.find(
    (row) =>
      row.id === anchor.id &&
      row.source === anchor.source &&
      row.version === anchor.version &&
      row.copyDigest === anchor.copyDigest,
  );
  if (!current || !selected.includes(current.id) || !caseTools.includes(tool))
    return;
  const rows = available.filter((row) => selected.includes(row.id));
  if (rows.length !== selected.length) return;
  const review = new Set(
    items
      .filter((item) => item.status === 'review')
      .flatMap((item) => item.rows.map((row) => row.id)),
  );
  const document = (row: CaseRow) => row.position?.document ?? row.source;
  const versions = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = document(row);
    const list = versions.get(key) ?? new Set<string>();
    list.add(JSON.stringify([row.version, row.copyDigest]));
    versions.set(key, list);
  }
  if (tool === 'pr-index')
    rows.sort(
      (a, b) =>
        document(a).localeCompare(document(b)) ||
        a.day.localeCompare(b.day) ||
        a.version.localeCompare(b.version),
    );
  const entries = rows
    .filter((row) => tool !== 'pr-find' || document(row) === document(current))
    .map((row) => ({
      id: row.id,
      source: row.source,
      version: row.version,
      day: row.day,
      section: row.section,
      name: row.proof!.name,
      check: review.has(row.id) || versions.get(document(row))!.size > 1,
      ...(tool === 'pr-record' && {
        statement: row.statement,
        task: row.deadline?.id,
        role: row.correspondent ? row.participantRole : undefined,
      }),
    }));
  const source = JSON.stringify(entries);
  return {
    available,
    entries,
    source: source.length <= 4000 ? source : undefined,
  };
}
