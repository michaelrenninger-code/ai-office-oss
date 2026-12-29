// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  DossierReview,
  type DossierView,
} from '../../client/pages/settings/office-vorgang-dossier.js';
import { EvidenceReview } from '../../client/pages/settings/office-beleg-review.js';
import type { Version } from '../../client/pages/settings/office-draft.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmApi: () => api,
}));

afterEach(() => {
  cleanup();
  api.mockReset();
});

const version = {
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
  mail: {
    hits: [{ messageId: 'message', offset: 2 }],
    missing: '',
    limit: false,
  },
  caseView: { choices: [], status: [], history: [], steps: [], refresh: [] },
  choices: [],
};

it('uses an opaque scope input and restores focus and search on the original return path', async () => {
  api
    .mockResolvedValueOnce({ data: { sourceRevision: 4, revoked: false } })
    .mockResolvedValueOnce({ data: view })
    .mockResolvedValueOnce({
      data: {
        original: {
          id: 'message',
          subject: 'Bestellung',
          text: 'Originaltext',
          at: 1,
        },
      },
    });
  render(<EvidenceReview version={version} />);
  fireEvent.click(screen.getByText('Belege und Freigabe prüfen'));
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'relation' },
  });
  fireEvent.click(screen.getByText('Bereitgestellten Quellenstand anwenden'));
  expect(await screen.findByText('Quellenstand 4 übernommen.')).toBeTruthy();
  expect(api.mock.calls[0][2]).toEqual({
    action: 'supply',
    profileId: 'profile',
    relationshipId: 'relation',
    confirmed: true,
  });
  const search = screen.getByLabelText('Suchtext') as HTMLInputElement;
  fireEvent.change(search, { target: { value: 'Original' } });
  fireEvent.click(screen.getByText('Quellen prüfen'));
  const hit = await screen.findByRole('button', {
    name: /Nachricht message öffnen/,
  });
  fireEvent.click(hit);
  expect(await screen.findByText('Originaltext')).toBeTruthy();
  expect(api.mock.calls[2][2]).toEqual({
    action: 'origin',
    profileId: 'profile',
    relationshipId: 'relation',
    messageId: 'message',
  });
  const back = screen.getByRole('button', {
    name: 'Zurück zu den Fundstellen',
  });
  expect(document.activeElement).toBe(back);
  api.mockResolvedValueOnce({ data: view });
  fireEvent.keyDown(back, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByText('Originaltext')).toBeNull());
  expect(api.mock.calls[3][2]).toEqual(api.mock.calls[1][2]);
  expect(search.value).toBe('Original');
  await waitFor(() => expect(document.activeElement).toBe(hit));
  api
    .mockResolvedValueOnce({
      data: { original: { id: 'message', text: 'Originaltext', at: 1 } },
    })
    .mockRejectedValueOnce(Error('denied'));
  fireEvent.click(hit);
  fireEvent.click(await screen.findByText('Zurück zu den Fundstellen'));
  expect(await screen.findByText(/Zugriff oder Stand geändert/)).toBeTruthy();
  expect(screen.queryByText('Originaltext')).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Nachricht message öffnen/ }),
  ).toBeNull();
});

