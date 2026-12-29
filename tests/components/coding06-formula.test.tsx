import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import { format } from 'date-fns';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import { FormulaResults } from '../../client/pages/settings/office-formula-field.js';
import { TableDraft } from '../../client/pages/settings/office-table-draft.js';
import { TableEdit } from '../../client/pages/settings/office-table-edit.js';
import type {
  Column,
  FieldOptions,
  NativeFormulaOperand,
  Table,
  useOfficeProfile,
} from '../../client/pages/settings/use-office-profile.js';
import type { Unit } from '../../server/providers/crm/office-measure.js';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ text: (key: string) => key, language: 'de-DE' }),
  useCrmApi: () => api,
  useCrmQuery: () => ({ data: [] }),
}));

const options: FieldOptions = {
  fieldEN: '',
  choices: '',
  currency: '',
  relation: '',
  mandatory: false,
  initial: '',
  recordValue: '',
  visible: ['Leitung'],
  legacy: false,
};
function source(
  index: number,
  name: string,
  value: string,
  unit?: Unit,
): Column {
  return {
    id: 'db838000-0000-4000-8000-' + String(index).padStart(12, '0'),
    name,
    type: 'Dezimalzahl',
    read: true,
    write: false,
    options: {
      ...options,
      recordValue: value,
      ...(unit && {
        measure: { version: 1, original: unit, display: unit, precision: 3 },
      }),
    },
  };
}

const kilograms = source(1, 'Gewicht A', '400', 'kg');
const tonnes = source(2, 'Gewicht B', '0,6', 't');
const litres = source(3, 'Literbeleg', '8', 'l');
const zero = source(4, 'Nullwert', '0');
const missing = source(5, 'Ohne Belegwert', '');
const hidden = source(6, 'Verborgen', '99', 'kg');
const one = source(7, 'Eins', '1');
const three = source(8, 'Drei', '3');
const inputs = [kilograms, tonnes, litres, zero, missing, hidden, one, three];
const existing: Column = {
  ...source(9, 'Gespeicherte Formel', ''),
  type: 'Formel',
  options: {
    ...options,
    formula: {
      version: 1,
      operator: 'add',
      result: 'decimal',
      unit: 't',
      left: kilograms.id,
      right: tonnes.id,
      precision: 3,
      rounding: 'halfAwayFromZero',
    },
  },
};

type Settings = ReturnType<typeof useOfficeProfile>;
function fixture(
  columns: Column[],
  formulaNativeOperands?: readonly NativeFormulaOperand[],
) {
  const table: Table = {
    id: 'table',
    name: 'Synthetische Messwerte',
    kind: 'Eigene Tabelle',
    fields: columns,
  };
  const save = vi.fn<Settings['save']>(async () => true);
  const close = vi.fn();
  const profile = {
    tables: [table],
    permitted: [
      {
        ...table,
        formulaNativeOperands,
        fields: columns.filter((column) => column.id !== hidden.id),
      },
    ],
    busy: false,
    user: 'test-user',
    save,
    reload: vi.fn(),
    data: {
      profileId: 'profile',
      revision: 6,
      role: 'Eigentümer',
      canReadTables: true,
      canChangeTables: true,
      formulaNativeOperands,
      model: { tables: [table], receipts: [] },
    },
  } as unknown as Settings;
  return { table, profile, save, close };
}

const select = (name: string) =>
  screen.getByRole('combobox', { name, exact: true });
const selectFormula = () =>
  within(screen.getByRole('group', { name: 'Formel' }));

