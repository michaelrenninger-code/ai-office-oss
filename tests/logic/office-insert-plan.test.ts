// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { insertionScope } from '../../server/providers/crm/office-insert-plan.js';
import {
  officeStepDefaults,
  officeSteps,
} from '../../server/providers/crm/office-steps.js';

function fixture(goal?: string) {
  const [reader, choice, question, result] = Array.from({ length: 4 }, () =>
    randomUUID(),
  );
  const defaults = { ...officeStepDefaults(), instruction: 'Position prüfen.' };
  const steps = officeSteps.parse([
    {
      ...defaults,
      id: reader,
      type: 'Agent',
      agent: 'Prüfung',
      action: 'Lesen',
      routes: { next: choice },
    },
    {
      ...defaults,
      id: choice,
      type: 'Entscheidung',
      no: 'Weiter',
      many: 'Weiter',
      routes: { yes: result, no: question, many: question },
    },
    { ...defaults, id: question, type: 'Rückfrage', routes: { next: result } },
    { ...defaults, id: result, type: 'Zielaktion' },
  ]);
  const scope = insertionScope(steps, new Set(steps.map((s) => s.id)), goal);
  if (!scope) throw Error('Expected available workflow');
  return { steps, scope, choice, question, result };
}
const ask = { type: 'Rückfrage', instruction: 'Welche Position?' };
const none = { from: 2, via: 'no', to: 3, insert: [ask] };
const many = {
  from: 2,
  via: 'many',
  to: 3,
  insert: [{ type: 'Warten', days: 2, instruction: 'Zwei Tage warten.' }],
};

it('merges two selected routes into one patch and preserves their shared destination', () => {
  const { scope, steps, choice, question, result } = fixture();
  const original = structuredClone(steps);
  const changes = scope.compile({ insertions: [none, many] })!;
  const [a, b] = changes.addSteps;
  expect(a.id).not.toBe(b.id);
  expect(changes.steps).toEqual([
    { id: choice, changes: { routes: { yes: result, no: a.id, many: b.id } } },
  ]);
  for (const item of changes.addSteps)
    expect(item).toMatchObject({
      beforeId: question,
      changes: { routes: { next: question } },
    });
  expect(steps).toEqual(original);
  expect(scope.compile(none)?.addSteps).toHaveLength(1);
});

it('rejects the entire change for duplicate, hidden, mismatched, oversized or unauthorized paths', () => {
  const { scope, steps } = fixture();
  expect(
    insertionScope(steps, new Set(steps.slice(1).map((s) => s.id))),
  ).toBeUndefined();
  for (const other of [
    none,
    { ...many, to: 4 },
    { ...many, from: 1 },
    { ...many, insert: Array(20).fill(ask) },
    { ...many, insert: [{ ...ask, type: 'Agent' }] },
    { ...many, insert: [{ ...ask, action: 'write' }] },
  ]) {
    expect(scope.compile({ insertions: [none, other] })).toBeUndefined();
  }
  expect(scope.compile({ insertions: [] })).toBeUndefined();
  expect(scope.compile({ insertions: [none], activate: true })).toBeUndefined();
});

it('requires every named pair and excludes unrequested predecessor edges', () => {
  const { scope } = fixture(
    'Zwischen Schritt 3 und Schritt 4 sowie zwischen Schritt 1 und 2 einfügen.',
  );
  const first = { from: 1, via: 'next', to: 2, insert: [ask] };
  const last = { from: 3, via: 'next', to: 4, insert: [ask] };
  expect(scope.edges.map((e) => e.from)).toEqual([1, 3]);
  expect(scope.compile(first)).toBeUndefined();
  expect(scope.compile({ insertions: [first, none] })).toBeUndefined();
  expect(scope.compile({ insertions: [last, first] })?.addSteps).toHaveLength(
    2,
  );
  expect(
    fixture(
      'Between step 1 and step 2 and between step 3 and step 9',
    ).scope.compile(first),
  ).toBeUndefined();
});
