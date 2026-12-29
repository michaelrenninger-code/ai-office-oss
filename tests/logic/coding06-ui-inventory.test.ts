import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { buildCoding06UiInventory } from './helpers/coding06-ui-inventory.js';

const inventory = buildCoding06UiInventory();
const fieldEditor = 'client/pages/settings/office-table-draft.tsx';
const profileTypes = 'client/pages/profile-preview/EditorTypes.tsx';
const hook = 'client/pages/settings/use-office-profile.ts';
const selector = 'client/components/office/OfficeSelect.tsx';
const contract = 'client/c-contract.ts';

function controlsAt(file: string) {
  return inventory.controls.filter((row) => row.file === file);
}

describe('Coding 06 static frontend control inventory', () => {
  it('covers the requested roots and their directly rendered local implementations', () => {
    expect(inventory.files).toEqual(
      expect.arrayContaining([
        { file: fieldEditor, scope: 'root' },
        { file: profileTypes, scope: 'root' },
        { file: hook, scope: 'root' },
        { file: contract, scope: 'root' },
        { file: 'client/components/crm/profile-mark.tsx', scope: 'root' },
        { file: selector, scope: 'direct' },
        { file: 'client/components/ui/input.tsx', scope: 'direct' },
      ]),
    );
    const files = new Set(inventory.files.map(({ file }) => file));
    expect(files.size).toBe(inventory.files.length);
    expect(
      inventory.controls.every(
        ({ file, line, column, path }) =>
          files.has(file) &&
          line > 0 &&
          column > 0 &&
          path.endsWith(`@${line}:${column}`),
      ),
    ).toBe(true);
    const keys = inventory.controls.map(
      ({ file, line, column }) => `${file}:${line}:${column}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(inventory.controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: selector,
          tag: 'Select',
          kind: 'selection',
        }),
        expect.objectContaining({ tag: 'FeedbackForm', kind: 'form' }),
      ]),
    );
  });

  it('traces an actual typed selection to its local declaration, lexical branch and bounded bindings', () => {
    const single = controlsAt(fieldEditor).find(
      (row) =>
        row.tag === 'OfficeSelect' &&
        row.props.value?.references?.includes('choiceBinding[valueKey][0]'),
    );
    expect(single).toMatchObject({
      component: 'Options',
      kind: 'selection',
      origin: {
        kind: 'local',
        name: 'OfficeSelect',
        file: selector,
      },
      bindings: ['data-control-id', 'value', 'onChange', 'options'],
      props: {
        options: {
          references: ['choiceBinding.items.map', 'choiceBinding.items'],
          properties: ['id', 'name'],
        },
        'data-control-id': { kind: 'expression', text: "'value.' + k" },
        value: { kind: 'expression', computed: true },
        onChange: {
          kind: 'callback',
          calls: [{ target: 'applySelection', arguments: [] }],
        },
      },
      guards: [
        expect.objectContaining({
          kind: 'if',
          branch: 'truthy',
          expression: expect.objectContaining({
            text: expect.stringContaining("field.type === 'Auswahlliste'"),
          }),
        }),
      ],
    });
    if (!single)
      throw new Error('The single-choice field is missing from the inventory');
    expect(single.props.onChange).not.toHaveProperty('text');
    const source = readFileSync(
      new URL(`../../${single.file}`, import.meta.url),
      'utf8',
    );
    expect(
      source.split(/\r?\n/u)[single.line - 1].slice(single.column - 1),
    ).toMatch(/^<OfficeSelect\b/u);
    expect(inventory.gaps).toContainEqual(
      expect.objectContaining({
        file: single.file,
        path: single.path,
        kind: 'computed-binding',
      }),
    );
  });

  it('distinguishes a selected button from an action and makes dynamic option repetition explicit', () => {
    expect(controlsAt(profileTypes)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tag: 'Button',
          kind: 'selection',
          props: expect.objectContaining({
            'aria-pressed': expect.objectContaining({ text: 'entry === kind' }),
          }),
          repeat: [
            expect.objectContaining({
              method: 'map',
              source: expect.objectContaining({ text: 'kinds' }),
            }),
          ],
        }),
        expect.objectContaining({ tag: 'Button', kind: 'action-candidate' }),
      ]),
    );
    expect(controlsAt(selector)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tag: 'SelectItem',
          kind: 'choice',
          repeat: [
            expect.objectContaining({
              method: 'map',
              source: expect.objectContaining({ text: 'options' }),
            }),
          ],
        }),
      ]),
    );
    expect(inventory.gaps).toContainEqual(
      expect.objectContaining({ file: profileTypes, kind: 'selection-role' }),
    );
  });

  it('records custom wrapper usages without treating runtime props or callbacks as proven fields', () => {
    const custom = inventory.components.find(
      (row) => row.file === fieldEditor && row.tag === 'MeasureOptions',
    );
    expect(custom).toMatchObject({
      file: fieldEditor,
      origin: {
        file: 'client/pages/settings/office-measurement.tsx',
        name: 'MeasureOptions',
      },
      props: {
        type: { references: ['field.type'] },
        options: { text: 'o' },
        change: { text: 'change' },
      },
      guards: [
        expect.objectContaining({
          kind: 'short-circuit',
          branch: 'truthy',
          expression: expect.objectContaining({
            references: expect.arrayContaining(['field.type', 'o.measure']),
          }),
        }),
      ],
    });
    expect(controlsAt('client/components/ui/input.tsx')).toContainEqual(
      expect.objectContaining({
        tag: 'InputPrimitive',
        kind: 'component',
        origin: expect.objectContaining({ kind: 'external' }),
      }),
    );
    expect(inventory.gaps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: 'client/components/ui/input.tsx',
          kind: 'spread',
        }),
        expect.objectContaining({
          file: 'client/components/ui/input.tsx',
          kind: 'symbol',
        }),
      ]),
    );
    expect(inventory.limits).toContain('runtime checks');
  });

  it('keeps TypeScript contracts and appendix mappings separate from extracted controls', () => {
    expect(inventory.contracts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: contract,
          symbol: 'Profile',
          kind: 'type',
          members: expect.arrayContaining([
            expect.objectContaining({
              name: 'contacts',
              optional: false,
              variants: [],
            }),
            expect.objectContaining({
              name: 'logo',
              optional: true,
              variants: [],
            }),
          ]),
        }),
        expect.objectContaining({
          file: contract,
          symbol: 'ProfilePlanResult',
          members: expect.arrayContaining([
            expect.objectContaining({
              name: 'status',
              optional: false,
              variants: [0],
            }),
            expect.objectContaining({
              name: 'choices',
              optional: false,
              variants: [1],
            }),
          ]),
        }),
        expect.objectContaining({
          file: hook,
          symbol: 'useOfficeProfile',
          kind: 'function',
        }),
      ]),
    );
    expect(inventory.controls.some((row) => row.file === contract)).toBe(false);
    expect(new Set(inventory.appendix.map(({ section }) => section))).toEqual(
      new Set(['E-1', 'E-2', 'E-3', 'E-4']),
    );
    expect(
      inventory.appendix.every(({ status }) => status === 'unmapped'),
    ).toBe(true);
  });
});
