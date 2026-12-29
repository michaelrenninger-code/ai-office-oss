import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { EvidenceReview } from '../../client/pages/settings/office-beleg-review.js';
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
const version = {
  flowId: 'flow',
  sequence: 3,
  revision: 3,
  definition: { profileId: 'profile' },
} as Version;
const run = {
  id: 'review-A',
  revision: 2,
  flowId: 'flow',
  definitionRevision: 1,
  sequence: 1,
  sourceVersions: ['4'],
  ruleVersions: ['7'],
  status: 'confirmed',
};
const continueLabel = 'Ergebnis abgleichen und ausdrücklich fortsetzen';
function sources(
  reviews: (typeof run & { lastReceipt?: string })[],
  pauses?: { id: string; reason: 'reply' | 'source' }[],
) {
  return {
    data: {
      facts: [],
      labels: [],
      invitations: [],
      rows: [],
      choices: [],
      mail: { hits: [], missing: '', limit: false },
      caseView: {
        choices: [],
        status: [],
        history: [],
        steps: [],
        refresh: [],
        recovery: {
          profileId: 'profile',
          relationshipId: 'relationship',
          reviews,
          pauses,
        },
      },
    },
  };
}
async function load(user: ReturnType<typeof userEvent.setup>) {
  render(<EvidenceReview version={version} />);
  await user.click(screen.getByText('Belege und Freigabe prüfen'));
  await user.type(screen.getByLabelText('Kundenbeziehung'), 'relationship');
  await user.click(screen.getByText('Quellen prüfen'));
  await screen.findByRole('heading', { name: 'Manuelle Aufträge' });
}
it('F1 · reads the original version after reopening and requires another explicit click', async () => {
  const user = userEvent.setup();
  api
    .mockResolvedValueOnce(sources([run]))
    .mockRejectedValueOnce(Error('unknown target status'))
    .mockResolvedValueOnce(sources([run]))
    .mockResolvedValueOnce({
      data: {
        id: run.id,
        revision: 3,
        status: 'completed',
        receipts: ['stable-receipt'],
      },
    });
  await load(user);
  expect(api).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Definition.*V1.*#1/)).toBeTruthy();
  expect(screen.getByText(/Quellfassung 4.*Regelfassung 7/)).toBeTruthy();
  expect(screen.getByText(/Keine Ausführung quittiert/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: continueLabel }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Ausführung ungeklärt',
  );
  expect(screen.queryByRole('button', { name: continueLabel })).toBeNull();
  expect(api).toHaveBeenCalledTimes(2);

  cleanup();
  await load(user);
  expect(api).toHaveBeenCalledTimes(3);
  await user.click(screen.getByRole('button', { name: continueLabel }));
  expect(await screen.findByText('stable-receipt')).toBeTruthy();
  expect(api).toHaveBeenNthCalledWith(
    4,
    'systemSettings/officeEvidence',
    'POST',
    {
      action: 'review',
      profileId: 'profile',
      relationshipId: 'relationship',
      command: { id: 'review-A', revision: 2, action: 'execute' },
    },
  );
  expect(screen.queryByRole('button', { name: continueLabel })).toBeNull();
});
it('F1 · shows the old definition and last receipt without offering a blocked continuation', async () => {
  const user = userEvent.setup();
  api.mockResolvedValueOnce(
    sources([
      { ...run, status: 'completed', lastReceipt: 'stored-receipt' },
      { ...run, id: 'review-B', status: 'forbidden' },
      { ...run, id: 'review-C', status: 'versionChanged' },
    ]),
  );
  await load(user);
  expect(screen.getByText('stored-receipt')).toBeTruthy();
  expect(screen.getByText(/Berechtigung fehlt/)).toBeTruthy();
  expect(
    screen.getByText(/ursprüngliche Definition ist nicht aktiv/),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: continueLabel })).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});

it('F1/E1 · displays an unresolved reply without offering to continue after reopening', async () => {
  const user = userEvent.setup();
  const response = sources(
    [{ ...run, status: 'blocked' }],
    [{ id: 'Wiedervorlage-1', reason: 'reply' }],
  );
  api.mockResolvedValue(response);
  await load(user);
  expect(screen.getByText('Wiedervorlage-1')).toBeTruthy();
  expect(screen.getByText(/Rückmeldung manuell prüfen/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: continueLabel })).toBeNull();
  cleanup();
  await load(user);
  expect(screen.getByText(/Rückmeldung manuell prüfen/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: continueLabel })).toBeNull();
  expect(api.mock.calls.map((call) => call[2].action)).toEqual([
    'view',
    'view',
  ]);
});
