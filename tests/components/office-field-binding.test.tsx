import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { it, expect, vi } from 'vitest';
import { Mapping } from '../../client/pages/settings/office-mapping.js';
import type { Definition } from '../../client/pages/settings/office-draft.js';
import {
  fieldUse,
  typeImpact,
} from '../../server/providers/crm/office-field-impact.js';
const field = {
  id: 'a',
  type: 'Ganzzahl',
  name: 'Menge',
  read: true,
  write: true,
};
const table = {
  id: 't',
  name: 'Lager',
  fields: [field, { ...field, id: 'b', name: 'Stückzahl' }],
  kind: 'Eigene Tabelle',
};
const binding = { table: 't', field: 'a', type: field.type };
const d = {
  profileId: 'p',
  mapping: [
    {
      source: 'Bestand.Stückzahl',
      table: 'Bestand',
      field: 'Stückzahl',
      binding,
      sourceBinding: binding,
    },
  ],
} as Definition;
const selectValues = () =>
  screen.getAllByRole('combobox').map((trigger) => trigger.dataset.value);
const selectedCaption = (trigger: HTMLElement) =>
  trigger.querySelector('[data-slot="select-value"]')?.textContent;
const sourceColumn = () =>
  screen.getByRole('combobox', {
    name: /^(Quellspalte · Liste|Source column · List)$/u,
  });
const targetColumn = () =>
  screen.getByRole('combobox', {
    name: /^(Zielspalte · Liste|Target column · List)$/u,
  });

it('resolves both endpoints by ID when the original label is reused', async () => {
  const user = userEvent.setup();
  const patch = vi.fn();
  const view = render(
    <Mapping patch={patch} tables={[]} custom={[table]} proof={false} d={d} />,
  );
  expect(selectValues()).toEqual(['profile:t', 'profile:t:a', 'profile:t:a']);
  expect(screen.getAllByRole('combobox').map(selectedCaption)).toEqual([
    'Lager',
    'Lager.Menge',
    'Menge',
  ]);
  await chooseTransferValue(user, sourceColumn(), 'profile:t:b');
  expect(patch.mock.calls[0][0].mapping[0].sourceBinding.field).toBe('b');
  expect(d.mapping[0].source).toBe('Bestand.Stückzahl');
  view.rerender(
    <Mapping
      patch={patch}
      tables={[]}
      custom={[{ ...table, fields: table.fields.slice(1) }]}
      proof={false}
      d={d}
    />,
  );
  expect(selectValues()).toEqual(['profile:t', '', '']);
  expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
});
it('counts only incompatible values and actual dependencies', () => {
  expect(fieldUse(d, 'p', table, field)).toBe('id');
  expect(fieldUse(d, 'other', table, field)).toBeUndefined();
  expect(fieldUse(d, 'p', table, table.fields[1])).toBeUndefined();
  expect(
    typeImpact(
      [table],
      table,
      {
        ...field,
        type: 'Dezimalzahl',
        options: { initial: '0', recordValue: '3,5' },
      },
      'Ganzzahl',
    ),
  ).toMatchObject({ values: 2, blocked: true, conflicts: 1 });
});

import { FieldLabels } from '../../client/components/crm/field-label-state.js';
it('displays personal CRM names on both endpoints without using them as mapping keys', async () => {
  const user = userEvent.setup();
  const patch = vi.fn();
  const entry = {
    label: 'Sparte',
    revision: 1,
    changedAt: '2026-12-26T00:00:00Z',
  };
  const mapping = {
    source: 'crmCompanies.industry',
    table: 'crmCompanies',
    field: 'industry',
  };
  const fields = ['industry', 'city'];
  const renderMapping = (custom: boolean) => (
    <FieldLabels.Provider
      value={
        custom
          ? {
              user: 'seller',
              busy: false,
              update: vi.fn(),
              labels: { 'companies.industry': entry, 'companies.city': entry },
            }
          : undefined
      }
    >
      <Mapping
        patch={patch}
        tables={[
          {
            entity: 'companies',
            name: 'crmCompanies',
            read: fields,
            update: fields,
          },
        ]}
        custom={[]}
        proof={false}
        d={{ ...d, mapping: [mapping] }}
      />
    </FieldLabels.Provider>
  );
  const view = render(renderMapping(true));
  expect(selectedCaption(sourceColumn())).toContain('Sparte');
  expect(selectedCaption(targetColumn())).toContain('Sparte');
  expect(selectValues()).toEqual([
    'crmCompanies',
    'crmCompanies.industry',
    'industry',
  ]);

  const targets = await openTransferSelect(user, targetColumn());
  const industry = targets.getByRole('option', {
    name: 'Sparte · industry',
    exact: true,
  });
  const city = targets.getByRole('option', {
    name: 'Sparte · city',
    exact: true,
  });
  expect(industry).toHaveAttribute('data-value', 'industry');
  expect(city).toHaveAttribute('data-value', 'city');
  await user.click(city);
  expect(patch.mock.calls[0][0].mapping[0]).toMatchObject({
    ...mapping,
    field: 'city',
  });
  view.rerender(renderMapping(false));
  expect(selectedCaption(sourceColumn())).toBe('crmCompanies.industry');
  expect(selectedCaption(targetColumn())).toBe('industry');
});