it('adds a read-only formula with visible same-table operands and combines kg and t exactly', async () => {
  const user = userEvent.setup();
  const { table, profile, save, close } = fixture(inputs);
  await renderWithApp(
    <main style={{ width: 320 }}>
      <TableDraft
        profile={profile}
        current={table}
        preset={table.name}
        close={close}
      />
    </main>,
    { locale: 'de-DE' },
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Feldname' }),
    'Gesamtgewicht',
  );
  await chooseTransferValue(user, select('Datenart'), 'Formel');
  const formula = selectFormula();
  const left = formula.getByRole('combobox', { name: 'Erstes Feld' });
  const right = formula.getByRole('combobox', { name: 'Zweites Feld' });
  const operands = await openTransferSelect(user, left);
  expect(operands.queryByRole('option', { name: 'Verborgen' })).toBeNull();
  await user.keyboard('{Escape}');
  const units = await openTransferSelect(
    user,
    formula.getByRole('combobox', { name: 'Ergebniseinheit' }),
  );
  expect(units.queryByRole('option', { name: 'EUR' })).toBeNull();
  await user.keyboard('{Escape}');
  expect(
    formula.getByRole('combobox', { name: 'Nachkommastellen' }),
  ).toHaveAttribute('data-value', '3');
  expect(screen.queryByRole('textbox', { name: 'Datensatzwert' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Standardwert' })).toBeNull();
  expect(screen.getByRole('checkbox', { name: 'Ändern' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  const saveButton = screen.getByRole('button', { name: 'Übernehmen' });
  expect(saveButton).toBeDisabled();
  await chooseTransferValue(user, left, kilograms.id);
  await chooseTransferValue(user, right, litres.id);
  await chooseTransferValue(
    user,
    formula.getByRole('combobox', { name: 'Ergebniseinheit' }),
    't',
  );
  expect(
    formula.getByText(
      'Die Einheiten passen für diese Berechnung nicht zusammen.',
    ),
  ).toBeVisible();
  expect(saveButton).toBeDisabled();
  await chooseTransferValue(user, right, tonnes.id);
  expect(formula.getByLabelText('Formelergebnis')).toHaveTextContent(/^1 t$/u);
  expect(save).not.toHaveBeenCalled();
  await user.click(saveButton);
  expect(save).toHaveBeenCalledOnce();
  const change = save.mock.calls[0][0] as { tables: Table[] };
  expect(change.tables[0].fields.at(-1)).toMatchObject({
    type: 'Formel',
    read: true,
    write: false,
    options: {
      initial: '',
      recordValue: '',
      visible: ['Leitung'],
      formula: {
        left: kilograms.id,
        right: tonnes.id,
        operator: 'add',
        unit: 't',
        precision: 3,
        rounding: 'halfAwayFromZero',
      },
    },
  });
});

it('offers the bound currency of an own table field without a CRM original', async () => {
  const amount: Column = {
    ...source(10, 'Lokaler Betrag', '21,105'),
    type: 'Währung',
    options: { ...options, currency: 'EUR', recordValue: '21,105' },
  };
  const { table, profile, save, close } = fixture([amount, one, existing]);
  const user = userEvent.setup();
  await renderWithApp(
    <TableEdit
      table={table}
      profile={profile}
      field={existing}
      close={close}
    />,
    { locale: 'de-DE' },
  );
  const fieldset = selectFormula();
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Erstes Feld' }),
    amount.id,
  );
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Zweites Feld' }),
    one.id,
  );
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Rechenzeichen' }),
    'multiply',
  );
  const unit = fieldset.getByRole('combobox', { name: 'Ergebniseinheit' });
  const units = await openTransferSelect(user, unit);
  expect(units.queryByRole('option', { name: 'USD' })).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferValue(user, unit, 'EUR');
  expect(fieldset.getByLabelText('Formelergebnis')).toHaveTextContent(
    '≈ 21,11 EUR',
  );
  expect(
    fieldset.getByRole('combobox', { name: 'Nachkommastellen' }),
  ).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(save).toHaveBeenCalledOnce();
});

it('confirms a dated directed exchange rate and shows the exact basis with the result', async () => {
  const amount: Column = {
    ...source(11, 'Lokaler Dollarbetrag', '3,50'),
    type: 'Währung',
    options: { ...options, currency: 'USD', recordValue: '3,50' },
  };
  const { table, profile, save, close } = fixture([amount, one, existing]);
  const user = userEvent.setup();
  await renderWithApp(
    <TableEdit
      table={table}
      profile={profile}
      field={existing}
      close={close}
    />,
    { locale: 'de-DE' },
  );
  const fieldset = selectFormula();
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Erstes Feld' }),
    amount.id,
  );
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Zweites Feld' }),
    one.id,
  );
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Rechenzeichen' }),
    'multiply',
  );
  const trigger = fieldset.getByRole('button', {
    name: 'Wechselkurs hinterlegen',
  });
  await user.click(trigger);
  const confirm = fieldset.getByRole('button', {
    name: 'Kursgrundlage übernehmen',
  });
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Ausgangswährung' }),
    'USD',
  );
  await chooseTransferValue(
    user,
    fieldset.getByRole('combobox', { name: 'Zielwährung' }),
    'EUR',
  );
  await user.type(fieldset.getByLabelText('Kurs pro Einheit'), '0,913');
  await user.type(
    fieldset.getByLabelText('Kursquelle'),
    'Synthetischer Kursbeleg',
  );
  expect(confirm).toBeDisabled();
  await user.click(fieldset.getByRole('button', { name: 'Kursdatum' }));
  const today = new Date();
  const day = document.querySelector<HTMLElement>(
    `button[data-day="${today.toLocaleDateString()}"]`,
  );
  expect(day).not.toBeNull();
  await user.click(day!);
  await user.click(confirm);
  expect(
    fieldset.getByRole('button', { name: 'Bestätigter Wechselkurs' }),
  ).toHaveFocus();
  expect(fieldset.getByLabelText('Formelergebnis')).toHaveTextContent(
    '≈ 3,20 EUR',
  );
  await user.click(fieldset.getByRole('button', { name: 'Kursgrundlagen' }));
  expect(fieldset.getByText('1 USD = 0,913 EUR')).toBeVisible();
  expect(
    fieldset.getByText('Synthetischer Kursbeleg ·', { exact: false }),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      options: expect.objectContaining({
        formula: expect.objectContaining({
          unit: 'EUR',
          currencyRate: {
            from: 'USD',
            to: 'EUR',
            rate: '0,913',
            asOf: format(today, 'yyyy-MM-dd'),
            source: 'Synthetischer Kursbeleg',
            confirmed: true,
          },
        }),
      }),
    }),
    6,
  );
});

