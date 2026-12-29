// @vitest-environment node
import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
const profileId = randomUUID();
const base = {
  name: 'Test',
  profileName: 'A',
  profileId,
  event: '',
  instructions: '',
  mapping: [],
  goals: ['O1'],
  kind: 'automation',
  start: 'manual',
};
const starts = [
  ['chat', 'dialog'],
  ...['automation', 'workflow'].flatMap((kind) =>
    ['manual', 'event', 'both'].map((start) => [kind, start]),
  ),
];
it.each(starts)('accepts 63 sets of outputs for %s / %s', (kind, start) => {
  for (let mask = 1; mask < 64; mask++) {
    const goals = ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'].filter((_, i) =>
      Boolean(mask & (1 << i)),
    );
    const input = {
      ...base,
      kind,
      start,
      goals,
      event: start === 'event' || start === 'both' ? 'mail' : '',
      mapping: goals.includes('O2')
        ? [{ table: 'orders', field: 'date', source: 'request' }]
        : [],
    };
    expect(flowDefinition.safeParse(input).success).toBe(true);
    expect(
      flowDefinition.safeParse({
        ...input,
        mapping: input.mapping.length
          ? []
          : [{ table: 'orders', field: 'date', source: 'request' }],
      }).success,
    ).toBe(false);
  }
});
it.each([
  { kind: 'chat' },
  { start: 'dialog' },
  { goals: [] },
  { goals: ['O1', 'O1'] },
  { active: true },
  { ownerId: 'another' },
  { start: 'event' },
  { event: 'mail' },
])('rejects invalid draft %o', (change) => {
  expect(flowDefinition.safeParse({ ...base, ...change }).success).toBe(false);
});
