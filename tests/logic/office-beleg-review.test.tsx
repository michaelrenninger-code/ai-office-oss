// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { commercialPrice } from '../fixtures/office-beleg-commercial.js';
import { EvidenceReview } from '../../client/pages/settings/office-beleg-review.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
const api = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmApi: () => api,
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
}));
afterEach(() => {
  cleanup();
  api.mockReset();
});
const v = {
  flowId: 'flow',
  sequence: 1,
  revision: 1,
  definition: { profileId: 'profile' },
} as Version;
const view = {
  facts: [],
  labels: [],
  invitations: [],
  rows: [],
  mail: { hits: [], missing: '', limit: false },
  caseView: { choices: [], status: [], history: [], steps: [], refresh: [] },
  choices: ['01', '02'].map((id) => ({
    id,
    operation: 'field',
    detail: { rowId: id },
  })),
};
const review = (status: string, revision: number) => ({
  data: {
    status,
    revision,
    id: 'review',
    receipts: status === 'completed' ? ['receipt'] : [],
  },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
function open() {
  render(<EvidenceReview version={v} />);
  fireEvent.click(screen.getByText('Belege und Freigabe prüfen'));
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'relationship' },
  });
  fireEvent.click(screen.getByText('Quellen prüfen'));
}
it('posts only selected references and separates confirmation from execution', async () => {
  api
    .mockResolvedValueOnce({ data: view })
    .mockResolvedValueOnce(review('proposed', 1))
    .mockResolvedValueOnce(review('confirmed', 2))
    .mockResolvedValueOnce(review('completed', 3));
  open();
  fireEvent.click(await screen.findByRole('checkbox', { name: /Zeile 02/ }));
  fireEvent.click(screen.getByText('Auswahl vorlegen'));
  fireEvent.click(await screen.findByText('Persönlich bestätigen'));
  expect(api.mock.calls[1][2].choices).toEqual(['02']);
  expect(api.mock.calls[1][2]).not.toHaveProperty('payload');
  expect(api.mock.calls[2][2].command.action).toBe('confirm');
  fireEvent.click(await screen.findByText('Auswahl übernehmen'));
  expect(await screen.findByText(/1 Wirkung/)).toBeTruthy();
  expect(api.mock.calls[3][2].command).toEqual({
    id: 'review',
    revision: 2,
    action: 'execute',
  });
});
it('clears private results on relationship change and hides revoked actions', async () => {
  api
    .mockResolvedValueOnce({ data: view })
    .mockRejectedValueOnce(Error('denied'));
  open();
  await screen.findByRole('checkbox', { name: /Zeile 02/ });
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'other' },
  });
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  fireEvent.click(screen.getByText('Quellen prüfen'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Auswahl vorlegen')).toBeNull();
});

it('withdraws an open evidence review and ignores its pending response when the profile changes', async () => {
  const delayed = deferred<{ data: typeof view }>();
  api
    .mockResolvedValueOnce({ data: view })
    .mockReturnValueOnce(delayed.promise)
    .mockRejectedValueOnce(Error('denied'));
  open();
  await screen.findByRole('checkbox', { name: /Zeile 02/ });
  fireEvent.click(screen.getByText('Quellen prüfen'));
  act(() => withdrawTrialAccess(v.definition.profileId));
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  await act(async () => delayed.resolve({ data: view }));
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  fireEvent.click(screen.getByText('Quellen prüfen'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Auswahl vorlegen')).toBeNull();
});
it('displays exact prices and evidence locations without offering a price action', async () => {
  api.mockResolvedValueOnce({
    data: {
      ...view,
      rows: [{ orderId: 'Auftrag A', lineId: 'A', values: {} }],
      questions: [
        {
          fileId: 'Q',
          name: 'Papier.pdf',
          reason: 'pricing',
          version: 'v2',
          pages: [2],
        },
      ],
      priceReviews: [
        {
          orderId: 'Auftrag A',
          fileId: 'Q',
          version: 'v2',
          lineId: 'A',
          revision: 4,
          location: { page: 2, line: 7, column: 8 },
          amounts: {
            currency: 'CHF',
            scale: 2,
            total: '9007199254740993',
            delivered: '42',
            open: '9007199254740951',
          },
          quantities: { ordered: 12, unit: 'Bogen', delivered: 2, open: 10 },
          threshold: 'equal',
          fingerprint: 'binding',
        },
      ],
    },
  });
  open();
  expect(await screen.findByText(/90\.071\.992\.547\.409,93 CHF/)).toBeTruthy();
  expect(screen.getByText(/2 Bogen · 0,42 CHF/)).toBeTruthy();
  expect(screen.getByText(/Seite 2 · Zeile 7 · Spalte 8/)).toBeTruthy();
  expect(screen.getByText('Genau am Grenzwert')).toBeTruthy();
  expect(screen.queryByText(/Unlesbare/)).toBeNull();
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
});

it('shows only outstanding steps after resuming an earlier review in a different click order', async () => {
  api.mockResolvedValueOnce({ data: view }).mockResolvedValueOnce({
    data: { ...review('proposed', 1).data, pendingChoices: ['01'] },
  });
  open();
  fireEvent.click(await screen.findByRole('checkbox', { name: /Zeile 02/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Zeile 01/ }));
  fireEvent.click(screen.getByText('Auswahl vorlegen'));
  await screen.findByText('Persönlich bestätigen');
  expect(api.mock.calls[1][2].choices).toEqual(['02', '01']);
  expect(screen.queryByRole('checkbox', { name: /Zeile 02/ })).toBeNull();
  expect(screen.getByRole('checkbox', { name: /Zeile 01/ })).toBeTruthy();
});

it.each(
  [[], ['01'], ['02', '02']].map((pendingChoices) => ({ pendingChoices })),
)(
  'rejects empty, expanded or duplicated pending choices %#',
  async ({ pendingChoices }) => {
    api.mockResolvedValueOnce({ data: view }).mockResolvedValueOnce({
      data: { ...review('proposed', 1).data, pendingChoices },
    });
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Zeile 02/ }));
    fireEvent.click(screen.getByText('Auswahl vorlegen'));
    await screen.findByText(/Zugriff oder Stand geändert/);
    expect(screen.queryByText('Persönlich bestätigen')).toBeNull();
  },
);

