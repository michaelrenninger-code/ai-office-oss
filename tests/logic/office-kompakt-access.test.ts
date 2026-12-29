// @vitest-environment node
import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { auditDefinition } from '../../server/providers/crm/office-audit.js';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
it('prüft alle gewählten Quellen auch nach einem unabhängigen Filterfehler', () => {
  const table = randomUUID(),
    field = randomUUID();
  const binding = { table, field, type: 'Datum' };
  const tables = [
    { name: 'companies', read: ['id'], update: [] },
    { name: 'extension', read: ['title'], update: [] },
    {
      name: 'Auftrag neu',
      id: 'profile:' + table,
      read: ['Neu'],
      readable: [{ id: field, type: 'Datum', name: 'Neu' }],
      update: ['Neu'],
      bindings: [{ id: field, type: 'Datum', name: 'Neu' }],
    },
  ];
  const d = flowDefinition.parse({
    name: 'Abgleich',
    profileId: randomUUID(),
    profileName: 'Werk',
    kind: 'automation',
    start: 'manual',
    event: '',
    instructions: 'Beleg prüfen',
    goals: ['O2'],
    mapping: [
      {
        source: 'Auftrag.Alt',
        sourceBinding: binding,
        binding,
        table: 'Auftrag',
        field: 'Alt',
      },
    ],
    sourceSettings: {
      ...sourceDefaults,
      readTables: ['crm:companies', 'crm:extension', 'profile:' + table],
    },
  });
  expect(auditDefinition(d, tables)).toEqual([
    { code: 'needsReview', field: 'table0' },
  ]);
  const conflict = {
    ...d,
    sourceSettings: { ...d.sourceSettings!, filter: 'Test', except: 'Test' },
  };
  for (const t of tables) {
    const revoked = tables.map((row) =>
      row === t ? { ...row, read: [] } : row,
    );
    expect(auditDefinition(conflict, revoked)).toEqual(
      expect.arrayContaining([
        { code: 'unknownSource', field: 'readTables' },
        { code: 'conflictingFilter', field: 'flow-except' },
      ]),
    );
  }
});
