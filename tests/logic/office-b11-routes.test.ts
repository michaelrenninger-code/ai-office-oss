// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  graphIssue,
  officeStep,
  officeStepDefaults,
  simulateSteps,
} from '../../server/providers/crm/office-steps.js';
import { validStoredGraph } from '../../server/providers/crm/office-routing.js';

function node(type: string, instruction: string) {
  return officeStep.parse({
    ...officeStepDefaults(),
    id: randomUUID(),
    type,
    instruction,
    scope: ['Beleg', 'Wert'],
    agent: 'Review',
    action: 'Lesen',
  });
}

function branchFixture() {
  const agent = node('Agent', 'Quelle prüfen');
  const decision = node('Entscheidung', 'Trefferzahl');
  const none = node('Rückfrage', 'Nachweis fehlt');
  const one = node('Agent', 'Zuordnung prüfen');
  const many = node('Rückfrage', 'Mehrdeutige Zuordnung');
  const join = node('Regel', 'Zusammenführen');
  const target = node('Zielaktion', 'Ergebnis');
  agent.routes = { next: decision.id };
  decision.no = decision.many = 'Weiter';
  decision.routes = { yes: one.id, no: none.id, many: many.id };
  for (const branch of [none, one, many]) branch.routes = { next: join.id };
  join.routes = { next: target.id };
  return {
    steps: [agent, decision, none, one, many, join, target],
    decision,
    none,
    one,
    many,
    join,
    target,
  };
}
const facts = { matches: 1, elapsed: 0, signal: 'Keines' } as const;

it('selects one match path and consumes an answer only on the chosen branch', () => {
  const { steps } = branchFixture();
  expect(graphIssue(steps, 'workflow')).toBe('');
  expect(simulateSteps(steps, facts)).toBeUndefined();
  for (const [matches, prompt] of [
    [0, 'Nachweis fehlt'],
    [2, 'Mehrdeutige Zuordnung'],
  ] as const) {
    expect(simulateSteps(steps, { ...facts, matches })).toContain(prompt);
    expect(
      simulateSteps(steps, { ...facts, matches, signal: 'Fachliche Antwort' }),
    ).toBeUndefined();
  }
  expect(simulateSteps(steps)).toContain('Testdaten zur Entscheidung fehlen');
});

it('still requires a second answer if the chosen branch and the join both ask', () => {
  const { steps, join } = branchFixture();
  join.type = 'Rückfrage';
  expect(
    simulateSteps(steps, { ...facts, matches: 0, signal: 'Fachliche Antwort' }),
  ).toContain(join.instruction);
  expect(
    simulateSteps(steps, { ...facts, matches: 1, signal: 'Fachliche Antwort' }),
  ).toBeUndefined();
});

it.each([
  'unreachable',
  'dangling',
  'missing',
  'cycle',
  'unauthorized',
] as const)('rejects %s data even on the unselected path', (fault) => {
  const { steps, decision, none, one, many } = branchFixture();
  if (fault === 'unreachable') decision.routes!.no = one.id;
  if (fault === 'dangling') none.routes!.next = randomUUID();
  if (fault === 'missing') decision.routes!.many = undefined;
  if (fault === 'cycle') many.routes!.next = decision.id;
  if (fault === 'unauthorized') {
    none.type = 'Agent';
    none.action = 'Vorschlag';
  }
  expect(graphIssue(steps, 'workflow')).toBeTruthy();
  expect(simulateSteps(steps, facts)).toBeTruthy();
  expect(
    validStoredGraph({
      steps,
      kind: 'workflow',
      start: 'manual',
      goals: ['O1'],
    }),
  ).toBe(false);
});

it('checks a usable early signal after cumulative waits even when all other time intervals stop', () => {
  const agent = node('Agent', 'Start'),
    first = node('Warten', 'Erste Frist'),
    second = node('Warten', 'Zweite Frist'),
    last = node('Warten', 'Antwort'),
    target = node('Zielaktion', 'Ergebnis');
  agent.routes = { next: first.id };
  first.stop = second.stop = 'Nie';
  first.days = 3;
  second.days = 4;
  last.days = 2;
  last.after = 'Stopp';
  first.routes = { next: second.id };
  second.routes = { next: last.id };
  last.routes = { onSignal: target.id };
  const steps = [agent, first, second, last, target];
  expect(graphIssue(steps, 'workflow')).toBe('');
  expect(
    simulateSteps(steps, { ...facts, elapsed: 6, signal: 'Fachliche Antwort' }),
  ).toContain('Wartezeit offen');
  expect(
    simulateSteps(steps, { ...facts, elapsed: 7, signal: 'Fachliche Antwort' }),
  ).toBeUndefined();
  expect(
    simulateSteps(steps, { ...facts, elapsed: 9, signal: 'Fachliche Antwort' }),
  ).toContain('Stopp');
});
