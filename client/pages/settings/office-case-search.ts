import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';

const keys = ['contact', 'day', 'type', 'due'] as const;
export type CaseFilters = Partial<Record<(typeof keys)[number], string>>;

function normalize(value: string) {
  return value.trim().normalize('NFC').toLowerCase();
}

// Input is the authorized history from caseDay. Keep the complete ledger intact.
// Unverified content must not leak via suggestions or the presence of a hit.
export function caseSearch(
  history: CaseRow[],
  query: string,
  filters: CaseFilters,
  hitIds?: ReadonlySet<string>,
) {
  const search = normalize(query);
  const values: Record<keyof CaseFilters, Set<string>> = {
    contact: new Set(),
    day: new Set(),
    type: new Set(),
    due: new Set(),
  };
  const hits = new Set<CaseRow>();
  for (const row of history) {
    const details: CaseFilters = {
      type: row.type,
      day: row.day,
      contact: row.evidenceIssue ? undefined : row.correspondent,
      due: row.evidenceIssue
        ? undefined
        : (row.deadline?.day ?? row.finance?.dueDay),
    };
    for (const key of keys) {
      const value = details[key];
      if (value) values[key].add(value);
    }
    if (keys.some((key) => filters[key] && filters[key] !== details[key]))
      continue;
    const terms = [
      row.subject,
      row.purpose,
      row.proof?.name,
      row.id,
      row.source,
      row.type,
      row.section,
      row.version,
      row.day,
      row.position?.document,
      row.position?.line,
    ];
    if (!row.evidenceIssue)
      terms.push(
        row.hint,
        row.correspondent,
        row.participantRole,
        row.deadline?.id,
        details.due,
        row.finance?.reference,
        row.finance?.creditor,
        row.finance?.reminderStage,
        row.finance?.consequenceQuote,
        row.finance?.receivableId,
      );
    if (
      !search ||
      (hitIds?.has(row.id) &&
        !row.evidenceIssue &&
        row.proof &&
        row.copyDigest) ||
      terms.some(
        (value) => value != null && normalize(String(value)).includes(search),
      )
    )
      hits.add(row);
  }
  return {
    choices: {
      contact: [...values.contact].sort(),
      day: [...values.day].sort(),
      type: [...values.type].sort(),
      due: [...values.due].sort(),
    },
    matches: (row: CaseRow) => hits.has(row),
  };
}