it('saves an authorized CRM currency formula through the ordinary field editor', async () => {
  const revenue = 'crm:companies.annualRevenue';
  const { table, profile, save, close } = fixture(
    [...inputs, existing],
    [revenue],
  );
  const user = userEvent.setup();
  const editor = (context: Settings) => (
    <TableEdit table={table} profile={context} field={existing} close={close} />
  );
  const app = await renderWithApp(editor(profile), { locale: 'de-DE' });
  const formula = selectFormula();
  const left = formula.getByRole('combobox', { name: 'Erstes Feld' });
  const right = formula.getByRole('combobox', { name: 'Zweites Feld' });
  const unit = formula.getByRole('combobox', { name: 'Ergebniseinheit' });
  const precision = formula.getByRole('combobox', { name: 'Nachkommastellen' });
  const initialOperands = await openTransferSelect(user, left);
  expect(
    initialOperands.getByRole('option', {
      name: 'CRM-Unternehmen · Jahresumsatz',
    }),
  ).toBeVisible();
  expect(
    initialOperands.queryByRole('option', {
      name: 'CRM-Verkaufschance · Betrag',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferValue(user, left, revenue);
  await chooseTransferValue(user, right, one.id);
  await chooseTransferValue(
    user,
    formula.getByRole('combobox', { name: 'Rechenzeichen' }),
    'multiply',
  );
  await chooseTransferValue(user, unit, 'JPY');
  expect(precision).toHaveAttribute('data-value', '0');
  expect(precision).toBeDisabled();
  await chooseTransferValue(user, unit, 'EUR');
  expect(precision).toHaveAttribute('data-value', '2');
  expect(precision).toBeDisabled();
  expect(
    formula.getByText(
      'Das Ergebnis wird im Geschäftsdatensatz mit dem passenden CRM-Original berechnet.',
    ),
  ).toBeVisible();
  expect(formula.queryByLabelText('Formelergebnis')).toBeNull();

  const saveButton = screen.getByRole('button', { name: 'Speichern' });
  const revoked = fixture([...inputs, existing]);
  app.rerender(editor(revoked.profile));
  const revokedOperands = await openTransferSelect(user, left);
  expect(
    revokedOperands.queryByRole('option', {
      name: 'CRM-Unternehmen · Jahresumsatz',
    }),
  ).toBeNull();
  expect(
    revokedOperands.getByRole('option', { name: 'Feld nicht verfügbar' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await user.keyboard('{Escape}');
  expect(saveButton).toBeDisabled();
  app.rerender(editor(profile));
  await user.click(saveButton);
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      action: 'reviseColumn',
      field: existing.id,
      options: expect.objectContaining({
        formula: expect.objectContaining({
          operator: 'multiply',
          left: revenue,
          right: one.id,
          unit: 'EUR',
          precision: 2,
        }),
      }),
    }),
    6,
  );
});

it('blocks a formula that requires two different CRM originals through its dependencies', async () => {
  const revenue = 'crm:companies.annualRevenue';
  const opportunity = 'crm:opportunities.amount';
  const dependent = {
    ...existing,
    id: 'db838000-0000-4000-8000-000000000010',
    name: 'Umsatzanteil',
    options: {
      ...options,
      formula: {
        ...existing.options!.formula!,
        left: revenue,
        right: one.id,
        operator: 'multiply',
        unit: 'EUR',
        precision: 2,
      },
    },
  } as const;
  const { table, profile, close } = fixture(
    [...inputs, existing, dependent],
    [revenue, opportunity],
  );
  const user = userEvent.setup();
  await renderWithApp(
    <TableEdit
      table={table}
      profile={profile}
      field={existing}
      close={close}
    />,
    { locale: 'de-DE' },
  );
  const formula = selectFormula();
  const left = formula.getByRole('combobox', { name: 'Erstes Feld' });
  const right = formula.getByRole('combobox', { name: 'Zweites Feld' });
  await chooseTransferValue(
    user,
    formula.getByRole('combobox', { name: 'Ergebniseinheit' }),
    'EUR',
  );
  await chooseTransferValue(user, left, dependent.id);
  await chooseTransferValue(user, right, opportunity);
  expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  await chooseTransferValue(user, right, revenue);
  expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled();
});

it('updates an existing formula, surfaces missing values and division by zero, and exposes the exact rounded fraction', async () => {
  const user = userEvent.setup();
  const { table, profile, save, close } = fixture([...inputs, existing]);
  await renderWithApp(
    <TableEdit
      table={table}
      profile={profile}
      field={existing}
      close={close}
    />,
    { locale: 'de-DE' },
  );
  expect(select('Datentyp')).toBeDisabled();
  const formula = selectFormula();
  const left = formula.getByRole('combobox', { name: 'Erstes Feld' });
  const right = formula.getByRole('combobox', { name: 'Zweites Feld' });
  expect(formula.getByLabelText('Formelergebnis')).toHaveTextContent(/^1 t$/u);
  await chooseTransferValue(
    user,
    formula.getByRole('combobox', { name: 'Rechenzeichen' }),
    'divide',
  );
  await chooseTransferValue(
    user,
    formula.getByRole('combobox', { name: 'Ergebniseinheit' }),
    'scalar',
  );
  await chooseTransferValue(user, left, one.id);
  await chooseTransferValue(user, right, missing.id);
  expect(
    formula.getByText('Ein Eingabewert oder ein Eingabefeld fehlt.'),
  ).toBeVisible();
  expect(formula.queryByLabelText('Formelergebnis')).toBeNull();
  await chooseTransferValue(user, right, zero.id);
  expect(
    formula.getByText('Division durch null. Es gibt kein Ergebnis.'),
  ).toBeVisible();
  await chooseTransferValue(user, right, three.id);
  expect(formula.getByLabelText('Formelergebnis')).toHaveTextContent(
    /^≈ 0,333$/u,
  );
  const exact = formula.getByRole('button', { name: 'Exakter Wert' });
  exact.focus();
  await user.keyboard('{Enter}');
  expect(formula.getByText('1/3')).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      action: 'reviseColumn',
      field: existing.id,
      newType: undefined,
      options: expect.objectContaining({
        formula: expect.objectContaining({
          operator: 'divide',
          left: one.id,
          right: three.id,
        }),
      }),
    }),
    6,
  );
});

