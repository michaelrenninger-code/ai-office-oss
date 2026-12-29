import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  buildCoding06FieldInventory,
  inventorySchemas,
} from './helpers/coding06-field-inventory.js';

const inventory = buildCoding06FieldInventory();
const provider = 'server/providers/crm/';

function fieldsFor(schema: string, path: string) {
  return inventory.fields.filter(
    (field) => field.schema === provider + schema && field.path === path,
  );
}

const primaryExports = [
  'c-profile.ts#saveInput',
  'c-profile-amendment.ts#existingProfile',
  'office-flows.ts#saveFlow',
  'office-flows.ts#flowDefinition',
  'office-flow-proposal.ts#flowProposalInput',
  'office-flow-proposal.ts#flowChanges',
  'office-developer.ts#developerInput',
  'office-developer.ts#developerResult',
];

describe('Coding 06 inventory of current runtime fields', () => {
  it('exports every registered root with deterministic, distinguishable field and variant paths', () => {
    const primary = inventory.schemas.filter(
      ({ scope }) => scope === 'primary',
    );
    expect(primary.map(({ id }) => id)).toEqual(
      expect.arrayContaining(primaryExports.map((id) => provider + id)),
    );
    const rootRows = inventory.fields.filter(
      ({ path, variants }) => path === '$' && !variants.length,
    );
    expect(rootRows.map(({ schema }) => schema)).toEqual(
      inventory.schemas.map(({ id }) => id),
    );
    expect(
      inventory.schemas.reduce((count, schema) => count + schema.fieldCount, 0),
    ).toBe(inventory.fields.length);
    const rowKeys = inventory.fields.map(({ schema, path, variants }) =>
      JSON.stringify([schema, path, variants]),
    );
    expect(new Set(rowKeys).size).toBe(rowKeys.length);
    const knownRoots = new Set(inventory.schemas.map(({ id }) => id));
    expect(
      inventory.fields.every(
        ({ origins }) =>
          origins.length > 0 &&
          origins.every(
            ({ schema, path }) =>
              knownRoots.has(schema) && path.startsWith('$'),
          ),
      ),
    ).toBe(true);
    expect(JSON.stringify(buildCoding06FieldInventory())).toBe(
      JSON.stringify(inventory),
    );
  });

  it('gets every E-1 through E-4 registry row and keeps the references without inferring a match', () => {
    const registry = z
      .object({ appendix: z.record(z.string(), z.array(z.string())) })
      .parse(
        JSON.parse(
          readFileSync(
            new URL('../../docs/ai-office/CODING06.json', import.meta.url),
            'utf8',
          ),
        ),
      );
    const expected = Object.entries(registry.appendix)
      .filter(([id]) => /^E-[1-4]\.\d+$/u.test(id))
      .sort(([a], [b]) => a.localeCompare(b));
    expect(new Set(inventory.appendix.map(({ section }) => section))).toEqual(
      new Set(['E-1', 'E-2', 'E-3', 'E-4']),
    );
    expect(
      inventory.appendix.map(({ id, references }) => [id, references]),
    ).toEqual(expected);
    expect(
      inventory.appendix.every(({ status }) => status === 'unmapped'),
    ).toBe(true);
  });

  it('retains profile variant paths, conditional ancestors, and dynamic dictionary keys', () => {
    expect(
      fieldsFor('c-profile.ts#saveInput', '$.profile.labels[].kind'),
    ).toMatchObject([
      {
        type: 'enum',
        presence: 'required',
        values: ['role', 'contact', 'company', 'field', 'area'],
        origins: expect.arrayContaining([
          {
            schema: provider + 'c-profile.ts#profile',
            path: '$.labels[].kind',
          },
        ]),
      },
    ]);
    expect(fieldsFor('c-profile.ts#saveInput', '$.profile.id')).toMatchObject([
      { type: 'union', variants: [] },
      {
        type: 'string',
        format: 'uuid',
        variants: [{ kind: 'union', path: '$.profile.id', index: 0 }],
      },
      {
        type: 'literal',
        values: [''],
        variants: [{ kind: 'union', path: '$.profile.id', index: 1 }],
      },
    ]);
    expect(
      fieldsFor('c-profile.ts#saveInput', '$.origin.template.labelMap{key}'),
    ).toMatchObject([
      {
        type: 'string',
        format: 'uuid',
        presence: 'dynamic',
        optionalAncestors: ['$.origin', '$.origin.template'],
      },
    ]);
    expect(
      fieldsFor('c-profile.ts#saveInput', '$.origin.template.labelMap{*}'),
    ).toMatchObject([{ type: 'string', format: 'uuid' }]);
    expect(
      fieldsFor('c-profile-amendment.ts#existingProfile', '$.revision'),
    ).toMatchObject([
      {
        type: 'number',
        format: 'safeint',
        checks: [
          { kind: 'greater_than', parameters: { value: 0, inclusive: false } },
        ],
      },
    ]);
  });

  it('keeps schedule-only fields, saved-flow clones and refinement targets traceable', () => {
    expect(
      fieldsFor(
        'office-flows.ts#saveFlow',
        '$.definition.sourceSettings.trigger.date',
      ),
    ).toMatchObject([
      {
        type: 'string',
        format: 'date',
        variants: [
          {
            kind: 'union',
            path: '$.definition.sourceSettings.trigger',
            discriminator: 'event',
            values: ['Zeitplan'],
          },
        ],
        origins: expect.arrayContaining([
          {
            schema: provider + 'office-trigger.ts#triggerConfig',
            path: '$.date',
          },
          {
            schema: provider + 'office-flows.ts#flowDefinition',
            path: '$.sourceSettings.trigger.date',
            relation: 'shape-preserving-clone',
          },
        ]),
      },
    ]);
    expect(fieldsFor('office-flows.ts#saveFlow', '$.definition')).toMatchObject(
      [
        {
          checks: expect.arrayContaining([
            {
              kind: 'custom',
              opaque: true,
              parameters: expect.objectContaining({
                path: ['sourceSettings', 'trigger', 'event'],
              }),
            },
          ]),
        },
      ],
    );
    expect(
      fieldsFor('office-flows.ts#saveFlow', '$.definition.recipe.values{*}[]'),
    ).toMatchObject([
      {
        type: 'string',
        presence: 'dynamic',
        variants: [
          { path: '$.definition.recipe.values{*}', kind: 'union', index: 1 },
        ],
      },
    ]);
  });

  it('distinguishes the developer and proposal variants and marks their declared limits', () => {
    expect(
      fieldsFor(
        'office-developer.ts#developerInput',
        '$.controlProfileRevision',
      ),
    ).toMatchObject([
      {
        type: 'number',
        presence: 'required',
        variants: [{ path: '$', kind: 'union', index: 1 }],
      },
    ]);
    expect(
      fieldsFor('office-developer.ts#developerResult', '$.review'),
    ).toMatchObject([
      {
        type: 'object',
        variants: [
          {
            path: '$',
            kind: 'union',
            discriminator: 'status',
            values: ['preview'],
          },
        ],
        origins: expect.arrayContaining([
          {
            schema: provider + 'office-flow-proposal.ts#flowProposalResult',
            path: '$',
          },
        ]),
      },
    ]);
    expect(
      fieldsFor('office-flow-proposal.ts#flowProposalResult', '$.schema{*}'),
    ).toMatchObject([{ type: 'unknown', presence: 'dynamic' }]);
    expect(inventory.gaps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: provider + 'office-flow-proposal.ts#flowProposalResult',
          path: '$.schema{*}',
          kind: 'dynamic',
        }),
        expect.objectContaining({
          source: provider + 'c-profile-amendment.ts#reply',
          kind: 'private',
        }),
        expect.objectContaining({
          source: provider + 'office-flow-contract.ts#describeFlowChanges',
          kind: 'contextual',
        }),
      ]),
    );
    expect(inventory.gaps.filter(({ kind }) => kind === 'traversal')).toEqual(
      [],
    );
  });
});

