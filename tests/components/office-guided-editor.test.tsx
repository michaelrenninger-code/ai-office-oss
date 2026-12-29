// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import {
  cleanup,
  render,
  fireEvent,
  screen,
  act,
} from '@testing-library/react';
import {
  Release,
  type Choice,
  type Problems,
  type Submission,
} from '../../client/pages/settings/office-kompakt-release.js';
import {
  reviewWorkflow,
  workflowRows,
  reviewAudit,
  auditRows,
} from '../../client/pages/settings/office-kompakt-agent.js';
import {
  fresh,
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { reviewSettings } from '../../client/pages/settings/office-settings-review.js';
import { guidedText } from '../../client/locales/office-guided-editor.js';

vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
}));
afterEach(cleanup);
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), {
    target: { value },
  });
const accept = 'Geprüften Entwurf übernehmen';
const check = 'Entwurf prüfen';
const confirm = 'Bestätigen';
const votesFor = (rows: Choice[]) =>
  Object.fromEntries(
    rows.map((row) => [
      row.id,
      { decision: 'confirmed' as const, value: row.proposal },
    ]),
  );

it('guides a logistics draft, preserving IDs, bindings and unrelated steps through back, typing, correction and human acceptance', async () => {
  const d = {
    ...fresh('workflow').definition,
    name: 'Fracht',
    instructions: 'Prüfe Frachtdaten',
    agent: 'technical:42',
    sourceSettings: { ...sourceDefaults, except: 'Intern' },
    steps: [
      step('Agent', 'Vergleichen', 'Disposition'),
      step('Warten', 'Rückfrage'),
      step('Zielaktion', 'Anzeigen'),
    ],
    mapping: [
      {
        source: 'Ref',
        table: 'cargo',
        field: 'shipment',
        binding: { table: 't', field: 'f', type: 'text' },
      },
    ],
  };
  const agents = ['Disposition', 'Lager'];
  const rows = workflowRows(d, agents);
  const review = vi.fn((s: Submission) => reviewWorkflow(d, agents, s).errors);
  const apply = vi.fn();
  render(
    <Release agent='Entwickler' rows={rows} review={review} apply={apply} />,
  );
  click('Weiter');
  click('Zurück');
  change('Name des Ablaufs', 'Export');
  for (let i = 0; i < rows.findIndex((r) => r.id === 'step0'); i++)
    click(confirm);
  click('Antwort eingeben');
  change('Antwort eingeben', 'Fremd');
  expect(
    screen.getByRole('button', { name: confirm }).hasAttribute('disabled'),
  ).toBe(true);
  click('Auswahl anzeigen');
  click('Lager');
  for (let i = rows.findIndex((r) => r.id === 'step0'); i < rows.length; i++)
    click(confirm);
  click(check);
  await screen.findByText(accept);
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByText('Bisher · Disposition')).toBeTruthy();
  change('Zusatzauftrag', 'Abweichungen hervorheben');
  expect(screen.queryByText(accept)).toBeNull();
  for (const button of screen.getAllByText(confirm)) fireEvent.click(button);
  click(check);
  await screen.findByText(accept);
  click(accept);
  await screen.findByText(/Auswahl in den Entwurf/);
  expect(review).toHaveBeenCalledTimes(3);
  expect(apply).toHaveBeenCalledTimes(1);
  const next = reviewWorkflow(d, agents, apply.mock.calls[0][0]).next;
  expect(next).toMatchObject({
    ...d,
    name: 'Export',
    instructions: expect.stringContaining('Abweichungen'),
    steps: [
      {
        ...d.steps[0],
        agent: 'Lager',
        instruction: expect.stringContaining('Abweichungen'),
      },
      ...d.steps.slice(1),
    ],
  });
});

it('checks reader restrictions in a library and rejects changed evidence at human confirmation', async () => {
  const fields = {
    '5.0': { 'Rolle der Testperson': 'Leser' },
    '4.0': { 'Art der Erinnerung': 'Aufgabe' },
  };
  const fixes = reviewSettings(fields);
  const rows = auditRows(fixes);
  const apply = vi.fn();
  const review = (s: Submission) => reviewAudit(fields, fixes, s).errors;
  render(<Release agent='Auditor' rows={rows} review={review} apply={apply} />);
  expect(screen.queryByRole('button', { name: 'Kalender' })).toBeNull();
  expect(screen.getByText(/Leser dürfen/)).toBeTruthy();
  const votes = votesFor(rows);
  votes[rows[0].id].value = 'Kalender';
  expect(
    reviewAudit(fields, fixes, { agent: 'Auditor', extra: '', votes }).changes,
  ).toEqual([]);
  click('Hinweis');
  click(confirm);
  click(check);
  await screen.findByText(accept);
  fields['4.0']['Art der Erinnerung'] = 'Kalender';
  click(accept);
  await screen.findByText(/Ausgangswert geändert/);
  expect(apply).not.toHaveBeenCalled();
});

