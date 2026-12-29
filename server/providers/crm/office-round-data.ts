import { specimen } from './office-sales-fixture.js';
import {
  type ReturnTask,
  assessReturn,
  type ReturnEvent,
} from './office-return.js';
export const goals = [
  'Technische Frage zum Bauteil klären',
  'Vorstellungstermin vorschlagen',
];
export const labels = {
  suggestion: 'Heute empfohlen',
  review: 'Zur Prüfung',
  answered: 'Bereits beantwortet',
  blocked: 'Gesperrt',
};

export function example(id: number): ReturnEvent {
  const exact = id % 4 !== 2;
  return {
    source: {
      office: 'Muster',
      account: specimen(id).account,
      campaign: 'Winter',
      company: 'F-' + Math.ceil(id / 2),
      site: id % 2 ? 'Nord' : 'Süd',
      contact: 'K-' + id,
      tracking: 'T-' + id,
      original: 'M-' + id,
    },
    mail: 'R-' + id,
    day: exact ? '2027-01-08' : '',
    exact,
    evidence: exact
      ? 'Am 8. Januar 2027 bin ich zurück.'
      : 'Frühestens nächste Woche.',
    personalReply: id % 4 === 3,
    checks: {
      company: 'clear',
      contact: id % 4 === 0 ? 'blocked' : 'clear',
      campaign: 'clear',
      other: 'clear',
    },
  };
}

export type Plan = { goal: string; holiday: boolean; delay: number };
export function evaluate(
  id: number,
  plan: Plan,
  signal?: string,
  tasks: ReturnTask[] = [],
  access = { read: true, unique: true, followUp: true },
) {
  const event = example(id);
  if (signal === 'reply') event.personalReply = true;
  if (signal === 'block') event.checks.contact = 'blocked';
  const result = assessReturn(
    event.source,
    {
      goal: plan.goal,
      delay: plan.delay,
      holidays: plan.holiday ? ['2027-01-11'] : [],
    },
    event,
    access,
    tasks,
  );
  const state =
    result.state === 'suggestion' && result.due > '2027-01-11'
      ? 'future'
      : result.state;
  return { event, result, state, id } as const;
}

export const outcomes = {
  proposed: 'Besuch vorgeschlagen',
  agreed: 'Besuch vereinbart',
  visited: 'Besuch durchgeführt',
  technical: 'Fachgespräch geführt',
  inquiry: 'Konkrete Anfrage erhalten',
};
export type Outcome = keyof typeof outcomes;
export function nextOutcomes(goal: string, previous?: Outcome): Outcome[] {
  if (goal === goals[1]) {
    if (previous === 'proposed') return ['agreed'];
    if (previous === 'agreed') return ['visited'];
    return previous === undefined ? ['proposed'] : [];
  }
  if (goal === goals[0])
    return previous === 'technical'
      ? ['inquiry']
      : previous === undefined
        ? ['technical', 'inquiry']
        : [];
  return [];
}