describe('Coding 06 schema traversal', () => {
  const root = (schema: z.core.$ZodType, name = 'synthetic') => ({
    file: 'synthetic.ts',
    name,
    scope: 'primary' as const,
    schema,
  });

  it('handles wrapped types, tuple members, finite keys, intersections and input and output types of a pipe', () => {
    const contact = z.strictObject({
      'contact.name': z.string().describe('Field with a qualified source key'),
    });
    const output = z.object({ verified: z.boolean() });
    const schema = z.object({
      profile: contact.optional().nullable(),
      defaults: z.number().default(() => {
        throw new Error('The inventory must not run defaults');
      }),
      tuples: z.tuple([z.string(), z.number().optional()], z.boolean()),
      partial: z.partialRecord(z.enum(['companies', 'contacts']), z.string()),
      combined: z.intersection(contact, output),
      serialized: z.codec(z.string(), output, {
        decode: () => {
          throw new Error('The inventory must not run transforms');
        },
        encode: () => '',
      }),
      extra: z.object({}).catchall(z.date()),
    });
    const { fields } = inventorySchemas([
      root(schema),
      root(contact, 'contact'),
    ]);
    const at = (path: string) =>
      fields.filter(
        (field) => field.schema.endsWith('#synthetic') && field.path === path,
      );
    expect(at('$.profile')).toMatchObject([
      {
        type: 'object',
        unknownKeys: 'reject',
        presence: 'optional',
        wrappers: ['nullable', 'optional'],
      },
    ]);
    expect(at('$.profile["contact.name"]')).toMatchObject([
      {
        type: 'string',
        optionalAncestors: ['$.profile'],
        description: 'Field with a qualified source key',
        origins: expect.arrayContaining([
          { schema: 'synthetic.ts#contact', path: '$["contact.name"]' },
        ]),
      },
    ]);
    expect(at('$.defaults')).toMatchObject([
      { type: 'number', presence: 'defaulted', wrappers: ['default'] },
    ]);
    expect(at('$.tuples[1]')).toMatchObject([
      { type: 'number', presence: 'optional' },
    ]);
    expect(at('$.tuples[...]')).toMatchObject([
      { type: 'boolean', presence: 'dynamic' },
    ]);
    expect(at('$.partial')).toMatchObject([
      { type: 'record', partialRecord: true },
    ]);
    expect(at('$.partial{key}')).toMatchObject([
      { type: 'enum', values: ['companies', 'contacts'] },
    ]);
    expect(at('$.combined.verified')).toMatchObject([
      { type: 'boolean', variants: [{ kind: 'intersection', index: 1 }] },
    ]);
    expect(at('$.serialized')).toMatchObject([
      { type: 'pipe', variants: [] },
      { type: 'string', variants: [{ kind: 'pipe', index: 0 }] },
      { type: 'object', variants: [{ kind: 'pipe', index: 1 }] },
    ]);
    expect(at('$.extra{*}')).toMatchObject([
      { type: 'date', presence: 'dynamic' },
    ]);
  });

  it('follows reusable schemas repeatedly and terminates recursive or unresolvable lazy definitions', () => {
    const node: z.ZodType = z.object({ children: z.array(z.lazy(() => node)) });
    const lazyUnavailable = z.lazy(() => {
      throw new Error('Unavailable schema');
    });
    const schema = z.object({
      first: node,
      second: node,
      unavailable: lazyUnavailable,
    });
    const { fields, gaps } = inventorySchemas([root(schema)]);
    expect(fields.filter(({ type }) => type === 'reference')).toMatchObject([
      {
        path: '$.first.children[]',
        referencePath: '$.first',
        wrappers: ['lazy'],
      },
      {
        path: '$.second.children[]',
        referencePath: '$.second',
        wrappers: ['lazy'],
      },
    ]);
    expect(gaps).toMatchObject([
      {
        source: 'synthetic.ts#synthetic',
        path: '$.unavailable',
        kind: 'traversal',
      },
    ]);
  });
});
