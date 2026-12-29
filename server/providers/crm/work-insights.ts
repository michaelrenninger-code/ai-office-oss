import { hasCode } from './acquisition-reports.js';
import type { TimelineEvent } from './acquisition-timeline.js';
type Rule = Record<string, string[]>;
export const workRules: Record<string, Record<string, Rule>> = {
  tasks: {
    workUrgent: { status: ['open'], priority: ['p1'] },
    workRevisit: { status: ['open'], followUp: ['revisit'] },
    workOpen: { status: ['open'] },
    workDone: { status: ['completed'] },
    workCancelled: { status: ['cancelled'] },
  },
  opportunities: {
    workAssess: { stage: ['contact', 'qualification', 'validation'] },
    workOffer: { stage: ['proposal', 'negotiation', 'contract'] },
    workPaused: { stage: ['paused'] },
    workWon: { stage: ['won'] },
    workLost: { stage: ['lost'] },
  },
  leads: {
    workNew: { status: ['new'] },
    workActive: { status: ['working'] },
    workLater: { status: ['nurturing'] },
    workConverted: { status: ['converted'] },
    workInvalid: { status: ['invalid'] },
  },
  approvals: {
    workPending: { status: ['pending'] },
    workDraft: { status: ['draft'] },
    workApproved: { status: ['approved'] },
    workRejected: { status: ['rejected', 'withdrawn'] },
  },
};
export function ruleFor(entity: string, key: string) {
  const rules = workRules[entity];
  return rules && Object.hasOwn(rules, key) ? rules[key] : undefined;
}
export function fits(row: Record<string, unknown>, rule: Rule) {
  return Object.entries(rule).every(([field, allowed]) =>
    allowed.includes(String(row[field])),
  );
}
export function workCounts(
  entity: string,
  rows: Record<string, unknown>[],
  readable: (key: string) => boolean = () => true,
) {
  const counts = new Map<string, number>();
  for (const [key, rule] of Object.entries(workRules[entity] ?? {})) {
    if (Object.keys(rule).every(readable))
      counts.set(key, rows.filter((row) => fits(row, rule)).length);
  }
  return counts;
}
export function eventReason(event: TimelineEvent) {
  if (hasCode(event, 'BOUNCE')) return 'eventBounce';
  if (
    ['DECLINE', 'BLOCKED', 'OPT_OUT', 'UNSUBSCRIBE'].some((k) =>
      hasCode(event, k),
    )
  )
    return 'eventStop';
  if (
    hasCode(event, 'AWAY') ||
    ['AUTO', 'Automatik', 'Abwesenheit'].includes(event.kind)
  )
    return 'eventAuto';
  if (['EIN', 'Persönlich'].includes(event.kind)) {
    if (
      event.proof === 'ORIGINAL' &&
      event.people.some((p) => p.role === 'VON')
    ) {
      if (hasCode(event, 'INTEREST')) return 'eventInterest';
      if (hasCode(event, 'QUESTION')) return 'eventQuestion';
    }
    return 'eventIn';
  }
  return ['AUS', 'Ausgang'].includes(event.kind) ? 'eventOut' : 'eventOther';
}
