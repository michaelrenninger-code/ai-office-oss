// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from '@testing-library/react';
import {
  Release,
  type Choice,
  type Problems,
  type Submission,
} from '../../client/pages/settings/office-kompakt-release.js';
import {
  auditRows,
  reviewAudit,
} from '../../client/pages/settings/office-kompakt-agent.js';
import { reviewSettings } from '../../client/pages/settings/office-settings-review.js';
vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
}));
afterEach(cleanup);
const rows: Choice[] = ['Start', 'Agent', 'Ziel'].map((label, i) => ({
  label,
  group: label,
  id: label,
  proposal: label + ' A',
  options: [label + ' A', label + ' B'],
  depends: i ? [['Start', 'Agent'][i - 1]] : [],
}));
const click = (text: string) => fireEvent.click(screen.getByText(text));
function confirmAll() {
  for (const b of screen.getAllByText('Bestätigen')) fireEvent.click(b);
}
it('übergibt erst das vollständige Paket, erhält Entscheidungen und zeigt nur den Rest', async () => {
  const apply = vi.fn(),
    review = vi.fn((_s: Submission): Problems => ({}));
  render(<Release agent='Auditor' rows={rows} review={review} apply={apply} />);
  fireEvent.click(screen.getAllByText('Bestätigen')[0]);
  click('Alles freigeben');
  expect(review).not.toHaveBeenCalled();
  click('Diktieren');
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: ' nur Entwurf ' },
  });
  fireEvent.click(screen.getAllByText('Bestätigen')[0]);
  click('Ablehnen');
  click('Alles freigeben');
  await screen.findByText(/Abgelehnt. Bitte/);
  expect(review.mock.calls[0][0].votes.Ziel.decision).toBe('rejected');
  expect(screen.queryByText('Agent A')).toBeNull();
  expect(apply).not.toHaveBeenCalled();
  click('Ziel B');
  click('Bestätigen');
  click('Alles freigeben');
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
  expect(apply.mock.calls[0][0]).toMatchObject({
    extra: 'nur Entwurf',
    votes: {
      Start: { decision: 'confirmed' },
      Agent: { decision: 'confirmed' },
      Ziel: { value: 'Ziel B' },
    },
  });
});
it('öffnet bei Änderung alle abhängigen Schritte erneut', () => {
  render(
    <Release
      agent='Entwickler'
      rows={rows}
      review={() => ({})}
      apply={vi.fn()}
    />,
  );
  confirmAll();
  fireEvent.click(screen.getAllByText('Ändern')[0]);
  click('Start B');
  expect(screen.getAllByText('Bestätigen')).toHaveLength(3);
});
it('verwirft verspätete Rückgaben nach Profilwechsel und blockiert Doppelklicks', async () => {
  const p = Promise.withResolvers<Problems>();
  const apply = vi.fn(),
    review = vi.fn(() => p.promise);
  const view = (key: string) => (
    <Release
      key={key}
      agent='Entwickler'
      rows={rows}
      review={review}
      apply={apply}
    />
  );
  const ui = render(view('a'));
  confirmAll();
  click('Alles freigeben');
  click('Prüfung läuft …');
  ui.rerender(view('b'));
  await act(async () => {
    p.resolve({});
    await p.promise;
  });
  expect(review).toHaveBeenCalledTimes(1);
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getAllByText('Bestätigen')).toHaveLength(3);
});
it('übernimmt bei Verbindungsfehler nichts und lässt einen neuen Versuch zu', async () => {
  const apply = vi.fn(),
    review = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue({});
  render(
    <Release agent='Entwickler' rows={rows} review={review} apply={apply} />,
  );
  confirmAll();
  click('Alles freigeben');
  await screen.findByText(/fehlgeschlagen/);
  expect(apply).not.toHaveBeenCalled();
  click('Alles freigeben');
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
});
it('prüft Frist und Dienst zusammen, sperrt fremde Zusätze und geänderte Ursprungswerte', () => {
  const fields = {
    '2.0': { 'Verbundene Dienste': 'Mail' },
    '4.0': { 'Art der Erinnerung': 'Kalender', 'Wartezeit in Tagen': '14' },
    '8.0': { 'Aufbewahrung in Tagen': '7' },
  };
  const fixes = reviewSettings(fields);
  const votes = Object.fromEntries(
    auditRows(fixes).map((r) => [
      r.id,
      { decision: 'confirmed' as const, value: r.proposal },
    ]),
  );
  const check = (extra: string) =>
    reviewAudit(fields, fixes, { agent: 'Auditor', extra, votes }).errors;
  expect(fixes).toHaveLength(2);
  expect(check('Bitte als Aufgabe nach 7 Tagen')).toEqual({});
  expect(Object.keys(check('nach 6 Tagen'))).toEqual([
    '4.0/Wartezeit in Tagen',
  ]);
  expect(check('nach 7 Tagen senden').extra).toBeTruthy();
  fields['4.0']['Art der Erinnerung'] = 'Hinweis';
  expect(check('')['4.0/Art der Erinnerung']).toContain('geändert');
});
import {
  fresh,
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import {
  reviewWorkflow,
  workflowRows,
} from '../../client/pages/settings/office-kompakt-agent.js';
it('ordnet Zeit und Folgeauftrag dem bestätigten Agentenschritt zu, ohne den alten Entwurf zu ändern', () => {
  const d = {
    ...fresh('workflow').definition,
    name: 'Liefertermine',
    instructions: 'Prüfe Liefertermine um 09:00',
    start: 'event',
    event: 'Zeitplan',
    sourceSettings: { ...sourceDefaults },
    steps: [
      step('Agent', 'Liefertermine prüfen', 'Einkauf'),
      step('Zielaktion', 'Ergebnis zeigen'),
    ],
  };
  const agents = ['Einkauf', 'Logistik'];
  const votes = Object.fromEntries(
    workflowRows(d, agents).map((row) => [
      row.id,
      { decision: 'confirmed' as const, value: row.proposal },
    ]),
  );
  const check = (extra: string) =>
    reviewWorkflow(d, agents, { agent: 'Entwickler', votes, extra });
  const text = 'Bitte um 10:30 prüfen und Abweichungen hervorheben.';
  expect(Object.keys(check(text).errors)).toEqual(['time']);
  votes.time.value = '10:30';
  votes.step0.value = 'Logistik';
  const { next, errors } = check(text);
  expect(errors).toEqual({});
  expect(next.steps?.[0].agent).toBe('Logistik');
  expect(next.steps?.[0].instruction).toContain(text);
  expect(next.sourceSettings?.time).toBe('10:30');
  expect(d.sourceSettings.time).toBe('09:00');
  expect(d.steps[0].instruction).toBe('Liefertermine prüfen');
  expect(check('Sofort versenden').errors.extra).toContain('gesperrt');
});
it('fordert für einen geänderten Ergebniswunsch eine passende Auswahl an', () => {
  const d = {
    ...fresh('workflow').definition,
    name: 'Antwort',
    instructions: 'Prüfe die Bestellung',
    goals: ['O4'],
  };
  const votes = Object.fromEntries(
    workflowRows(d, []).map((row) => [
      row.id,
      { decision: 'confirmed' as const, value: row.proposal },
    ]),
  );
  const check = () =>
    reviewWorkflow(d, [], {
      agent: 'Entwickler',
      extra: 'Stattdessen eine Aufgabe',
      votes,
    });
  expect(Object.keys(check().errors)).toEqual(['result']);
  votes.result.value = 'Nachverfolgung';
  expect(check().errors).toEqual({});
  expect(check().next.goals).toEqual(['O5']);
  votes.result.value = 'Weitergabe';
  expect(check().errors.result).toBeTruthy();
});
