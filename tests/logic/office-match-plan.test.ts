import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { expandMatchPlan } from '../../server/providers/crm/office-match-plan.js';
import { linkPlan } from '../../server/providers/crm/office-plan-links.js';

const input = {
  name: 'Aktenzuordnung',
  matchPlan: {
    count: 'Zähle Akten je Kennung.',
    none: 'Welche Akte fehlt?',
    one: 'Vergleiche die Version.',
    many: 'Welche Nummer ist gemeint?',
    result: 'Zeige die Prüfung.',
  },
};
it('lets the server bind all three alternatives and the common preview to fresh step IDs', () => {
  const expanded = expandMatchPlan(input, true) as {
    append: Parameters<typeof linkPlan>[0];
  };
  const ids = Array.from({ length: 6 }, () => randomUUID());
  const agent = 'agent:abc100000002';
  const steps = linkPlan(expanded.append, ids, 'workflow', agent)!;
  expect(steps[0]).toMatchObject({
    type: 'Agent',
    agent,
    action: 'Lesen',
    routes: { next: ids[1] },
  });
  expect(steps[1]).toMatchObject({
    type: 'Entscheidung',
    unknown: 'Rückfrage',
    routes: { no: ids[2], yes: ids[3], many: ids[4] },
  });
  expect(steps[2]).toMatchObject({
    type: 'Rückfrage',
    instruction: input.matchPlan.none,
  });
  expect(steps[3]).toMatchObject({
    type: 'Agent',
    agent,
    action: 'Lesen',
    instruction: input.matchPlan.one,
  });
  expect(steps[4]).toMatchObject({
    type: 'Rückfrage',
    instruction: input.matchPlan.many,
  });
  for (const step of steps.slice(2, 5))
    expect(step.routes).toEqual({ next: ids[5] });
  expect(steps[5]).toMatchObject({
    type: 'Zielaktion',
    instruction: input.matchPlan.result,
  });
});
it('does not translate an incompatible draft, extra instruction, foreign agent or missing branch', () => {
  expect(expandMatchPlan(input, false)).toBe(input);
  for (const unsafe of [
    { ...input, activate: true },
    { ...input, agentSlot: 'other' },
    { ...input, matchPlan: { ...input.matchPlan, many: '' } },
    { ...input, matchPlan: { ...input.matchPlan, to: { next: 'external' } } },
  ])
    expect(expandMatchPlan(unsafe, true)).toBe(unsafe);
  expect(() =>
    expandMatchPlan(
      {
        ...input,
        matchPlan: { ...input.matchPlan, none: input.matchPlan.many },
      },
      true,
    ),
  ).toThrow('Indistinguishable');
});

it('retains the overall instructions alongside a compact graph without allowing side effects', () => {
  const request = {
    ...input,
    instructions: 'Keine Änderungen oder Kontaktaufnahme.',
  };
  expect(expandMatchPlan(request, true)).toMatchObject({
    instructions: request.instructions,
    append: expect.arrayContaining([
      expect.objectContaining({
        type: 'Zielaktion',
        instruction: input.matchPlan.result,
      }),
    ]),
  });
  const mixed = { ...request, goals: ['O5'] };
  expect(expandMatchPlan(mixed, true)).toBe(mixed);
});
