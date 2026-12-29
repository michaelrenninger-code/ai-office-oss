import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { linkPlan } from '../../server/providers/crm/office-plan-links.js';
import { modelCatalog } from '../../server/providers/crm/office-model-catalog.js';

it('allocates stable branch references, rejects unreachable paths, cycles and client-selected destinations', () => {
  const steps: Parameters<typeof linkPlan>[0] = [
    {
      key: 'read',
      type: 'Agent',
      instruction: 'Vergleiche die belegten Positionen.',
      to: { next: 'match' },
    },
    {
      key: 'match',
      type: 'Entscheidung',
      instruction: 'Wie viele Positionen passen?',
      yes: 'Weiter',
      no: 'Weiter',
      many: 'Weiter',
      to: { yes: 'one', no: 'none', many: 'many' },
    },
    {
      key: 'one',
      type: 'Regel',
      instruction: 'Übernehme den eindeutigen Beleg.',
      to: { next: 'finish' },
    },
    {
      key: 'none',
      type: 'Rückfrage',
      instruction: 'Welcher Beleg fehlt?',
      to: { next: 'finish' },
    },
    {
      key: 'many',
      type: 'Rückfrage',
      instruction: 'Welche Position gilt?',
      to: { next: 'finish' },
    },
    { key: 'finish', type: 'Zielaktion', instruction: 'Nur Vorschau.' },
  ];
  const ids = steps.map(() => randomUUID());
  const link = () => linkPlan(steps, ids, 'workflow', 'agent:abc100000001');
  const linked = link();
  expect(linked?.[1].routes).toEqual({ yes: ids[2], no: ids[3], many: ids[4] });
  expect(linked?.[0].action).toBe('Lesen');
  expect(linked?.[3]).not.toHaveProperty('key');
  expect(linkPlan(steps, ids, 'automation')).toBeUndefined();
  for (const target of ['match', 'read', 'none', ids[4], 'missing']) {
    steps[1].to!.many = target;
    expect(link()).toBeUndefined();
  }
  steps[1].to!.many = 'many';
  steps[2].key = 'read';
  expect(link()).toBeUndefined();
});

it('compresses only authorized reference positions and never rewrites instructions or user content', () => {
  const table = randomUUID();
  const field = 'profile:' + table + ':' + randomUUID();
  const compact = modelCatalog([
    { type: 'table', id: table, blocked: null, label: 'Geräte' },
    { type: 'source', id: field, blocked: null, label: 'Nummer' },
    { type: 'target', id: 'secret', blocked: 'denied', label: 'Private' },
  ]);
  expect(JSON.stringify(compact.allowed)).not.toContain('Private');
  const ref = compact.table(table);
  const source = compact.allowed.source[0][0];
  expect(
    compact.decode({
      instructions: ref,
      sourceSettings: { readTables: [ref] },
      mapping: [{ sourceId: source }],
      decision: { optionIds: [ref], recommendedId: ref },
    }),
  ).toEqual({
    instructions: ref,
    sourceSettings: { readTables: [table] },
    mapping: [{ sourceId: field }],
    decision: { optionIds: [table], recommendedId: table },
  });
});
