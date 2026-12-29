import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { caseDay, dayKey } from '../settings/office-case-day.js';

const priority = {
  overdue: 0,
  today: 1,
  review: 2,
  upcoming: 3,
  missing: 4,
  undated: 5,
};
type Item = {
  key: string;
  subject: string;
  purpose: string;
  account?: string;
  label: string;
  status: keyof typeof priority;
  urgent?: boolean;
  due?: string;
  remaining: number | null;
  currency?: string;
};
export type CaseDestination = { group: string; sources: readonly string[] };
function sourceKey(row: CaseRow) {
  return JSON.stringify([
    row.id,
    row.profile,
    row.account,
    row.purpose,
    row.source,
    row.binding?.catalog,
    row.binding?.destination,
  ]);
}

// The display title may be corrected. All original sources must still
// resolve once, together, within the current authorized and filtered groups.
export function resolveCaseDestination(
  groups: ReadonlyMap<string, readonly CaseRow[]>,
  { sources }: CaseDestination,
) {
  const pending = new Set(sources);
  if (!pending.size || pending.size !== sources.length) return;
  const required = new Set(pending);
  let destination: string | undefined;
  for (const [group, rows] of groups) {
    for (const row of rows) {
      const source = sourceKey(row);
      if (!required.has(source)) continue;
      if (!pending.delete(source) || (destination && destination !== group))
        return;
      destination = group;
    }
  }
  return pending.size ? undefined : destination;
}

// Group before calculating. Two identical subject names, deadlines or invoice
// numbers in different accounts or purposes must never offset each other.
export function casePriorities(
  rows: readonly CaseRow[],
  profileId: string,
  clock: number,
) {
  const groups = new Map<string, CaseRow[]>();
  for (const row of rows) {
    if (
      row.profile !== profileId ||
      !row.binding?.views.includes(9) ||
      !(row.expires > clock)
    )
      continue;
    const key = JSON.stringify([row.account, row.subject, row.purpose]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const today = dayKey(new Date(clock));
  const items: Item[] = [];
  const destinations = new Map<string, CaseDestination>();
  for (const [group, scope] of groups) {
    const { subject, purpose, account } = scope[0];
    const base = {
      subject,
      purpose,
      ...(account === 'profile:' + profileId ? {} : { account }),
    };
    const day = caseDay(
      scope,
      today,
      scope.some((r) => r.finance),
    );
    for (const entry of day.items) {
      const { status, due, remaining, currency } = entry;
      if (status === 'done' || status === 'paid') continue;
      const key = JSON.stringify([group, 'entry', entry.key]);
      destinations.set(key, { group, sources: entry.rows.map(sourceKey) });
      items.push({
        ...base,
        key,
        label: entry.id,
        ...(entry.reason === 'urgentReview' && { urgent: true }),
        status,
        due,
        remaining,
        currency,
      });
    }
    for (const label of day.missing) {
      const key = JSON.stringify([group, 'missing', label]);
      destinations.set(key, { group, sources: day.history.map(sourceKey) });
      items.push({ ...base, key, label, status: 'missing', remaining: null });
    }
  }
  items.sort(
    (a, b) =>
      Number(!!b.urgent) - Number(!!a.urgent) ||
      priority[a.status] - priority[b.status] ||
      (a.due ?? '').localeCompare(b.due ?? '') ||
      a.key.localeCompare(b.key),
  );
  return { groups, items, destinations };
}
