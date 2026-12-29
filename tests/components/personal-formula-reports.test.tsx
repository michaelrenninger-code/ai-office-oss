import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PersonalFormulaReports } from '../../client/pages/settings/office-formula-report.js';

const request = vi.hoisted(() => vi.fn());
const session = {
  subscribe: () => () => {},
  get: () => ({ data: { user: { id: 'report-reader' } } }),
};

vi.mock('@nocobase/app-client', async (load) => ({
  ...(await load<object>()),
  useService: () => ({ request, useSession: session }),
}));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string) => key,
  }),
}));

const profiles = [
  { profileId: 'first', name: 'First profile' },
  { profileId: 'second', name: 'Second profile' },
  { profileId: 'retired', name: 'Retired profile', inactive: true },
];
const row = {
  tableId: 'table',
  tableName: 'Inventory',
  fieldId: 'field',
  fieldName: 'Total weight',
  result: {
    ok: true,
    value: '2',
    unit: 'kg',
    rounded: false,
    numerator: '2',
    denominator: '1',
  },
};
const result = {
  profileId: 'first',
  revision: 3,
  count: 1,
  groups: [{ unit: 'kg', count: 1 }],
  rows: [row],
  canExport: true,
};
const directoryPath = 'systemSettings/officeDirectory';
const reportPath = 'systemSettings/officeProfile/formulaResults';
const reportQuery = (call: { path: string }) =>
  Object.fromEntries(new URLSearchParams(call.path.split('?')[1]));

let client: QueryClient;
let directory: typeof profiles;
let profileRevision: string;
const readReport = vi.fn();

beforeEach(() => {
  client = new QueryClient();
  directory = profiles;
  profileRevision = 'profile revision';
  readReport.mockReset();
  readReport.mockResolvedValue({ data: result });
  request.mockReset();
  request.mockImplementation(async (call: { path: string }) => {
    if (call.path === 'workspace/accessRevision') return { data: 'revision' };
    if (call.path.startsWith('workspace/accessRevision?formulaProfileId='))
      return { data: profileRevision };
    if (call.path === directoryPath) return { data: directory };
    if (call.path.startsWith(`${reportPath}?`)) return readReport(call);
    throw new Error('Unexpected request');
  });
});

afterEach(() => client.clear());

function openReport(query = '') {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[
          `/reports?scope=mine&section=reports.formulas${query}`,
        ]}
      >
        <PersonalFormulaReports locale='en-US' />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('waits for the authorized profile selection and ignores an inactive link', async () => {
  const user = userEvent.setup();
  openReport('&formulaProfile=retired&formulaTable=table&formulaField=field');

  const chooser = await screen.findByRole('combobox', {
    name: 'Profile for formulas',
  });
  expect(chooser).toHaveAttribute('data-value', '');
  const options = await openTransferSelect(user, chooser);
  expect(options.queryByRole('option', { name: 'Retired profile' })).toBeNull();
  await user.keyboard('{Escape}');
  expect(readReport).not.toHaveBeenCalled();

  await chooseTransferValue(user, chooser, 'first');
  expect(await screen.findByText('Total weight')).toBeVisible();
  expect(screen.getByText('Inventory')).toBeVisible();
  expect(reportQuery(readReport.mock.calls[0][0])).toEqual({
    profileId: 'first',
  });
});

it('opens a verified field drill and reads the whole profile from its return link', async () => {
  const user = userEvent.setup();
  openReport(
    '&formulaProfile=first&formulaTable=table&formulaField=field&formulaSearch=2+kg',
  );
  expect(await screen.findByText('Total weight')).toBeVisible();
  expect(reportQuery(readReport.mock.calls[0][0])).toEqual({
    profileId: 'first',
    tableId: 'table',
    fieldId: 'field',
    search: '2 kg',
  });

  await user.click(
    screen.getByRole('link', { name: 'All formulas in this profile' }),
  );
  await waitFor(() => expect(readReport).toHaveBeenCalledTimes(2));
  expect(reportQuery(readReport.mock.calls[1][0])).toEqual({
    profileId: 'first',
    search: '2 kg',
  });
});

it('drops an open result when a focus recheck removes its profile', async () => {
  openReport('&formulaProfile=first');
  expect(await screen.findByText('Total weight')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Download JSON' })).toBeVisible();

  directory = [profiles[1]];
  await act(async () => window.dispatchEvent(new Event('focus')));

  expect(await screen.findByText('No profile is available.')).toBeVisible();
  expect(screen.queryByText('Total weight')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Download JSON' })).toBeNull();
  expect(readReport).toHaveBeenCalledTimes(1);
});

it('drops an old preview and export action when the profile authority stamp changes', async () => {
  openReport('&formulaProfile=first');
  expect(await screen.findByText('Total weight')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Download JSON' })).toBeVisible();

  profileRevision = 'updated profile authority';
  readReport.mockResolvedValue({
    data: { ...result, count: 0, rows: [], groups: [], canExport: false },
  });
  await act(async () => {
    await client.invalidateQueries({
      queryKey: ['crm', 'report-reader', 'accessRevision', 'first'],
    });
  });

  await waitFor(() => expect(readReport).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Total weight')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Download JSON' })).toBeNull();
});

it('rejects a pending export when the selected profile withdraws access', async () => {
  const user = userEvent.setup();
  let resolve!: (value: { data: typeof result }) => void;
  readReport.mockResolvedValueOnce({ data: result }).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
  try {
    openReport('&formulaProfile=first');
    await user.click(
      await screen.findByRole('button', { name: 'Download JSON' }),
    );
    expect(reportQuery(readReport.mock.calls[1][0])).toEqual({
      profileId: 'first',
      purpose: 'export',
    });

    directory = [];
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('office-r14-access-change', { detail: 'first' }),
      );
      resolve({ data: result });
    });
    expect(await screen.findByText('No profile is available.')).toBeVisible();
    expect(screen.queryByText('Total weight')).toBeNull();
    expect(click).not.toHaveBeenCalled();
  } finally {
    click.mockRestore();
  }
});
