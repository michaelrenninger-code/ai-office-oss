import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferValue } from './helpers/transfer-select.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { FormulaReport } from '../../client/pages/settings/office-formula-report.js';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../client/components/crm/api.js', () => ({ useCrmApi: () => api }));

const requestScope = {
  profileId: 'profile',
  tableId: 'table',
  revision: 3,
  fieldIds: ['field'],
  locale: 'de-DE',
};
const result = {
  profileId: 'profile',
  revision: 3,
  count: 1,
  groups: [{ unit: 't', count: 1 }],
  rows: [
    {
      tableId: 'table',
      tableName: 'Ladung',
      fieldId: 'field',
      fieldName: 'Gesamtmasse',
      result: {
        ok: true,
        value: '0.667',
        unit: 't',
        rounded: true,
        numerator: '2',
        denominator: '3',
      },
    },
  ],
  canExport: false,
};

beforeEach(() => {
  api.mockReset();
});

it('runs the current table report on explicit submission with exact filters', async () => {
  const user = userEvent.setup();
  api.mockResolvedValue({ data: result });
  render(<FormulaReport {...requestScope} />);
  const trigger = screen.getByRole('button', { name: 'Formelbericht' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  await user.tab();
  await user.keyboard('{Enter}');
  expect(api).not.toHaveBeenCalled();

  await user.type(
    screen.getByLabelText('Tabellenname, Feldname oder Menge'),
    ' Masse ',
  );
  await user.type(screen.getByLabelText('Grenzwert'), '0,75');
  await user.click(screen.getByRole('button', { name: 'Bericht abrufen' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Wähle die Einheit des Grenzwerts.',
  );
  expect(api).not.toHaveBeenCalled();

  await chooseTransferValue(
    user,
    screen.getByLabelText('Ergebniseinheit'),
    't',
  );
  await chooseTransferValue(user, screen.getByLabelText('Vergleich'), 'lte');
  await chooseTransferValue(
    user,
    screen.getByLabelText('Werte in passenden Einheiten sortieren'),
    'asc',
  );
  await user.click(screen.getByRole('button', { name: 'Bericht abrufen' }));
  const [path] = api.mock.calls[0];
  const [endpoint, query] = String(path).split('?');
  expect(endpoint).toBe('systemSettings/officeProfile/formulaResults');
  expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
    profileId: 'profile',
    tableId: 'table',
    search: 'Masse',
    unit: 't',
    threshold: '0.75',
    comparison: 'lte',
    order: 'asc',
  });
  expect(await screen.findByText('Gesamtmasse')).toBeVisible();
  expect(screen.getByText('≈ 0,667 t')).toBeVisible();
  expect(screen.getByText('t · 1')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'JSON herunterladen' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Exakter Wert' }));
  expect(screen.getByText('2/3 t')).toBeVisible();

  await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
  expect(screen.queryByText('Gesamtmasse')).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});

it('filters a business-record report by currency and preserves its exact amount', async () => {
  const user = userEvent.setup();
  const row = {
    ...result.rows[0],
    fieldName: 'Umsatzanteil',
    recordId: 'company-record',
    recordName: 'Synthetisches Unternehmen',
    recordRevision: 2,
    result: {
      ok: true,
      value: '617.20',
      unit: 'EUR',
      rounded: false,
      numerator: '3086',
      denominator: '5',
    },
  };
  api.mockResolvedValue({
    data: { ...result, groups: [{ unit: 'EUR', count: 1 }], rows: [row] },
  });
  render(
    <FormulaReport
      standalone
      profileId='profile'
      tableId='table'
      records={{
        recordId: row.recordId,
        recordName: row.recordName,
        revision: 3,
        recordLink: () => '?record',
      }}
      accessGeneration={{ current: 0 }}
      locale='de-DE'
    />,
  );
  expect(await screen.findByText('617,20 EUR')).toBeVisible();
  await chooseTransferValue(
    user,
    screen.getByLabelText('Ergebniseinheit'),
    'EUR',
  );
  await user.type(screen.getByLabelText('Grenzwert'), '618,01');
  await user.click(screen.getByRole('button', { name: 'Bericht abrufen' }));
  expect(await screen.findByText('Umsatzanteil')).toBeVisible();
  expect(screen.getByText('EUR · 1')).toBeVisible();
  expect(
    Object.fromEntries(
      new URLSearchParams(String(api.mock.lastCall?.[0]).split('?')[1]),
    ),
  ).toEqual({
    profileId: 'profile',
    tableId: 'table',
    view: 'records',
    recordId: row.recordId,
    unit: 'EUR',
    threshold: '618.01',
    comparison: 'lt',
  });
});

it('discards late results after a filter change, close or revision change', async () => {
  const user = userEvent.setup();
  let resolve!: (response: { data: typeof result }) => void;
  api.mockImplementation(
    () =>
      new Promise<{ data: typeof result }>((done) => {
        resolve = done;
      }),
  );
  const view = render(<FormulaReport key='3' {...requestScope} />);
  const trigger = screen.getByRole('button', { name: 'Formelbericht' });
  await user.click(trigger);
  const run = () =>
    user.click(screen.getByRole('button', { name: 'Bericht abrufen' }));

  await run();
  await user.type(
    screen.getByLabelText('Tabellenname, Feldname oder Menge'),
    'x',
  );
  expect(api.mock.calls[0][4].aborted).toBe(true);
  await act(async () => resolve({ data: result }));
  expect(screen.queryByText('Gesamtmasse')).toBeNull();

  await run();
  await user.click(trigger);
  expect(api.mock.calls[1][4].aborted).toBe(true);
  await act(async () => resolve({ data: result }));
  await user.click(trigger);
  expect(screen.queryByText('Gesamtmasse')).toBeNull();

  await run();
  view.rerender(<FormulaReport key='4' {...requestScope} revision={4} />);
  expect(api.mock.calls[2][4].aborted).toBe(true);
  await act(async () => resolve({ data: result }));
  expect(screen.queryByText('Gesamtmasse')).toBeNull();
  expect(screen.getByRole('button', { name: 'Formelbericht' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});

it('starts a new authorized export and clears the preview if it is refused', async () => {
  const user = userEvent.setup();
  api
    .mockResolvedValueOnce({ data: { ...result, canExport: true } })
    .mockRejectedValueOnce(new Error('Forbidden'));
  render(<FormulaReport {...requestScope} locale='en-US' />);
  await user.click(screen.getByRole('button', { name: 'Formula report' }));
  await user.click(screen.getByRole('button', { name: 'Run report' }));
  await user.click(
    await screen.findByRole('button', { name: 'Download JSON' }),
  );

  const [path] = api.mock.calls[1];
  expect(
    Object.fromEntries(new URLSearchParams(String(path).split('?')[1])),
  ).toEqual({
    profileId: 'profile',
    tableId: 'table',
    purpose: 'export',
  });
  await waitFor(() => {
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The JSON file could not be downloaded.',
    );
    expect(screen.queryByText('Gesamtmasse')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download JSON' })).toBeNull();
  });
});

it('rejects a response outside the open table revision', async () => {
  const user = userEvent.setup();
  api.mockResolvedValue({ data: { ...result, revision: 4, canExport: true } });
  render(<FormulaReport {...requestScope} locale='en-US' />);
  await user.click(screen.getByRole('button', { name: 'Formula report' }));
  await user.click(screen.getByRole('button', { name: 'Run report' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The report no longer matches the open table revision.',
  );
  expect(screen.queryByText('Gesamtmasse')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Download JSON' })).toBeNull();
});

it.each([
  { recordRevision: 3, recordName: 'North' },
  { recordRevision: 2, recordName: 'Changed' },
])('rejects a stale single-record result %o', async (different) => {
  api.mockResolvedValue({
    data: {
      ...result,
      rows: [{ ...result.rows[0], recordId: 'key', ...different }],
    },
  });
  render(
    <FormulaReport
      standalone
      profileId='profile'
      tableId='table'
      records={{
        recordId: 'key',
        recordName: 'North',
        recordRevision: 2,
        revision: 3,
        recordLink: () => '?record',
      }}
      accessGeneration={{ current: 0 }}
      locale='en-US'
    />,
  );
  expect(
    await screen.findByText('The report could not be loaded.'),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: /Export/u })).toBeNull();
});
