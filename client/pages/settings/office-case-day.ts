import {
  checklist,
  report,
} from '../../../server/providers/crm/office-fall-ledger.js';
import { caseEntry } from '../../../server/providers/crm/office-fall-view.js';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';

export function dayKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function urgency(
  due: string | undefined,
  today: string,
): 'today' | 'overdue' | 'upcoming' | 'undated' {
  if (!due) return 'undated';
  if (due < today) return 'overdue';
  return due === today ? 'today' : 'upcoming';
}

// CasePanel supplies one authorized account, subject, purpose and view.
// Match the complete evidence chain before applying any display filters.
export function caseDay(scope: CaseRow[], today: string, prices: boolean) {
  const scoped = scope
    .filter((r) => r.day <= today && (prices || !r.finance))
    .sort((a, b) => a.day.localeCompare(b.day));
  // One binding can identify only one visible document. Show conflicting
  // copies for review without letting either satisfy a requirement.
  const rowCounts = new Map<string, number>();
  for (const row of scoped)
    rowCounts.set(row.id, (rowCounts.get(row.id) ?? 0) + 1);
  const history: CaseRow[] = scoped.map((row) =>
    rowCounts.get(row.id) === 1
      ? row
      : { ...row, evidenceIssue: 'ambiguous', copyDigest: undefined },
  );
  const verified = history.filter((row) => !row.evidenceIssue);
  const missing = checklist(
    history[0]?.subject ?? '',
    verified.flatMap((r) => r.required),
    { rows: verified, gaps: [] },
  ).missing;
  const groups = new Map<string, CaseRow[]>();
  const overlaps = new Map<string, Set<string>>();
  for (const row of history) {
    const f = row.finance;
    if (!f) {
      if (row.deadline || row.evidenceIssue) {
        const key = JSON.stringify([
          'deadline',
          row.deadline?.id ?? null,
          row.deadline?.id ? null : row.id,
          'case',
        ]);
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      continue;
    }
    if (f.overlap && row.position) {
      const documents = overlaps.get(f.overlap) ?? new Set<string>();
      documents.add(row.position.document);
      overlaps.set(f.overlap, documents);
    }
    const key = JSON.stringify([
      f.scenario,
      f.receivableId ?? null,
      f.receivableId ? null : row.id,
    ]);
    const rows = groups.get(key) ?? [];
    rows.push(row);
    groups.set(key, rows);
  }
  const items = [...groups]
    .map(([key, rows]) => {
      const f = rows[0].finance;
      if (!f) {
        const deadline = rows[0].deadline;
        const dates = new Set(rows.map((r) => r.deadline?.day));
        const disputed = rows.some((r) => r.deadline?.state === 'disputed');
        const conflict = dates.size > 1;
        const urgent = rows.some(
          (row) =>
            row.deadline &&
            (row.deadline.gap ||
              (row.deadline.origin && row.deadline.origin !== 'other') ||
              row.required.some((type) => missing.includes(type))),
        );
        const zoneConflict =
          new Set(rows.map((row) => row.deadline?.zone)).size > 1;
        const review =
          urgent ||
          zoneConflict ||
          conflict ||
          disputed ||
          !deadline?.id ||
          !deadline.day ||
          rows.some(
            (r) =>
              r.evidenceIssue ||
              !r.deadline?.state ||
              r.deadline.state !== deadline.state,
          );
        const done = !review && deadline?.state === 'done';
        const due = review || done ? undefined : deadline?.day;
        return {
          key,
          id: deadline?.id ?? rows[0].type,
          scenario: undefined,
          rows,
          status: review
            ? ('review' as const)
            : done
              ? ('done' as const)
              : urgency(due, today),
          reason: !review
            ? undefined
            : urgent || zoneConflict
              ? ('urgentReview' as const)
              : conflict
                ? ('conflict' as const)
                : disputed
                  ? ('disputed' as const)
                  : ('check' as const),
          due,
          remaining: null,
          currency: undefined,
        };
      }
      const id = f.receivableId ?? rows[0].position?.document ?? rows[0].id;
      const source = { key, id, scenario: f.scenario, rows };
      const entries = rows.flatMap((r) =>
        r.finance && r.position ? [caseEntry(r, r.position, r.finance)] : [],
      );
      const first = entries[0];
      const conflict =
        new Set(entries.flatMap((e) => (e.dueDay ? [e.dueDay] : []))).size > 1;
      const review = {
        ...source,
        status: 'review' as const,
        due: undefined,
        remaining: null,
        currency: f.currency,
        reason: conflict ? ('conflict' as const) : ('check' as const),
      };
      if (
        !first ||
        !f.receivableId ||
        entries.length !== rows.length ||
        rows.some((r) => {
          const m = r.finance!;
          return (
            r.evidenceIssue ||
            r.position?.order !== rows[0].position?.order ||
            r.position?.unit !== first.unit ||
            m.currency !== f.currency ||
            m.period !== f.period ||
            m.priceBasis !== f.priceBasis ||
            r.day < m.from ||
            r.day > m.until ||
            (m.overlap && (overlaps.get(m.overlap)?.size ?? 0) > 1)
          );
        })
      )
        return review;
      try {
        const {
          profile,
          account,
          scenario,
          currency,
          unit,
          period,
          priceBasis,
        } = first;
        const item = report(
          {
            profile,
            account,
            scenario,
            currency,
            unit,
            period,
            priceBasis,
            from: first.day,
            cutoff: today,
          },
          entries,
        ).items[0];
        if (!item || item.status === 'unresolved') return review;
        if (item.status === 'disputed')
          return { ...review, reason: 'disputed' as const };
        const due = item.status === 'open' ? item.dueDay : undefined;
        return {
          ...source,
          status:
            item.status === 'paid' ? ('paid' as const) : urgency(due, today),
          reason: undefined,
          due,
          remaining: item.remaining,
          currency,
        };
      } catch {
        // Incompatible versions or unsafe amounts require manual comparison.
        return review;
      }
    })
    .sort((a, b) => {
      const rank = {
        overdue: 0,
        today: 1,
        review: 2,
        upcoming: 3,
        undated: 4,
        paid: 5,
        done: 6,
      };
      return (
        rank[a.status] - rank[b.status] ||
        (a.due ?? '').localeCompare(b.due ?? '')
      );
    });
  return { history, missing, items, rowCounts };
}