import { MappingSummary } from '../../client/pages/settings/office-mapping-summary.js';
import { OfficeSource } from '../../client/pages/settings/office-source.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';

it('keeps native read-only captions separate from profile bindings in source and history views', () => {
  const version = fresh('workflow');
  const name = 'crmCompanies';
  const fields = ['industry', 'city'];
  const native = {
    entity: 'companies' as const,
    name,
    read: fields,
    update: ['city'],
  };
  const custom = [{ ...table, name, fields: [{ ...field, name: 'industry' }] }];
  version.definition.sourceSettings = {
    ...sourceDefaults,
    readTables: ['crm:' + name, 'profile:t'],
  };
  version.definition.mapping = [
    { source: name + '.industry', table: name, field: 'city' },
    d.mapping[0],
  ];
  const before = structuredClone(version);
  const entry = { label: 'Sparte', changedAt: 'today', revision: 1 };
  const app = (access: boolean) => (
    <FieldLabels.Provider
      value={{
        user: 'reader',
        labels: {
          'companies.industry': entry,
          'companies.city': { ...entry, label: 'Ort' },
        },
        update: vi.fn(),
        busy: false,
      }}
    >
      <OfficeSource
        d={version.definition}
        tables={access ? [native] : []}
        custom={custom}
        patch={vi.fn()}
      />
      <MappingSummary
        version={version}
        tables={access ? [native] : []}
        custom={custom}
      />
    </FieldLabels.Provider>
  );
  const view = render(app(true));
  expect(screen.getByText('Sparte · industry, Ort · city')).toBeTruthy();
  expect(
    screen.getByText(
      'Sparte · crmCompanies.industry → Ort · crmCompanies.city',
    ),
  ).toBeTruthy();
  expect(
    screen.getByText('crmCompanies.industry → crmCompanies.industry'),
  ).toBeTruthy();
  view.rerender(app(false));
  expect(view.container.textContent).not.toContain('Sparte');
  expect(view.container.textContent).not.toContain('Ort ·');
  expect(version).toEqual(before);
});

import { mappingOptions } from '../../client/pages/settings/office-mapping-options.js';
it('rejects stale profile keys and type or permission changes in both selectors', () => {
  const menu = mappingOptions([], [table], false);
  const row = d.mapping[0];
  expect(menu.choice('source', row)?.value).toBe('Lager.Menge');
  expect(menu.choice('field', row)?.value).toBe('Menge');
  expect(menu.change('field', 'profile:t:b', row)).toEqual({
    table: 'Lager',
    field: 'Stückzahl',
    binding: { table: 't', field: 'b', type: field.type },
  });
  expect(menu.change('field', 'Stückzahl', row)).toBeUndefined();
  expect(menu.change('source', 'Lager.Menge', row)).toBeUndefined();
  for (const change of [
    { archived: true },
    { read: false },
    { type: 'Datum' },
  ]) {
    const changed = mappingOptions(
      [],
      [{ ...table, fields: [{ ...field, ...change }, table.fields[1]] }],
      false,
    );
    expect(changed.choice('field', row)).toBeUndefined();
    expect(changed.choice('source', row)).toBeUndefined();
  }
  const protectedMenu = mappingOptions(
    [],
    [{ ...table, fields: [{ ...field, protected: true }, table.fields[1]] }],
    false,
  );
  expect(protectedMenu.choice('source', row)?.value).toBe('Lager.Menge');
  expect(protectedMenu.change('field', 'profile:t:a', row)).toBeUndefined();
});

it('projects historical mappings by their stored IDs and does not rebind after type or access changes', () => {
  const historical = fresh('workflow');
  historical.definition = { ...historical.definition, ...d };
  const entry = historical.definition.mapping[0];
  const saved = structuredClone(entry);
  const moved = {
    ...table,
    fields: [
      { ...field, name: 'Neue Einheit' },
      { ...table.fields[1], name: 'Menge' },
    ],
  };
  const summary = (custom: (typeof moved)[]) => (
    <MappingSummary version={historical} tables={[]} custom={custom} />
  );
  const view = render(summary([moved]));
  expect(
    screen.getByText('Lager.Neue Einheit → Lager.Neue Einheit'),
  ).toBeTruthy();
  view.rerender(
    summary([
      {
        ...moved,
        fields: [{ ...moved.fields[0], type: 'Dezimalzahl' }, moved.fields[1]],
      },
    ]),
  );
  expect(view.container.textContent).not.toContain('Lager.Menge');
  expect(view.container.textContent?.split(' → ')).toEqual([
    expect.stringMatching(
      /^Lager\.Neue Einheit · (Datentyp geändert|Type changed)/,
    ),
    expect.stringMatching(
      /^Lager\.Neue Einheit · (Datentyp geändert|Type changed)/,
    ),
  ]);
  view.rerender(summary([]));
  expect(view.container.textContent).not.toContain('Lager');
  expect(historical.definition.mapping[0]).toEqual(saved);
});