it('narrows a case by alias and cutoff, marks the citation and opens only its source message', async () => {
  const dossierResult = {
    data: {
      ...view,
      dossier: {
        purpose: 'Vorgang',
        cutoff: '2026-03-01',
        records: [
          {
            id: 'one',
            messageId: 'correspondence',
            eventDay: '2026-02-01',
            documentDay: '2025-12-01',
            subject: 'Wagen',
            aliases: ['Fahrzeug A'],
            type: 'Vertrag',
            source: 'Akte',
            section: 'S. 3',
            version: '2',
            excerpt: 'Markierte Stelle',
          },
        ],
        questions: [],
        publications: [],
        missing: [],
      },
    },
  };
  api.mockResolvedValueOnce(dossierResult).mockResolvedValueOnce({
    data: {
      original: {
        id: 'correspondence',
        subject: 'Quelle',
        text: 'Aktenbeleg',
        at: 1,
      },
    },
  });
  render(<EvidenceReview version={version} />);
  fireEvent.click(screen.getByText('Belege und Freigabe prüfen'));
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'relation' },
  });
  fireEvent.click(screen.getByText('Quellen prüfen'));
  const cutoff = await screen.findByLabelText('Stichtag der Ansicht');
  fireEvent.click(cutoff);
  fireEvent.click(screen.getByRole('button', { name: /previous month/i }));
  fireEvent.click(screen.getByRole('button', { name: /previous month/i }));
  fireEvent.click(screen.getByRole('button', { name: /January 1st, 2026/i }));
  expect(screen.queryByText('Markierte Stelle')).toBeNull();
  fireEvent.click(cutoff);
  fireEvent.click(screen.getByRole('button', { name: /next month/i }));
  fireEvent.click(screen.getByRole('button', { name: /next month/i }));
  fireEvent.click(screen.getByRole('button', { name: /March 1st, 2026/i }));
  fireEvent.change(screen.getByLabelText('Suchhinweis oder Namensvariante'), {
    target: { value: 'fahrzeug a' },
  });
  fireEvent.click(screen.getByText(/Wagen · Vertrag/));
  expect(screen.getByText('Markierte Stelle').tagName).toBe('MARK');
  expect(screen.getByText(/Abweichende Jahresangabe/)).toBeTruthy();
  const button = screen.getByText('Quellmail zur Fundstelle öffnen');
  fireEvent.click(button);
  expect(await screen.findByText('Aktenbeleg')).toBeTruthy();
  expect(api.mock.calls[1][2]).toMatchObject({
    action: 'origin',
    messageId: 'correspondence',
  });
  api.mockResolvedValueOnce(dossierResult);
  fireEvent.keyDown(screen.getByText('Zurück zu den Fundstellen'), {
    key: 'Escape',
  });
  await waitFor(() => expect(document.activeElement).toBe(button));
});

it('accepts a dictated priority as text without submitting a task, then proposes just the selected request', async () => {
  api
    .mockResolvedValueOnce({
      data: {
        ...view,
        choices: ['eins', 'zwei'].map((id) => ({
          operation: 'task',
          detail: { title: id },
          id,
        })),
      },
    })
    .mockResolvedValueOnce({
      data: { id: 'proposal', revision: 1, status: 'proposed', receipts: [] },
    });
  render(<EvidenceReview version={version} />);
  fireEvent.click(screen.getByText('Belege und Freigabe prüfen'));
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'relation' },
  });
  fireEvent.click(screen.getByText('Quellen prüfen'));
  fireEvent.change(
    await screen.findByLabelText('Priorität per Text oder Diktat'),
    { target: { value: 'Aufgabe 2 hoch' } },
  );
  fireEvent.click(screen.getByText('Priorität übermitteln'));
  expect(api).toHaveBeenCalledTimes(1);
  const [first, second] = screen.getAllByRole('checkbox');
  fireEvent.click(first);
  fireEvent.click(second);
  fireEvent.click(first);
  fireEvent.click(screen.getByText('Auswahl vorlegen'));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(api.mock.calls[1][2]).toMatchObject({
    action: 'propose',
    choices: ['zwei'],
    priorityChoice: 'zwei',
  });
});

it('keeps the filtered task marked through company, position and visit and follows selected mail without a microphone', async () => {
  const context = {
    purpose: 'Preisrunde',
    sources: [],
    mailbox: [{ id: 'm1', direction: 'in', at: 10 }],
    bindings: [
      {
        id: 't1',
        order: 'PO1',
        period: '2026-03',
        position: '01',
        company: 'Kunde',
        contact: 'Person',
        visit: 'v1',
        role: 'Besuch',
        message: 'm1',
        original: ['Alt'],
        stage: 'Angebot',
        priceMissing: true,
      },
    ],
  };
  api
    .mockResolvedValueOnce({ data: { ...view, context } })
    .mockResolvedValueOnce({
      data: { original: { id: 'm1', text: 'Ursprung', at: 10 } },
    })
    .mockResolvedValueOnce({ data: { ...view, context } })
    .mockResolvedValueOnce({
      data: {
        correspondence: {
          answer: {
            stamp: 'v1',
            facts: [],
            gaps: ['Lücke'],
            automatic: [],
            interpretation: 'prüfen',
            internal: 'intern',
          },
        },
      },
    });
  render(<EvidenceReview version={version} />);
  fireEvent.click(screen.getByText('Belege und Freigabe prüfen'));
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'relation' },
  });
  fireEvent.click(screen.getByText('Quellen prüfen'));
  const filter = (await screen.findByLabelText(
    'Auftrag oder Monat filtern',
  )) as HTMLInputElement;
  fireEvent.change(filter, { target: { value: 'PO1' } });
  const task = screen.getByText(/Aufgabe t1/);
  fireEvent.click(task);
  fireEvent.click(screen.getByText(/Firma Kunde/));
  expect(screen.getByText(/Kontakt Person/)).toBeTruthy();
  fireEvent.click(screen.getByText(/Bestellung PO1/));
  expect(screen.getByText(/Besuch v1/)).toBeTruthy();
  const back = screen.getByText(/Preis fehlt/);
  fireEvent.click(back);
  fireEvent.keyDown(await screen.findByText('Zurück zu den Fundstellen'), {
    key: 'Escape',
  });
  await waitFor(() => expect(document.activeElement).toBe(back));
  expect(task.getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(back, { key: 'Escape' });
  expect(document.activeElement).toBe(task);
  expect(filter.value).toBe('PO1');
  fireEvent.click(screen.getByRole('checkbox', { name: /Eingang · m1/ }));
  fireEvent.change(screen.getByLabelText('Frage zur Auswahl'), {
    target: { value: 'Preis?' },
  });
  fireEvent.click(screen.getByText('Frage stellen'));
  expect(await screen.findByText(/Deutung · prüfen/)).toBeTruthy();
  expect(api.mock.calls[3][2]).toMatchObject({
    selection: { messages: ['m1'], question: 'Preis?' },
  });
});

