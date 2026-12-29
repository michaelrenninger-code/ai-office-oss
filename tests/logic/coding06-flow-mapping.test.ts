import { beforeAll, describe, expect, it } from 'vitest';
import { buildCoding06FlowMapping } from './helpers/coding06-flow-mapping.js';

describe('Coding 06 E-2 flow evidence', () => {
  let evidence: ReturnType<typeof buildCoding06FlowMapping>;

  beforeAll(() => {
    evidence = buildCoding06FlowMapping();
  });

  it('covers exactly the 15 E-2 rows and agrees with both inventories', () => {
    expect(evidence.scope).toBe('static-schema-and-source');
    expect(evidence.rows.map(({ id }) => id)).toEqual(
      Array.from(
        { length: 15 },
        (_, index) => `E-2.${String(index + 1).padStart(2, '0')}`,
      ),
    );
    for (const row of evidence.rows) {
      expect({ id: row.id, kind: row.kind }).not.toEqual({
        id: row.id,
        kind: 'unmapped',
      });
      expect({ id: row.id, references: row.references }).toEqual({
        id: row.id,
        references: row.uiReferences,
      });
    }
    expect(
      evidence.rows
        .filter(({ kind }) => kind === 'structure')
        .map(({ id }) => id),
    ).toEqual(['E-2.01', 'E-2.02', 'E-2.07', 'E-2.08']);
  });

  it('resolves every declared schema path, AST binding and source anchor', () => {
    const unresolved = evidence.rows
      .flatMap(({ id, bindings, source }) => [
        ...source.map((item) => ({ id, item })),
        ...bindings.flatMap(({ field, runtime, source, ui }) =>
          [...runtime, ...source, ...ui].map((item) => ({ id, field, item })),
        ),
      ])
      .filter(({ item }) => item.status !== 'resolved');
    expect(unresolved).toEqual([]);
    for (const row of evidence.rows) {
      for (const binding of row.bindings) {
        expect(
          binding.runtime.length + binding.source.length + binding.ui.length,
        ).toBeGreaterThan(0);
        for (const control of binding.ui) {
          expect(
            control.sites.every(
              (site) => site.line > 0 && site.column > 0 && site.path,
            ),
          ).toBe(true);
        }
      }
    }
  });

  it.each([
    [
      'E-2.04',
      'start event sourceSettings origin view secondary depth readTables parts logic conditions filter except akLabel akView akChat time repeat wait fileSource before after trigger companyCountries'.split(
        ' ',
      ),
    ],
    [
      'E-2.05',
      [
        'recipe.id',
        'groups',
        'members',
        'shared',
        'values',
        'prompt history',
        'versioned sources',
        'restore',
      ],
    ],
    [
      'E-2.06',
      'instructions ruleIds ruleStamp steps id type instruction rule yes no many unknown days stop after resultRules routes agentSlot model action scope skills pdf'.split(
        ' ',
      ),
    ],
    ['E-2.09', ['format']],
    ['E-2.10', ['write', 'mapping', 'sourceBinding', 'binding']],
    ['E-2.11', ['documentSkill', 'file', 'folder']],
    ['E-2.12', ['communication', 'recipient']],
    ['E-2.13', ['task', 'owner']],
    ['E-2.14', ['transfer', 'transferSlot', 'subset', 'payload']],
  ] as const)('maps the required fields in %s', (id, fields) => {
    const row = evidence.rows.find((item) => item.id === id);
    expect(row?.bindings.map(({ field }) => field)).toEqual(
      expect.arrayContaining([...fields]),
    );
  });

  it('separates the optimistic write predicate, stored revision and protected read evidence', () => {
    const write = evidence.rows.find(({ id }) => id === 'E-2.03');
    const read = evidence.rows.find(({ id }) => id === 'E-2.15');
    expect(write?.bindings.map(({ field }) => field)).toEqual([
      'flowId',
      'expectedRevision',
      'definition',
      'profileId',
    ]);
    expect(
      write?.bindings.find(({ field }) => field === 'definition')?.source,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          excerpt: ".insertInto('officeFlowVersions')",
        }),
      ]),
    );
    expect(read?.kind).toBe('separate-runtime');
    expect(read?.bindings[0]?.runtime.map(({ path }) => path)).toEqual([
      '$.flowId',
      '$.revision',
      '$.definition',
      '$.definition.profileId',
    ]);
    expect(read?.open).toHaveLength(1);
  });

  it('retains runtime variants, dynamic recipe values and the exact six result codes', () => {
    const source = evidence.rows.find(({ id }) => id === 'E-2.04');
    const recipe = evidence.rows.find(({ id }) => id === 'E-2.05');
    const results = evidence.rows.find(({ id }) => id === 'E-2.07');
    const fields = source?.bindings
      .find(({ field }) => field === 'trigger')
      ?.runtime.flatMap(({ fields }) => fields);
    expect(fields?.some(({ variants }) => variants.length > 0)).toBe(true);
    expect(
      recipe?.bindings
        .find(({ field }) => field === 'values')
        ?.runtime.map(({ path }) => path),
    ).toEqual([
      '$.definition.recipe.values',
      '$.definition.recipe.values{key}',
      '$.definition.recipe.values{*}',
    ]);
    expect(
      results?.bindings[0]?.runtime.flatMap(({ fields }) =>
        fields.flatMap(({ values }) => values ?? []),
      ),
    ).toEqual(['O1', 'O2', 'O3', 'O4', 'O5', 'O6']);
  });
});