it('binds the commercial check to its order and line, opens sources with the keyboard and clears it on revoked access', async () => {
  const projection = {
    ...view,
    rows: [
      { orderId: 'Auftrag A', lineId: '02', revision: 3, values: {} },
      { orderId: 'Auftrag B', lineId: '02', values: {} },
    ],
    priceReviews: [
      commercialPrice,
      {
        ...commercialPrice,
        revision: 2,
        fingerprint: 'outdated',
        amounts: { ...commercialPrice.amounts, total: '88888' },
      },
      {
        ...commercialPrice,
        orderId: 'Fremder Auftrag',
        fingerprint: 'outside',
        amounts: { ...commercialPrice.amounts, total: '99999' },
      },
    ],
    priceIssues: [
      {
        orderId: 'Auftrag B',
        lineId: '02',
        fileId: 'Bestellung-B',
        version: 'v1',
        reason: 'drawing',
      },
    ],
  };
  const delayed = deferred<{ data: typeof projection }>();
  api
    .mockResolvedValueOnce({ data: projection })
    .mockReturnValueOnce(delayed.promise)
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { status: 403 }));
  open();
  const proposal = await screen.findByRole('region', {
    name: /Gegenprobe.*Auftrag A.*02/,
  });
  expect(within(proposal).getByText(/4.001 kg · 79,82 EUR/)).toBeTruthy();
  expect(within(proposal).getByText('69,99 EUR')).toBeTruthy();
  expect(screen.queryByText(/999,99 EUR|888,88 EUR/)).toBeNull();
  expect(
    screen.getByText(/Bestellung-B.*Zeichnungsfassung prüfen/),
  ).toBeTruthy();
  const user = userEvent.setup();
  const disclosure = within(proposal).getByRole('button', {
    name: 'Fundstellen anzeigen',
  });
  disclosure.focus();
  await user.keyboard('{Enter}');
  expect(await within(proposal).findByText(/Gutschrift-A/)).toBeTruthy();
  expect(
    within(proposal).getByText(/Rechnung-A · Fassung 4 · INV-02/),
  ).toBeTruthy();
  expect(
    within(proposal).getByText(/Menge 4001 · Seite 2 · Zeile 4 · Spalte 2/),
  ).toBeTruthy();

  fireEvent.click(screen.getByText('Quellen prüfen'));
  act(() => withdrawTrialAccess(v.definition.profileId));
  expect(
    screen.queryByText(/69,99 EUR|Gutschrift-A|Zeichnungsfassung prüfen/),
  ).toBeNull();
  await act(async () => delayed.resolve({ data: projection }));
  expect(
    screen.queryByText(/69,99 EUR|Gutschrift-A|Zeichnungsfassung prüfen/),
  ).toBeNull();
  fireEvent.click(screen.getByText('Quellen prüfen'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(
    screen.queryByText(/69,99 EUR|Gutschrift-A|Zeichnungsfassung prüfen/),
  ).toBeNull();
});

