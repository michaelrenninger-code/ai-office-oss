import {
  balance,
  report,
  checklist,
  compare,
  type Entry,
} from './office-fall-ledger.js';
import { validDay } from './office-fall-time.js';
import type { CaseRow } from './office-fall-profile.js';
export type Selection = {
  profile: string;
  account: string;
  subject: string;
  purpose: string;
  from: string;
  cutoff: string;
  scenario: string;
  period: string;
  source?: string;
  search?: string;
  order?: string;
  line?: string;
};
export function caseReport(rows: CaseRow[], q: Selection, now: number) {
  if (
    !validDay(q.from) ||
    !validDay(q.cutoff) ||
    q.from > q.cutoff ||
    !Number.isFinite(now)
  )
    throw new RangeError('Zeitraum');
  const available = rows.filter(
    (r) =>
      r.profile === q.profile &&
      r.account === q.account &&
      r.subject === q.subject &&
      r.purpose === q.purpose &&
      r.expires > now &&
      r.day <= q.cutoff,
  );
  const history = available
    .filter(
      (r) =>
        r.day >= q.from &&
        (!q.source || q.source === r.source) &&
        (!q.search ||
          [r.hint, r.section, r.type, r.source].some((t) =>
            t?.toLowerCase().includes(q.search!.toLowerCase()),
          )),
    )
    .sort((a, b) => a.day.localeCompare(b.day));
  const needs = checklist(
    q.subject,
    available.flatMap((r) => r.required),
    { rows: available.filter((r) => !r.evidenceIssue), gaps: [] },
  );
  const positions = history.flatMap((r) =>
    !r.evidenceIssue &&
    r.position &&
    (!r.finance ||
      (r.finance.scenario === q.scenario &&
        r.finance.kind === 'invoice' &&
        r.finance.assigned === '1' &&
        r.finance.reference &&
        r.finance.period === q.period)) &&
    (!q.order || q.order === r.position.order) &&
    (!q.line || q.line === r.position.line)
      ? [{ ...r.position, id: r.position.document }]
      : [],
  );
  const first = positions[0];
  if (
    first &&
    positions.some(
      (p) =>
        p.order !== first.order ||
        p.line !== first.line ||
        p.ordered !== first.ordered ||
        p.unit !== first.unit,
    )
  )
    throw new RangeError('Position wählen');
  const order = first
    ? {
        order: first.order,
        line: first.line,
        unit: first.unit,
        quantity: first.ordered,
      }
    : undefined;
  const totals = order ? balance(order, positions) : undefined;
  const entries: Entry[] = [];
  for (const r of history) {
    const p = r.position,
      m = r.finance;
    if (
      !p ||
      !m ||
      m.scenario !== q.scenario ||
      (q.order && p.order !== q.order)
    )
      continue;
    const periods = new Set(
      available.flatMap((a) =>
        a.finance &&
        a.finance.scenario === q.scenario &&
        a.finance.currency === m.currency &&
        a.finance.priceBasis === m.priceBasis &&
        a.position?.unit === p.unit &&
        a.finance.from <= r.day &&
        a.finance.until >= r.day
          ? [a.finance.period]
          : [],
      ),
    );
    if (periods.size !== 1 || !periods.has(m.period))
      throw new RangeError('Preisperiode prüfen');
    entries.push(caseEntry(r, p, m));
  }
  function group(period: string) {
    const e = entries.find((x) => x.period === period);
    if (!e) return;
    if (
      entries.some(
        (x) =>
          x.period === period &&
          (x.currency !== e.currency ||
            x.priceBasis !== e.priceBasis ||
            x.unit !== e.unit),
      )
    )
      throw new RangeError('Einheit oder Währung prüfen');
    return report(
      {
        profile: q.profile,
        account: q.account,
        from: q.from,
        cutoff: q.cutoff,
        scenario: q.scenario,
        period,
        currency: e.currency,
        priceBasis: e.priceBasis,
        unit: e.unit,
      },
      entries,
    );
  }
  const summary = group(q.period);
  const comparisons = summary
    ? [...new Set(entries.map((e) => e.period))].flatMap((period) => {
        const other = group(period);
        return other &&
          period !== q.period &&
          other.filter.currency === summary.filter.currency &&
          other.filter.priceBasis === summary.filter.priceBasis
          ? [compare(summary, other)]
          : [];
      })
    : [];
  return {
    filter: { ...q },
    history,
    needs,
    order,
    positions,
    totals,
    summary,
    comparisons,
  };
}

export function caseEntry(
  r: CaseRow,
  p: NonNullable<CaseRow['position']>,
  m: NonNullable<CaseRow['finance']>,
): Entry {
  return {
    profile: r.profile,
    account: r.account,
    id: p.document,
    line: p.line,
    quantity: p.quantity,
    unit: p.unit,
    version: r.version,
    day: r.day,
    currency: m.currency,
    priceBasis: m.priceBasis,
    scenario: m.scenario,
    period: m.period,
    minor: m.minor ?? null,
    reference: m.reference,
    ...(r.copyDigest && r.source.startsWith('archive:')
      ? { copyDigest: r.copyDigest, copySource: r.source }
      : {}),
    kind: m.kind,
    ...(m.creditor && { creditor: m.creditor }),
    ...(m.receivableId
      ? {
          receivableId: m.receivableId,
          disputed: m.disputed === '1',
          dueDay: m.dueDay,
        }
      : {}),
    assigned: !r.evidenceIssue && m.assigned === '1',
    truck: m.truck,
    overlap: m.overlap,
  };
}