it('preserves a legacy formula field and its original values without offering a migration', async () => {
  const old = {
    ...existing,
    options: { ...options, recordValue: 'historisch' },
  };
  const { table, profile, save, close } = fixture([...inputs, old]);
  const user = userEvent.setup();
  await renderWithApp(
    <TableEdit table={table} profile={profile} field={old} close={close} />,
    { locale: 'de-DE' },
  );
  expect(
    screen.getByText('Für dieses Feld ist keine Formel hinterlegt.'),
  ).toBeVisible();
  expect(screen.queryByRole('combobox', { name: 'Erstes Feld' })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Vorige Formel laden' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      action: 'reviseColumn',
      field: old.id,
      newType: undefined,
      options: old.options,
    }),
    6,
  );
});

it('loads the prior definition as a preview and saves it only with the ordinary field action', async () => {
  const { table, profile, save, close } = fixture([...inputs, existing]);
  const rule = { ...existing.options!.formula!, operator: 'subtract' };
  api
    .mockReset()
    .mockResolvedValue({ data: { previous: { revision: 3, rule } } });
  const user = userEvent.setup();
  await renderWithApp(
    <TableEdit
      table={table}
      profile={profile}
      field={existing}
      close={close}
    />,
    { locale: 'de-DE' },
  );
  const button = screen.getByRole('button', { name: 'Vorige Formel laden' });
  expect(api).not.toHaveBeenCalled();
  button.focus();
  await user.keyboard('{Enter}');
  expect(
    await screen.findByText('Vorige Formel als Entwurf geladen.'),
  ).toBeVisible();
  const [path, method, input] = api.mock.calls[0];
  const [endpoint, query] = String(path).split('?');
  expect(endpoint).toBe('systemSettings/officeProfile/previousFormula');
  expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
    profileId: 'profile',
    tableId: table.id,
    fieldId: existing.id,
    revision: '6',
  });
  expect(method).toBe('GET');
  expect(input).toBeUndefined();
  expect(selectFormula().getByLabelText('Formelergebnis')).toHaveTextContent(
    /^-0,2 t$/u,
  );
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      action: 'reviseColumn',
      field: existing.id,
      options: expect.objectContaining({ formula: rule }),
    }),
    6,
  );
});

