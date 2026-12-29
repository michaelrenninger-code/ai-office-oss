import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { NextEvidence } from '../../client/pages/settings/next-evidence.js';

const longName = 'LangBezeichneterPrüfbelegImSynthetischenRegister'.repeat(5);
const root = {
  id: 'case',
  domain: 'reference',
  sheet: 'VORGÄNGE',
  sourceKey: 'P-01',
  headers: ['Belegname', 'Einzelwert'],
  values: [longName, longName],
  line: 12,
  stamp: '2027-01-03',
  taskKey: 'synthetic-task',
  work: { revision: 0, note: '', changes: {}, changedAt: '' },
};
const child = {
  ...root,
  id: 'detail',
  sheet: 'AUFGABEN',
  sourceKey: 'P-02',
  values: ['Synthetischer Aufgabenbeleg', 'Vollständiger Belegwert'],
  taskKey: '',
};
vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useLiveSessionUserId: () => 'synthetic-reader',
  useEvidenceQuery: (request: string, enabled = true) =>
    enabled
      ? {
          data: {
            rows: [request.includes('field=taskKey') ? child : root],
            more: false,
          },
        }
      : {},
}));
vi.mock('#components/crm/directory-data', () => ({ useDirectory: () => ({}) }));

it('returns from a linked evidence record to the same opened source and action', async () => {
  const user = userEvent.setup();
  await renderWithApp(<NextEvidence field='sheet' value='VORGÄNGE' />, {
    locale: 'en-US',
    application: { namespace: 'crm', resources: enUS },
    fetch: answerApi(() => new Response(null, { status: 404 })),
  });
  const original = screen.getByRole('button', { name: /P-01/ });
  await user.click(original);
  await user.click(screen.getByRole('button', { name: 'Aufgabenbelege' }));
  const childTrigger = await screen.findByRole('button', { name: /P-02/ });
  await user.click(childTrigger);
  expect(screen.getByText('Vollständiger Belegwert')).toBeVisible();

  await user.click(screen.getByRole('button', { name: 'Zurück' }));
  const returned = await screen.findByRole('button', { name: /P-01/ });
  expect(returned).toHaveAttribute('aria-expanded', 'true');
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Aufgabenbelege' }),
    ).toHaveFocus(),
  );
  expect(
    screen
      .getAllByText(longName)
      .every((item) => item.textContent === longName),
  ).toBe(true);
});
