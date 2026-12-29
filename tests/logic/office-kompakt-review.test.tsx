// @vitest-environment jsdom
import { afterEach, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { EvidenceReview } from '../../client/pages/settings/office-beleg-review.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
const api = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmApi: () => api,
  useCrmQuery: () => ({
    data: {
      'office.r14.p.3.0': { 'Diktat anbieten': 'Ja' },
      'office.r14.p.preview': { voiceService: '1' },
      'office.r14.p.sample': { allowVoice: '1' },
    },
  }),
}));
afterEach(() => vi.useRealTimers());
it('T21/T34 forwards historical filter, selects identical draft via text and simulated dictation, clears private results on revocation', async () => {
  vi.setSystemTime(new Date(2026, 0, 1, 12));
  const v = fresh('automation');
  v.definition.profileId = 'p';
  v.definition.goals = ['O4'];
  v.active = true;
  v.sequence = 1;
  const { rerender } = render(<EvidenceReview version={v} />);
  const data = {
    facts: [],
    labels: [],
    invitations: [],
    rows: [],
    mail: { hits: [], missing: '', limit: false },
    identity: { company: 'Nord', validFrom: 1 },
    knowledge: {
      documentId: 'sheet',
      version: '1',
      location: 'P1',
      text: 'Limit 10',
    },
    caseView: { choices: [], status: [], history: [], steps: [], refresh: [] },
    choices: [
      {
        id: 'one',
        operation: 'draft',
        detail: {
          orderId: 'A',
          accountId: 'Konto',
          signature: 'S',
          recipientId: 'Ricardo',
          lines: ['01', '02'],
          attachments: [{ id: 'pdf' }],
        },
      },
    ],
  };
  api.mockResolvedValueOnce({ data });
  const click = (s: string) => fireEvent.click(screen.getByText(s));
  click('Belege und Freigabe prüfen');
  click('Suchbereich');
  const change = (s: string, value: string) =>
    fireEvent.change(screen.getByLabelText(s), { target: { value } });
  change('Kundenbeziehung', 'r');
  change('Wissensdokument-ID', 'sheet');
  fireEvent.click(screen.getByLabelText('Wissensstand am Tagesbeginn (UTC)'));
  fireEvent.click(screen.getByRole('button', { name: /January 2nd, 2026/i }));
  click('Quellen prüfen');
  await screen.findByText(/Limit 10/);
  expect(api.mock.calls[0][2].filter).toMatchObject({
    at: Date.UTC(2026, 0, 2),
    documentId: 'sheet',
  });
  change('Weiterleitung an Empfänger-ID', 'Weiterleiten an Ricardo');
  click('Weiterleitung prüfen');
  const item = screen.getByRole('checkbox');
  expect(item.getAttribute('aria-checked')).toBe('true');
  click('Diktat simulieren · erstes Ziel');
  expect(item.getAttribute('aria-checked')).toBe('false');
  click('Weiterleitung prüfen');
  expect(item.getAttribute('aria-checked')).toBe('true');
  expect(api).toHaveBeenCalledTimes(1);
  api.mockResolvedValueOnce({
    data: { id: 'id', status: 'proposed', revision: 1, receipts: [] },
  });
  click('Auswahl vorlegen');
  await screen.findByText('Persönlich bestätigen');
  expect(api.mock.calls[1][2].choices).toEqual(['one']);
  rerender(<EvidenceReview version={{ ...v, knowledgeReview: true }} />);
  expect(screen.queryByText(/Limit 10/)).toBeNull();
  expect(screen.queryByText('Persönlich bestätigen')).toBeNull();
});
