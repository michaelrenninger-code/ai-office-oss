import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  requestedFlow,
  requestedWorkspaceProfile,
  duplicateFlow,
  savedFlows,
} from '../../client/pages/settings/office-saved.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';

function version(revision: number, active = false): Version {
  const [first, second, third, end] = Array.from({ length: 4 }, () =>
    randomUUID(),
  );
  const node = (id: string) => ({
    ...officeStepDefaults(),
    id,
    type: 'Regel',
    instruction: 'Check',
    agent: '',
  });
  return {
    revision,
    flowId: 'one',
    active,
    definition: {
      profileId: 'a',
      profileName: 'A',
      kind: 'workflow',
      name: 'Review',
      instructions: 'Check',
      event: '',
      goals: ['O1'],
      start: 'manual',
      mapping: [],
      steps: [
        {
          ...node(first),
          type: 'Entscheidung',
          routes: { yes: second, no: third, many: end, unknown: end },
        },
        {
          ...node(second),
          type: 'Warten',
          routes: { next: end, onSignal: third },
        },
        { ...node(third), routes: { next: end } },
        { ...node(end), type: 'Zielaktion' },
      ],
    },
  };
}
it('retains the actually active revision next to a later draft, independent of order and profile', () => {
  const old = version(2, true),
    current = version(3),
    foreign = version(8, true);
  foreign.definition.profileId = 'b';
  for (const versions of [
    [old, current, foreign],
    [foreign, current, old],
  ])
    expect(savedFlows(versions, 'a', 'workflow')).toEqual([
      { latest: current, active: old },
    ]);
  expect(savedFlows([old], 'a', 'chat')).toEqual([]);
});
it('remaps every branch and signal on copy without changing the saved version', () => {
  const original = version(1).definition;
  const before = structuredClone(original);
  const copy = duplicateFlow(original, randomUUID, ' · Copy');
  const [a, b, c, d] = copy.steps!;
  expect(a.routes).toEqual({ yes: b.id, no: c.id, many: d.id, unknown: d.id });
  expect(b.routes).toEqual({ next: d.id, onSignal: c.id });
  expect(c.routes).toEqual({ next: d.id });
  expect(
    new Set([...original.steps!, ...copy.steps!].map((s) => s.id)).size,
  ).toBe(8);
  expect(original).toEqual(before);
});

it('opens only the exact current saved version of one visible profile', () => {
  const selected = version(3);
  const params = new URLSearchParams('profile=a&flow=one&revision=3');
  expect(requestedFlow([version(2), selected], 'a', params)).toBe(selected);
  expect(requestedFlow([selected], 'other', params)).toBeUndefined();
  expect(requestedFlow([selected, version(4)], 'a', params)).toBeUndefined();
  expect(
    requestedFlow([{ ...selected, archived: true }], 'a', params),
  ).toBeUndefined();
  expect(requestedFlow([], 'a', params)).toBeUndefined();
  for (const extra of ['revision=3', 'profile=a', 'flow=one']) {
    expect(
      requestedFlow(
        [selected],
        'a',
        new URLSearchParams(params.toString() + '&' + extra),
      ),
    ).toBeUndefined();
  }
});

it('checks the unique current workspace profile independently of the flow version', () => {
  const entry = { profileId: 'a', revision: 7 };
  const resolve = (q: string, entries = [entry]) =>
    requestedWorkspaceProfile(entries, new URLSearchParams(q));
  expect(resolve('profile=a')).toBe(entry);
  expect(resolve('profile=a&flow=f&revision=5&profileRevision=7')).toBe(entry);
  for (const query of [
    'profile=a&profile=a',
    'profile=a&profileRevision=',
    'profile=a&profileRevision=6',
    'profile=a&profileRevision=07',
    'profile=a&profileRevision=7&profileRevision=7',
    'profile=b&profileRevision=7',
  ])
    expect(resolve(query)).toBeUndefined();
  expect(resolve('profile=a', [entry, entry])).toBeUndefined();
  expect(
    requestedWorkspaceProfile(
      [{ ...entry, inactive: true }],
      new URLSearchParams('profile=a'),
    ),
  ).toBeUndefined();
});