it('opens the corrected source by version and verifies the same confirmed operation after a lost reply', async () => {
  const draft = { id: 'pdf-v1', name: 'order.pdf', version: 'v1' };
  const correction = { id: 'pdf-v2', name: 'order.pdf', version: 'v2' };
  const earlier = {
    ...view,
    choices: [],
    questions: [
      {
        fileId: draft.id,
        name: draft.name,
        version: draft.version,
        reason: 'credit',
      },
    ],
    positionFiles: [draft],
  };
  const refreshed = {
    ...view,
    choices: [
      {
        id: 'target',
        operation: 'file',
        target: 'local',
        detail: {
          name: correction.name,
          version: correction.version,
          positionReview: [{}],
        },
      },
    ],
    rows: [{ orderId: 'PO-1', lineId: '02', revision: 4, values: {} }],
    positionFiles: [correction],
  };
  api
    .mockResolvedValueOnce({ data: earlier })
    .mockResolvedValueOnce({ data: earlier })
    .mockResolvedValueOnce({ data: { sourceRevision: 2, revoked: false } })
    .mockResolvedValueOnce({ data: refreshed })
    .mockResolvedValueOnce({
      data: {
        ...refreshed,
        positionEvidence: {
          fileId: correction.id,
          version: correction.version,
          messageId: 'original-mail',
          digest: 'digest',
          orderId: 'PO-1',
          pagination: 'sections',
          lines: [
            {
              lineId: '02',
              revision: 4,
              fields: {
                quantity: { raw: '12000', page: 2, line: 1, column: 5 },
                price: { raw: '19,95', page: 2, line: 1, column: 8 },
              },
            },
          ],
        },
        priceReviews: [
          {
            orderId: 'PO-1',
            fileId: correction.id,
            version: correction.version,
            lineId: '02',
            revision: 4,
            location: { page: 2, line: 1, column: 8 },
            amounts: {
              currency: 'EUR',
              scale: 2,
              total: '23940',
              delivered: '9975',
              open: '13965',
              credited: '2500',
              netDelivered: '7475',
            },
            quantities: {
              ordered: 12000,
              delivered: 5000,
              open: 7000,
              unit: 'Stück',
            },
            fingerprint: 'amounts',
          },
        ],
      },
    })
    .mockResolvedValueOnce(review('proposed', 1))
    .mockResolvedValueOnce(review('confirmed', 2))
    .mockRejectedValueOnce(Error('lost response'))
    .mockResolvedValueOnce(review('completed', 3))
    .mockResolvedValueOnce({
      data: {
        ...refreshed,
        choices: [],
        archive: [
          {
            ...correction,
            folder: 'test-folder',
            reviewReceipt: 'receipt',
            digest: 'digest',
          },
        ],
      },
    });
  open();
  fireEvent.click(
    await screen.findByRole('button', { name: /Feldherkunft.*v1/ }),
  );
  expect(await screen.findByText(/keine belegten Felder/)).toBeTruthy();
  expect(
    screen.getByText('Gutschrift, Währung und Bezug zur Lieferung abgleichen.'),
  ).toBeTruthy();
  expect(api.mock.calls[1][2].filter).toMatchObject({
    positionFileId: 'pdf-v1',
  });
  fireEvent.click(screen.getByText('Bereitgestellten Quellenstand anwenden'));
  await screen.findByText(/Quellenstand 2 übernommen/);
  fireEvent.click(screen.getByText('Quellen prüfen'));
  fireEvent.click(
    await screen.findByRole('button', { name: /Feldherkunft.*v2/ }),
  );
  expect(
    await screen.findByText('Abschnitt 2 · Zeile 1 · Spalte 8'),
  ).toBeTruthy();
  expect(screen.getByText('12000')).toBeTruthy();
  expect(screen.getByText('19,95')).toBeTruthy();
  expect(screen.getByText('25,00 EUR')).toBeTruthy();
  expect(screen.getByText('74,75 EUR')).toBeTruthy();
  expect(api.mock.calls[4][2].filter).toMatchObject({
    positionFileId: 'pdf-v2',
  });
  fireEvent.click(
    screen.getByRole('checkbox', { name: /Prüfbeleg im Testarchiv ablegen/ }),
  );
  fireEvent.click(screen.getByText('Auswahl vorlegen'));
  fireEvent.click(await screen.findByText('Persönlich bestätigen'));
  fireEvent.click(await screen.findByText('Auswahl übernehmen'));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Das Ergebnis ist offen',
  );
  fireEvent.click(screen.getByText('Ergebnis abgleichen'));
  expect(await screen.findByText('1 Wirkung belegt')).toBeTruthy();
  expect(api.mock.calls[8][2]).toEqual(api.mock.calls[7][2]);
  fireEvent.click(screen.getByText('Prüfbeleg zurücklesen'));
  expect(await screen.findByText('Prüfbeleg zurückgelesen')).toBeTruthy();
  expect(screen.getByText('Quittung receipt')).toBeTruthy();
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
});