it.each(['revision', 'disabled', 'choices', 'cancel'])(
  'discards late checks on %s',
  async (kind) => {
    const p = Promise.withResolvers<Problems>();
    const apply = vi.fn();
    const view = (changed: boolean) => (
      <Release
        agent='Auditor'
        rows={[
          {
            id: 'a',
            basis: 'b',
            group: 'Studio',
            label: 'Termin',
            options: changed && kind === 'choices' ? ['B'] : ['A', 'B'],
            proposal: 'A',
          },
        ]}
        revision={changed && kind === 'revision' ? 2 : 1}
        disabled={changed && kind === 'disabled'}
        review={() => p.promise}
        apply={apply}
      />
    );
    const ui = render(view(false));
    click(confirm);
    click(check);
    if (kind === 'cancel') click('Abbrechen');
    else ui.rerender(view(true));
    await act(async () => {
      p.resolve({});
      await p.promise;
    });
    expect(screen.queryByText(accept)).toBeNull();
    expect(apply).not.toHaveBeenCalled();
    expect(screen.getByText(confirm)).toBeTruthy();
  },
);

it.each(['automation', 'chat', 'workflow'] as const)(
  'does not silently reinterpret %s requests or apply partial votes',
  (kind) => {
    const d = {
      ...fresh(kind).definition,
      name: 'Ausstellung',
      instructions: 'Prüfe Leihgaben',
      sourceSettings: { ...sourceDefaults, filter: 'Katalog' },
    };
    const votes = votesFor(workflowRows(d, []));
    const s: Submission = {
      agent: 'Entwickler',
      extra: 'nur Deutschland und Österreich',
      votes,
    };
    expect(reviewWorkflow(d, [], s).errors.extra).toMatch(/Feld/);
    expect(reviewWorkflow(d, [], s).next).toBe(d);
    s.extra = '';
    expect(reviewWorkflow(d, [], s)).toEqual({ next: d, errors: {} });
    votes.logic.value = 'unbekannt';
    expect(reviewWorkflow(d, [], s).errors.logic).toBeTruthy();
    delete votes.name;
    expect(reviewWorkflow(d, [], s).next).toBe(d);
  },
);

it('refuses fabricated permission additions and keeps translations separate from field IDs', () => {
  const fields = { '5.0': { 'Aktionen je Profil': 'Lesen' } };
  const fixes = [
    {
      area: 5,
      field: 'Aktionen je Profil',
      before: 'Lesen',
      after: 'Lesen, Schreiben',
      note: '',
      test: '',
    },
  ];
  const votes = votesFor(auditRows(fixes));
  expect(
    reviewAudit(fields, fixes, { agent: 'Auditor', extra: '', votes }).changes,
  ).toEqual([]);
  expect(guidedText('en-US')('back')).toBe('Back');
  expect(guidedText('zh-CN')('back')).toBe('上一步');
});

it('reopens transitive dependents in any order and keeps unrelated votes', async () => {
  const rows: Choice[] = ['Ziel', 'Schritt', 'Quelle', 'Name'].map((id, i) => ({
    id,
    label: id,
    group: 'Atelier',
    proposal: 'A',
    options: ['A', 'B'],
    depends: i < 2 ? [['Schritt', 'Quelle'][i]] : [],
  }));
  const { container } = render(
    <Release
      agent='Entwickler'
      rows={rows}
      revision={1}
      review={() => ({})}
      apply={vi.fn()}
    />,
  );
  click('Übersicht');
  for (const b of screen.getAllByText(confirm)) fireEvent.click(b);
  click(check);
  await screen.findByText(accept);
  fireEvent.click(screen.getAllByText('Ändern')[2]);
  expect(screen.queryByText(accept)).toBeNull();
  expect(
    [...container.querySelectorAll('[data-confirmed=true]')].map((e) =>
      e.getAttribute('data-row'),
    ),
  ).toEqual(['Name']);
  expect(screen.getAllByText(confirm)).toHaveLength(3);
});

it('does not include unselected optional findings and blocks a failed final check', async () => {
  const rows: Choice[] = ['Lesesaal', 'Archiv'].map((id) => ({
    id,
    label: id,
    group: 'Bibliothek',
    proposal: 'Team',
    options: ['Team'],
    inspect: vi.fn(),
  }));
  const review = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Lesesaal: 'Quelle geändert' });
  const apply = vi.fn();
  render(<Release agent='Auditor' rows={rows} review={review} apply={apply} />);
  click(confirm);
  click(check);
  await screen.findByText(accept);
  expect(Object.keys(review.mock.calls[0][0].votes)).toEqual(['Lesesaal']);
  click(accept);
  await screen.findByText('Quelle geändert');
  expect(apply).not.toHaveBeenCalled();
});

it('rejects stale step identities even when all labels and answers are identical', () => {
  const d = {
    ...fresh('workflow').definition,
    name: 'Programm',
    instructions: 'Prüfe Programm',
    steps: [
      step('Agent', 'Zeitplan prüfen', 'Redaktion'),
      step('Zielaktion', 'Anzeigen'),
    ],
  };
  const agents = ['Redaktion'];
  const rows = workflowRows(d, agents);
  const s: Submission = {
    agent: 'Entwickler',
    extra: '',
    votes: votesFor(rows),
    basis: { name: rows[0].basis! },
  };
  d.steps[0].id = 'changed-step';
  expect(reviewWorkflow(d, agents, s).errors.extra).toMatch(/Prüffassung/);
});
