import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { caseDay } from '../settings/office-case-day.js';
import type { caseQuestionsText } from '../../locales/office-case-questions.js';

export const topics = [
  'history',
  'open',
  'documents',
  'deadlines',
  'locate',
  'invoices',
  'amounts',
  'contact',
  'participants',
  'writer',
  'changes',
  'mentioned',
] as const;
export type Question = {
  topic: (typeof topics)[number] | 'clarify';
  target?: string;
};
export function topicOf(
  value: string,
  t: ReturnType<typeof caseQuestionsText>,
): Question['topic'] {
  // Consume the entire request. Never silently drop a qualifier or a person.
  const normalize = (text: string) =>
    text
      .trim()
      .normalize('NFC')
      .replace(/[?.？。]$/u, '')
      .trimEnd()
      .replace(/\s+/gu, ' ')
      .toLowerCase();
  const query = normalize(value);
  const canonical = topics.find((key) => normalize(t(key)) === query);
  if (canonical) return canonical;
  if (query.length > 300) return 'clarify';
  const request = query
    .replace(/^(?:bitte |kannst du (?:mir )?(?:bitte )?sagen,? )/u, '')
    .replace(/ (?:in|aus|zu) (?:diesem vorgang|dieser akte)$/u, '')
    .replace(
      /^(?:zeig(?:e)? mir |liste mir |nenne mir )(?:bitte )?(?:die |den |alle )?/u,
      '',
    );
  if (
    /^(?:chronologie|verlauf|was ist (?:in (?:diesem vorgang|dieser akte) )?(?:bisher |bislang )?(?:passiert|geschehen)|wie war der bisherige verlauf)$/u.test(
      request,
    )
  )
    return 'history';
  if (
    /^(?:wo (?:ist|finde ich|liegt) (?:dieses|das) (?:schreiben|dokument)|fundstelle (?:des|dieses) schreibens|wo finde ich das original)$/u.test(
      request,
    )
  )
    return 'locate';
  if (
    /^(?:welche rechnung(?:en)? (?:gehört|gehören|passt|passen) zu (?:dieser|der) mahnung|rechnung(?:en)? zu (?:dieser|der) mahnung)$/u.test(
      request,
    )
  )
    return 'invoices';
  if (
    /^(?:(?:welche korrespondenz|welchen schriftverkehr) gibt es|(?:schriftverkehr|korrespondenz|nachrichten)) mit (?:dieser person|diesem kontakt)$/u.test(
      request,
    )
  )
    return 'contact';
  if (
    /^(?:beträge und währungen|welche beträge und währungen (?:sind belegt|stehen in den belegen))$/u.test(
      request,
    )
  )
    return 'amounts';
  if (request === 'was fehlt') return 'documents';
  if (request === 'wo steht das') return 'locate';
  if (request === 'welche rechnung gehört dazu') return 'invoices';
  const pending = request
    .replace(/^welche (.+) sind (?:noch )?(?:offen|ausstehend)$/u, '$1')
    .replace(/^was fehlt noch an /u, '')
    .replace(/^(?:noch )?(?:offene|ausstehende) /u, '');
  if (
    /^(?:welche (?:dokumente|unterlagen|belege) fehlen(?: noch)?|fehlende (?:dokumente|unterlagen|belege))$/u.test(
      request,
    )
  )
    return 'documents';
  if (pending !== request) {
    const parts = pending.split(' und ');
    const kinds = parts.map((part) =>
      /^(?:dokumente|unterlagen|belege)$/u.test(part)
        ? 'documents'
        : part === 'fristen'
          ? 'deadlines'
          : 'clarify',
    );
    if (kinds.length === 1) return kinds[0];
    if (
      kinds.length === 2 &&
      kinds.includes('documents') &&
      kinds.includes('deadlines')
    )
      return 'open';
  }
  return 'clarify';
}
export function caseKey(row: CaseRow) {
  return JSON.stringify([row.profile, row.account, row.subject, row.purpose]);
}
export function caseAnswer(
  rows: CaseRow[],
  key: string,
  today: string,
  now: number,
  question: Question,
) {
  const scoped = rows.filter(
    (row) =>
      caseKey(row) === key &&
      row.binding?.views.includes(9) &&
      row.expires > now &&
      row.day <= today,
  );
  const { history, missing, items, rowCounts } = caseDay(scoped, today, true);
  const { topic, target } = question;
  const verified = history.filter((row) => !row.evidenceIssue);
  const required = verified.filter((row) => row.required.length);
  const types = new Set(required.flatMap((row) => row.required));
  const fulfillment = verified.filter(
    (row) => row.required.length || types.has(row.type),
  );
  const writers = verified.filter(
    (row) =>
      row.correspondent &&
      row.hint?.trim() &&
      /^(?:absender|absenderin|sender|发件人)$/iu.test(
        row.participantRole?.trim() ?? '',
      ),
  );
  const options =
    topic === 'changes'
      ? [...new Set(verified.map((row) => row.day))]
          .slice(1)
          .map((day) => ({ id: day, name: day }))
      : topic === 'contact' || topic === 'writer'
        ? Array.from(
            new Set(
              (topic === 'writer' ? writers : verified).flatMap((row) =>
                row.correspondent ? [row.correspondent] : [],
              ),
            ),
          ).map((name) => ({ id: name, name }))
        : history
            .filter(
              (row) =>
                rowCounts.get(row.id) === 1 &&
                (topic === 'locate' ||
                  (topic === 'invoices' && row.finance?.kind === 'reminder')),
            )
            .map((row) => ({
              id: row.id,
              name: [
                row.day,
                row.type,
                row.proof?.name ?? row.position?.document ?? row.source,
                row.section,
              ].join(' · '),
            }));
  // Compare stated demands only. Payments and credits are separate evidence.
  const amounts = items
    .filter((item) => item.rows.some((row) => row.finance))
    .map((item) => {
      const demands = item.rows.flatMap((row) =>
        row.finance &&
        !row.evidenceIssue &&
        ['invoice', 'claim', 'reminder'].includes(row.finance.kind) &&
        row.finance.minor !== undefined
          ? [row.finance]
          : [],
      );
      const currencies = new Set(
        item.rows.flatMap((row) =>
          row.finance && !row.evidenceIssue ? [row.finance.currency] : [],
        ),
      );
      const differing =
        currencies.size > 1 ||
        new Set(demands.map((entry) => entry.minor)).size > 1;
      return {
        key: item.key,
        id: item.id,
        scenario: item.scenario,
        rows: item.rows,
        differing,
        review: item.status === 'review' || differing,
      };
    });
  // Never resolve an ambiguous source ID to the first matching document.
  const selected = options.some((option) => option.id === target);
  let sources: CaseRow[] = [];
  if (topic === 'history') sources = history;
  if (topic === 'participants')
    sources = verified.filter((row) => row.correspondent);
  if (selected) {
    if (topic === 'writer')
      sources = writers.filter((row) => row.correspondent === target);
    if (topic === 'locate') sources = history.filter((r) => r.id === target);
    if (topic === 'contact')
      sources = verified.filter((r) => r.correspondent === target);
    if (topic === 'invoices') {
      const group = items.find((item) =>
        item.rows.some(
          (row) => row.id === target && row.finance?.kind === 'reminder',
        ),
      );
      if (
        group &&
        group.status !== 'review' &&
        !amounts.some((item) => item.key === group.key && item.differing) &&
        group.rows.filter((row) => row.finance?.kind === 'invoice').length === 1
      )
        sources = group.rows.filter(
          (row) => row.id === target || row.finance?.kind === 'invoice',
        );
    }
  }
  // Compare only like-for-like dated records with an explicit shared identifier.
  const changes =
    topic === 'changes' && selected && target
      ? items.flatMap((item) => {
          if (
            item.rows.some(
              (row) =>
                row.evidenceIssue ||
                !(row.finance?.receivableId || row.deadline?.id),
            )
          )
            return [];
          const earlier = item.rows.filter((row) => row.day < target);
          const later = item.rows.filter((row) => row.day >= target);
          if (!earlier.length || !later.length) return [];
          const before = earlier.filter(
            (row) => row.day === earlier.at(-1)?.day,
          );
          const facts = (row: CaseRow) =>
            JSON.stringify(
              row.finance
                ? [
                    row.finance.kind,
                    row.finance.creditor,
                    row.finance.reminderStage,
                    row.finance.collection,
                    row.finance.consequenceQuote,
                    row.finance.minor,
                    row.finance.currency,
                    row.finance.dueDay,
                  ]
                : row.deadline,
            );
          const baseline = new Set(before.map(facts));
          if (
            baseline.size !== 1 ||
            later.every((row) => baseline.has(facts(row)))
          )
            return [];
          return [{ ...item, before, later }];
        })
      : [];
  const mentioned = items.filter((item) =>
    item.rows.some((row) => row.deadline?.day || row.finance?.dueDay),
  );
  return {
    changes,
    mentioned,
    options,
    amounts,
    selected,
    sources,
    required,
    fulfillment,
    gaps: missing.map((type) => ({
      type,
      sources: required.filter((row) => row.required.includes(type)),
    })),
    pending: items.filter(
      (item) =>
        item.status !== 'done' &&
        item.status !== 'paid' &&
        item.rows.some(
          (row) => row.deadline || row.finance?.dueDay || row.evidenceIssue,
        ),
    ),
  };
}
