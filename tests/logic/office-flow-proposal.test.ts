// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  applyFlowChanges,
  flowChanges,
} from '../../server/providers/crm/office-flow-proposal.js';
import { z } from 'zod';

it.each(['automation', 'workflow', 'chat'])(
  'D2 preserves unrelated %s form values and resolves steps by identity',
  (kind) => {
    const step = {
      type: 'Warten',
      instruction: 'Prüfen',
      scope: ['Wert'],
      agent: '',
      model: 'Lokal',
      action: 'Lesen',
      pdf: false,
      rule: 'Antwort erhalten',
      yes: 'Weiter',
      no: 'Stopp',
      many: 'Rückfrage',
      days: 4,
      stop: 'Nachweis liegt vor',
      after: 'Weiter',
    };
    const id = randomUUID();
    const base = flowDefinition.parse({
      name: 'Test',
      instructions: 'Prüfen',
      profileId: randomUUID(),
      profileName: 'A',
      kind,
      start: kind === 'chat' ? 'dialog' : 'manual',
      event: '',
      goals: ['O1'],
      mapping: [],
      steps: [
        ...(kind === 'automation'
          ? []
          : [{ ...step, id: randomUUID(), type: 'Agent', agent: 'A' }]),
        { ...step, id: randomUUID() },
        { ...step, id },
        { ...step, id: randomUUID(), type: 'Zielaktion' },
      ],
    });
    const before = structuredClone(base);
    const patch = { id, changes: { days: 9 } };
    const result = applyFlowChanges(base, { steps: [patch] });
    expect(result).toEqual({
      ...base,
      steps: base.steps?.map((row) =>
        row.id === id ? { ...row, days: 9 } : row,
      ),
    });
    expect(base).toEqual(before);
    for (const invalid of [
      { steps: [patch, patch] },
      { steps: [{ id, changes: { model: 'Kompakt' } }] },
      { steps: [{ ...patch, id: randomUUID() }] },
      { steps: [{ id, changes: { days: 0 } }] },
      { profileId: randomUUID() },
      { agentStamp: 'a'.repeat(64) },
      { sourceSettings: { companyCountries: ['DE'] } },
      { goals: ['O2'] },
      { start: kind === 'chat' ? 'manual' : 'dialog' },
    ])
      expect(() => applyFlowChanges(base, invalid)).toThrow();
  },
);
it('A-K2 exposes the step bounds and nested option values from the validation schema', () => {
  const schema = z.toJSONSchema(flowChanges, { io: 'input' });
  expect(schema.properties?.steps).toMatchObject({
    items: {
      properties: {
        changes: { properties: { days: { minimum: 1, maximum: 3650 } } },
      },
    },
  });
  expect(schema.properties?.sourceSettings).toMatchObject({
    properties: { logic: { enum: ['Alle', 'Mindestens eine'] } },
  });
});
