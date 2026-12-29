// @vitest-environment jsdom
import {
  createTestI18nRuntime,
  TestI18nProvider,
} from '@nocobase/i18n/testing';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { EvidenceReview } from '../../client/pages/settings/office-beleg-review.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import type { CommercialSelection } from '../../server/providers/crm/office-commercial-review.js';

const { api, locale } = vi.hoisted(() => ({
  api: vi.fn(),
  locale: { language: 'de-DE' },
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmApi: () => api,
  useCrmText: () => ({ language: locale.language, text: (key: string) => key }),
}));
afterEach(() => {
  cleanup();
  api.mockReset();
  locale.language = 'de-DE';
});

const version = {
  flowId: 'flow',
  sequence: 1,
  revision: 1,
  definition: { profileId: 'profile' },
} as Version;
const projection = {
  version: '4',
  facts: [],
  labels: [],
  invitations: [],
  rows: [
    { orderId: 'Warehouse cable', lineId: '01', values: {} },
    { orderId: 'Warehouse cable', lineId: '02', values: {} },
    { orderId: 'Spare parts', lineId: '03', values: {} },
  ],
  mail: { hits: [], missing: '', limit: false },
  caseView: { choices: [], status: [], history: [], steps: [], refresh: [] },
  choices: [],
};
const policy = {
  invoiceDays: 11,
  deliveryToleranceDays: 4,
  reportStartDay: 6,
  reportEndDay: 10,
  reportFreshMinutes: 45,
  timeZone: 'America/New_York',
};
function response(selection: CommercialSelection, sourceVersion = '4') {
  return {
    data: {
      version: sourceVersion,
      commercial: {
        ...selection,
        lines: [
          {
            lineId: '01',
            unit: 'm',
            cancelledQuantity: 0,
            window: { from: '2026-04-04', until: '2026-04-12' },
            delivery: { delivered: 18, open: 12, excess: 0, entries: [] },
            invoice: {
              invoiced: 0,
              open: 18,
              status: 'due',
              dueDay: '2026-04-19',
              entries: [],
            },
          },
        ],
        report: {
          from: '2026-03-01',
          until: '2026-03-31',
          freshness: 'stale',
          inWindow: false,
          lines: [],
        },
      },
    },
  };
}

const i18n = await createTestI18nRuntime({ locale: 'de-DE' });
function open() {
  render(
    <TestI18nProvider runtime={i18n}>
      <EvidenceReview version={version} />
    </TestI18nProvider>,
  );
  fireEvent.click(screen.getByText('Belege und Freigabe prüfen'));
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'relation' },
  });
  fireEvent.click(screen.getByText('Quellen prüfen'));
}
async function choose(order: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox'));
  await user.click(await screen.findByRole('option', { name: order }));
}
function field(name: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
}
function enterPolicy() {
  field(/Rechnungsfrist/, '11');
  field(/Liefertoleranz/, '4');
  field(/Auswertung ab/, '6');
  field(/Auswertung bis/, '10');
  field(/Maximales Berichts/, '45');
  field(/Zeitzone/, 'America/New_York');
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

it('reads back an authorized order with the six explicitly entered settings', async () => {
  const selection = { orderId: 'Warehouse cable', policy };
  api
    .mockResolvedValueOnce({ data: projection })
    .mockResolvedValueOnce(response(selection));
  open();
  fireEvent.click(await screen.findByText('Lieferungen und Rechnungen prüfen'));
  expect(
    (screen.getByLabelText(/Rechnungsfrist/) as HTMLInputElement).value,
  ).toBe('');
  expect((screen.getByLabelText(/Zeitzone/) as HTMLInputElement).value).toBe(
    '',
  );
  await choose(selection.orderId);
  fireEvent.click(screen.getByRole('button', { name: 'Abgleich starten' }));
  expect(api).toHaveBeenCalledTimes(1);
  expect(
    screen.getAllByText('Ganze Zahl von 0 bis 366 eingeben.'),
  ).toHaveLength(2);
  enterPolicy();
  field(/Auswertung bis/, '5');
  fireEvent.click(screen.getByRole('button', { name: 'Abgleich starten' }));
  expect(api).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/nicht vor dem Beginn/)).toBeTruthy();
  field(/Auswertung bis/, '10');
  fireEvent.click(screen.getByRole('button', { name: 'Abgleich starten' }));
  expect(api.mock.calls[1][2]).toEqual({
    action: 'view',
    profileId: 'profile',
    relationshipId: 'relation',
    filter: { phrase: '', party: '', commercial: selection },
  });
  const result = await screen.findByRole('region', {
    name: /Ergebnis des Belegabgleichs.*Warehouse cable/,
  });
  expect(within(result).getByText(/Rechnung heute fällig/)).toBeTruthy();
  expect(within(result).getByText('12 m')).toBeTruthy();
  expect(within(result).getByText(/Berichtsstand veraltet/)).toBeTruthy();
  field(/Liefertoleranz/, '5');
  expect(
    screen.queryByRole('region', { name: /Ergebnis des Belegabgleichs/ }),
  ).toBeNull();
});

it('ignores a delayed response after settings change and rejects a different returned source revision', async () => {
  const selection = { orderId: 'Warehouse cable', policy };
  const old = deferred<ReturnType<typeof response>>();
  api
    .mockResolvedValueOnce({ data: projection })
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(
      response({ ...selection, policy: { ...policy, invoiceDays: 12 } }, '5'),
    )
    .mockResolvedValueOnce(
      response({ ...selection, policy: { ...policy, invoiceDays: 12 } }),
    );
  open();
  fireEvent.click(await screen.findByText('Lieferungen und Rechnungen prüfen'));
  await choose(selection.orderId);
  enterPolicy();
  fireEvent.click(screen.getByRole('button', { name: 'Abgleich starten' }));
  field(/Rechnungsfrist/, '12');
  expect((api.mock.calls[1][4] as AbortSignal).aborted).toBe(true);
  await act(async () => old.resolve(response(selection)));
  expect(screen.queryByText(/Rechnung heute fällig/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Abgleich starten' }));
  expect(
    await screen.findByText(/Prüfergebnis konnte nicht abgeglichen werden/),
  ).toBeTruthy();
  expect(screen.queryByText(/Rechnung heute fällig/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Abgleich starten' }));
  expect(await screen.findByText(/Rechnung heute fällig/)).toBeTruthy();
  act(() => withdrawTrialAccess(version.definition.profileId));
  expect(screen.queryByText(/Rechnung heute fällig/)).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});

it('shows translated controls and keeps the optional section out of a view with no authorized order', async () => {
  locale.language = 'en-US';
  api
    .mockResolvedValueOnce({ data: { ...projection, rows: [] } })
    .mockResolvedValueOnce({ data: projection });
  open();
  expect(screen.queryByText('Check deliveries and invoices')).toBeNull();
  await act(async () => {});
  expect(screen.queryByText('Check deliveries and invoices')).toBeNull();
  fireEvent.click(screen.getByText('Quellen prüfen'));
  fireEvent.click(await screen.findByText('Check deliveries and invoices'));
  expect(
    screen.getByLabelText(/Invoice due after confirmed delivery/),
  ).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Order to check' })).toBeTruthy();
});