it('drops pending history loads after manual edits and revision changes', async () => {
  const { table, profile, save, close } = fixture([...inputs, existing]);
  const response = {
    data: {
      previous: {
        revision: 3,
        rule: { ...existing.options!.formula!, operator: 'subtract' },
      },
    },
  };
  let resolve!: (value: typeof response) => void;
  api.mockReset().mockImplementation(
    () =>
      new Promise<typeof response>((complete) => {
        resolve = complete;
      }),
  );
  const user = userEvent.setup();
  const editor = (context: Settings) => (
    <TableEdit table={table} profile={context} field={existing} close={close} />
  );
  const app = await renderWithApp(editor(profile), { locale: 'de-DE' });
  const load = () =>
    user.click(screen.getByRole('button', { name: 'Vorige Formel laden' }));
  await load();
  const precision = selectFormula().getByRole('combobox', {
    name: 'Nachkommastellen',
  });
  await chooseTransferValue(user, precision, '2');
  expect(api.mock.calls[0][4].aborted).toBe(true);
  await act(async () => resolve(response));
  expect(precision).toHaveAttribute('data-value', '2');
  expect(
    selectFormula().getByRole('combobox', { name: 'Rechenzeichen' }),
  ).toHaveAttribute('data-value', 'add');

  await load();
  app.rerender(editor({ ...profile, data: { ...profile.data!, revision: 7 } }));
  expect(api.mock.calls[1][4].aborted).toBe(true);
  await act(async () => resolve(response));
  expect(
    screen.queryByRole('button', { name: 'Vorige Formel laden' }),
  ).toBeNull();
  expect(screen.queryByText('Vorige Formel als Entwurf geladen.')).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it('leaves the draft unchanged when the server has no previous definition', async () => {
  const { table, profile, save, close } = fixture([...inputs, existing]);
  api.mockReset().mockResolvedValue({ data: { previous: null } });
  const user = userEvent.setup();
  await renderWithApp(
    <TableEdit
      table={table}
      profile={profile}
      field={existing}
      close={close}
    />,
    { locale: 'de-DE' },
  );
  await user.click(screen.getByRole('button', { name: 'Vorige Formel laden' }));
  expect(
    await screen.findByText('Keine vorige Formel verfügbar.'),
  ).toBeVisible();
  expect(selectFormula().getByLabelText('Formelergebnis')).toHaveTextContent(
    /^1 t$/u,
  );
  await user.click(screen.getByRole('button', { name: 'Schließen' }));
  expect(close).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});

it('displays only saved server results for readable formula fields', async () => {
  const inaccessible = {
    ...existing,
    id: hidden.id,
    read: false,
    name: 'Hidden result',
  };
  const result = {
    ok: true,
    unit: 't',
    rounded: false,
    value: '1.000',
    numerator: '1',
    denominator: '1',
  } as const;
  const app = await renderWithApp(
    <FormulaResults
      columns={[existing, inaccessible]}
      results={{ [existing.id]: result, [hidden.id]: result }}
      locale='de-DE'
    />,
    { locale: 'de-DE' },
  );
  expect(
    screen.getByRole('region', { name: 'Formelergebnisse' }),
  ).toBeVisible();
  expect(screen.getByLabelText('Formelergebnis')).toHaveTextContent(/^1 t$/u);
  expect(screen.queryByText('Hidden result')).toBeNull();
  app.rerender(<FormulaResults columns={[existing]} locale='de-DE' />);
  expect(screen.queryByRole('region', { name: 'Formelergebnisse' })).toBeNull();
});
