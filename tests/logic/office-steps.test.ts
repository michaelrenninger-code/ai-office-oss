// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  officeStep,
  simulateSteps,
  trialFacts,
} from '../../server/providers/crm/office-steps.js';
const step = (type: string) =>
  officeStep.parse({
    id: randomUUID(),
    type,
    instruction: 'Termin prüfen',
    scope: ['Schlüssel'],
    agent: 'Auftragsprüfung',
    model: 'Vom Agenten',
    action: 'Lesen',
    pdf: false,
    rule: 'Eindeutiger Treffer',
    yes: 'Weiter',
    no: 'Stopp',
    many: 'Rückfrage',
    days: 2,
    stop: 'Fachliche Antwort',
    after: 'Weiter',
  });
const finish = step('Zielaktion');
const agent = step('Agent');
const wait = step('Warten');
const decide = step('Entscheidung');
const facts = trialFacts.parse({ signal: 'Keines', matches: 1, elapsed: 2 });
const base = {
  profileId: randomUUID(),
  profileName: 'Firma Nord',
  name: 'Probe',
  kind: 'workflow',
  start: 'manual',
  event: '',
  goals: ['O1'],
  mapping: [],
  instructions: 'Termin prüfen',
};
it('retains older drafts while validating explicit sequences', () => {
  expect(flowDefinition.parse(base)).toEqual(base);
  expect(
    flowDefinition.parse({ ...base, steps: [agent, wait, decide, finish] })
      .steps,
  ).toEqual([agent, wait, decide, finish]);
  for (const steps of [
    [agent],
    [wait, finish],
    [finish, agent],
    [agent, agent, finish],
    [agent, finish, step('Zielaktion')],
    [{ ...agent, agent: '' }, finish],
    [{ ...agent, scope: [] }, finish],
    [{ ...agent, scope: ['Wert', 'Wert'] }, finish],
    [agent, { ...wait, days: 3651 }, finish],
    [agent, { ...wait, days: 0 }, finish],
    [agent, { ...wait, days: 0.5 }, finish],
    [agent, { ...decide, yes: 'Senden' }, finish],
  ]) {
    expect(flowDefinition.safeParse({ ...base, steps }).success).toBe(false);
  }
  expect(
    flowDefinition.safeParse({
      ...base,
      kind: 'automation',
      steps: [agent, finish],
    }).success,
  ).toBe(false);
});
it('consumes elapsed days and early termination signals only once', () => {
  expect(simulateSteps([wait, wait, finish], facts)).toContain(
    'Schritt 2 · Wartezeit offen',
  );
  expect(
    simulateSteps([wait, wait, finish], {
      ...facts,
      elapsed: 0,
      signal: 'Fachliche Antwort',
    }),
  ).toContain('Schritt 2');
  expect(
    simulateSteps([{ ...wait, stop: 'Nie' }], {
      ...facts,
      elapsed: 0,
      signal: 'Fachliche Antwort',
    }),
  ).toContain('Wartezeit offen');
  expect(simulateSteps([{ ...wait, after: 'Stopp' }], facts)).toContain(
    'Stopp',
  );
  expect(simulateSteps([wait, finish], facts)).toBeUndefined();
});
it('branches on isolated synthetic facts and stops when evidence is missing', () => {
  expect(simulateSteps([decide])).toContain('fehlen');
  expect(simulateSteps([decide], facts)).toBeUndefined();
  expect(simulateSteps([decide], { ...facts, matches: 0 })).toContain('Stopp');
  expect(simulateSteps([decide], { ...facts, matches: 2 })).toContain(
    'Rückfrage',
  );
  expect(
    simulateSteps([{ ...decide, rule: 'Antwort erhalten' }], facts),
  ).toContain('Stopp');
  expect(
    simulateSteps([{ ...decide, rule: 'Antwort erhalten' }], {
      ...facts,
      signal: 'Fachliche Antwort',
    }),
  ).toBeUndefined();
  expect(simulateSteps([step('Rückfrage')], facts)).toContain('Rückfrage');
  expect(simulateSteps([{ ...agent, pdf: true }], facts)).toContain(
    'Wissensquelle',
  );
});