it('marks only the draft with matching selected originals before a separate proposal', async () => {
  const context = {
    purpose: 'Postfach',
    sources: [],
    mailbox: [{ id: 'm1', direction: 'in', at: 10 }],
    bindings: [],
  };
  api
    .mockResolvedValueOnce({
      data: {
        ...view,
        context,
        choices: ['m1', 'm2'].map((id) => ({
          operation: 'draft',
          messages: [id],
          id,
          detail: { orderId: id },
        })),
      },
    })
    .mockResolvedValueOnce({
      data: { status: 'proposed', id: 'review', receipts: [], revision: 1 },
    });
  render(<EvidenceReview version={version} />);
  fireEvent.click(screen.getByText('Belege und Freigabe prüfen'));
  fireEvent.change(screen.getByLabelText('Kundenbeziehung'), {
    target: { value: 'relation' },
  });
  fireEvent.click(screen.getByText('Quellen prüfen'));
  fireEvent.click(
    await screen.findByRole('checkbox', { name: /Eingang · m1/ }),
  );
  fireEvent.click(screen.getByText('Entwürfe zur Auswahl vormerken'));
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Auswahl vorlegen'));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(api.mock.calls[1][2]).toMatchObject({
    action: 'propose',
    choices: ['m1'],
  });
});

it('requires a new action to view a replacement citation and retains the authorized cutoff after rollback', () => {
  const view: DossierView = {
    purpose: 'Vertragsprüfung',
    cutoff: '2026-03-01',
    records: [
      {
        id: 'vertrag',
        messageId: 'message-v1',
        eventDay: '2026-01-02',
        documentDay: '2026-01-01',
        subject: 'Mustervertrag',
        aliases: ['Vertrag A'],
        type: 'Vertrag',
        source: 'Testakte',
        section: 'S. 1',
        version: 'v1',
        excerpt: 'Alte Fundstelle',
      },
    ],
    questions: [],
    publications: [],
    missing: [],
  };
  const open = vi.fn();
  const page = render(<DossierReview value={view} open={open} />);
  const findRecord = () =>
    screen.getByRole('button', { name: /Mustervertrag/ });
  fireEvent.change(screen.getByLabelText('Suchhinweis oder Namensvariante'), {
    target: { value: '  vertrag a  ' },
  });
  fireEvent.click(findRecord());
  expect(screen.getByText('Alte Fundstelle').closest('[hidden]')).toBeNull();
  const revised = {
    ...view,
    cutoff: '2026-02-01',
    records: [
      {
        ...view.records[0],
        excerpt: 'Neue Fundstelle',
        version: 'v2',
        messageId: 'message-v2',
      },
    ],
  };
  page.rerender(<DossierReview value={revised} open={open} />);
  expect(screen.queryByText('Alte Fundstelle')).toBeNull();
  expect(findRecord().getAttribute('aria-expanded')).toBe('false');
  page.rerender(
    <DossierReview value={{ ...revised, cutoff: view.cutoff }} open={open} />,
  );
  expect(screen.getByLabelText('Stichtag der Ansicht').textContent).toContain(
    '2026-02-01',
  );
  fireEvent.click(findRecord());
  expect(screen.getByText('Neue Fundstelle').closest('[hidden]')).toBeNull();
  const source = screen.getByRole('button', {
    name: 'Quellmail zur Fundstelle öffnen',
  });
  fireEvent.click(source);
  expect(open).toHaveBeenCalledWith('message-v2', source);
});
