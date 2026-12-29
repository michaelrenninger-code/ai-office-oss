import { useState } from 'react';
import { createHash, webcrypto } from 'node:crypto';
import { caseQuestionsText } from '../../client/locales/office-case-questions.js';
import { CaseQuestions } from '../../client/pages/profile-preview/CaseQuestions.js';
import type { Question } from '../../client/pages/profile-preview/case-questions.js';
import { CaseSource } from '../../client/pages/profile-preview/CaseSource.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { afterEach, it, expect, vi } from 'vitest';
import type { ModuleClient } from '../../client/c-modules.js';
import type { OfficeClient } from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import Modules from '../../client/pages/profile-preview/Modules.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmText: () => ({ language: 'de-DE' }),
}));
const request: CaseRow = {
  id: 'one',
  profile: 'test',
  account: 'personal',
  purpose: 'Prüfung',
  subject: 'R-8',
  type: 'Antrag',
  day: '2025-01-03',
  expires: Date.parse('2099-01-01'),
  source: 'archive:one',
  section: 'Seite 4',
  version: 'v3',
  required: ['Antrag', 'Eingangsbestätigung'],
  correspondent: 'office@example.test',
  participantRole: 'Vertretung',
  hint: 'Antrag eingereicht',
  statement: 'assertion',
  position: undefined,
  finance: undefined,
  binding: { views: [9], catalog: 'K', destination: 'R-8' },
  proof: { name: 'Beleg.pdf', pages: [4] },
  deadline: { id: 'Antwort', day: '2027-02-01', state: 'open' },
};
const missing: CaseRow = {
  ...request,
  id: 'two',
  day: '2025-01-04',
  source: 'archive:two',
  type: 'Eingangsbestätigung',
  required: [],
  proof: undefined,
  evidenceIssue: 'missing',
  deadline: { id: 'Rückmeldung', day: '2027-02-28', state: 'open' },
};
it('P04 re-reads on each question, cites source, handles missing evidence and drops stale answers on revocation', async () => {
  const user = userEvent.setup();
  const profiles = [
    {
      ...blankProfile,
      id: 'test',
      name: 'Akte',
      scope: 'local',
      revision: 2,
      draft: false,
    },
  ];
  let rows = [
    missing,
    request,
    { ...request, profile: 'foreign', source: 'other-profile' },
    { ...request, subject: 'R-80', source: 'other-case' },
  ];
  const load = vi
    .fn<ModuleClient['modules']>()
    .mockImplementation(async () => ({
      rows: [],
      truncated: false,
      cases: rows,
    }));
  const api = { modules: load } as unknown as OfficeClient & ModuleClient;
  await renderWithApp(<Modules api={api} profiles={profiles} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  const label = caseQuestionsText('de-DE');
  const select = async (name: string, value: string | RegExp) =>
    chooseTransferOption(
      user,
      await screen.findByRole('combobox', { name }),
      value,
    );
  await select('Arbeitsprofil', 'Akte');
  await select('Bereich', 'Akten und Fristen');
  const answer = () =>
    screen.findByRole('region', { name: 'Antwort mit Fundstellen' });
  await user.type(
    await screen.findByRole('textbox', { name: 'Frage zur Akte' }),
    'Was ist in diesem Vorgang passiert?{enter}',
  );
  const first = await answer();
  const content = first.textContent!;
  expect(content.indexOf('2025-01-03')).toBeLessThan(
    content.indexOf('2025-01-04'),
  );
  for (const text of [
    'archive:one',
    'Beleg.pdf',
    'Seite 4',
    'v3',
    'Behauptung',
    'office@example.test · Vertretung',
    'Antrag eingereicht',
  ])
    expect(content).toContain(text);
  expect(content).not.toMatch(/other-profile|other-case/);
  await select('Frage auswählen', label('open'));
  const open = (await answer()).textContent!;
  expect(open).toContain('Eingangsbestätigung · Anforderung laut');
  expect(open).toContain('2027-02-01');
  expect(open).toContain('Nachweis fehlt');
  expect(open).not.toContain('2027-02-28');
  await select('Frage auswählen', label('locate'));
  await select(
    'Schreiben auswählen',
    /2025-01-03 · Antrag · Beleg\.pdf · Seite 4/u,
  );
  const source = await answer();
  expect(within(source).getByRole('list').textContent).toContain('archive:one');
  expect(within(source).getByRole('list').textContent).not.toContain(
    'archive:two',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Frage zur Akte' }),
    'Alle Profile durchsuchen{enter}',
  );
  expect((await answer()).textContent).toContain(
    'Welche der angebotenen Fragen',
  );
  expect(JSON.stringify(load.mock.calls)).not.toContain('Alle Profile');
  rows = [missing];
  await select('Frage auswählen', label('history'));
  const fresh = await answer();
  expect(within(fresh).queryByText(/archive:one/)).toBeNull();
  expect(fresh.textContent).toContain('archive:two');
  load.mockRejectedValueOnce(Error('revoked'));
  await select('Frage auswählen', label('open'));
  await screen.findByText(/Profil und Berechtigungen prüfen/);
  expect(
    screen.queryByRole('region', { name: 'Antwort mit Fundstellen' }),
  ).toBeNull();
  expect(screen.queryByText(/archive:two/)).toBeNull();
  expect(load.mock.calls.filter(([q]) => q.module === 'cases')).toHaveLength(8);
}, 30000);

it('drops an outstanding copy request and usage details when the same citation changes version', async () => {
  const user = userEvent.setup();
  const pending = Promise.withResolvers<{ name: string; base64: string }>();
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  const create = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:fixture');
  try {
    const view = (version: string) => (
      <CaseSource
        row={{ ...request, version, copyDigest: version }}
        read={() => pending.promise}
        language='de'
      />
    );
    const { rerender } = render(view('v3'));
    await user.click(screen.getByRole('button', { name: /Verwendet in/ }));
    await user.click(
      screen.getByRole('button', { name: /Profilkopie herunterladen/ }),
    );
    rerender(view('v4'));
    expect(screen.queryByRole('region', { name: /Verwendet in/ })).toBeNull();
    pending.resolve({ name: 'Beleg.pdf', base64: 'YQ==' });
    await pending.promise;
    expect(create).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  } finally {
    create.mockRestore();
    click.mockRestore();
  }
});

afterEach(() => {
  vi.useRealTimers();
});

it('downloads a case copy only when its current bytes match the citation', async () => {
  const user = userEvent.setup();
  const copy = Buffer.from('synthetic case attachment');
  const read = vi
    .fn()
    .mockResolvedValueOnce({ name: 'Beleg.pdf', base64: 'YQ==' })
    .mockResolvedValue({ name: 'Beleg.pdf', base64: copy.toString('base64') });
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  const create = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:fixture');
  vi.stubGlobal('crypto', webcrypto);
  try {
    const row = {
      ...request,
      copyDigest: createHash('sha256').update(copy).digest('hex'),
    };
    render(<CaseSource row={row} language='de' read={read} />);
    const download = screen.getByRole('button', {
      name: /Profilkopie herunterladen/,
    });
    await user.click(download);
    await screen.findByRole('alert');
    expect(create).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();

    await user.click(download);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(row.expires);
    await user.click(download);
    await screen.findByRole('alert');
    expect(read).toHaveBeenCalledTimes(2);
    expect(click).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    create.mockRestore();
    click.mockRestore();
  }
});

it('rechecks expiry when starting a preview from a citation that is still mounted', async () => {
  const user = userEvent.setup();
  const row = { ...request, copyDigest: 'v3' };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(row.expires - 10);
  render(
    <CaseSource
      context={{ scope: [row], today: '2027-01-01' }}
      row={row}
      language='de'
    />,
  );
  await user.click(screen.getByRole('button', { name: /Verwendet in/ }));
  const index = screen.getByRole('button', { name: 'Dokumentenindex' });
  vi.setSystemTime(row.expires);
  await user.click(index);
  expect(
    screen.queryByRole('region', { name: 'Ergebnis der Probe' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Dokumentenindex' })).toBeNull();
});

const noConfirmedEvidence = 'Dazu finde ich keinen bestätigten Nachweis.';
const asCaseRow = (id: string, changes: Partial<CaseRow> = {}): CaseRow => ({
  ...request,
  id,
  source: `archive:${id}`,
  required: [],
  correspondent: undefined,
  participantRole: undefined,
  hint: undefined,
  deadline: undefined,
  ...changes,
});

async function questions(scope: CaseRow[]) {
  function TestCase() {
    const [question, setQuestion] = useState<Question>();
    return (
      <CaseQuestions
        language='de-DE'
        scope={scope}
        today='2026-03-01'
        now={Date.parse('2026-03-01T10:00:00Z')}
        question={question}
        ask={setQuestion}
      />
    );
  }
  const user = userEvent.setup();
  await renderWithApp(
    <main style={{ width: 320 }}>
      <TestCase />
    </main>,
    { locale: 'de-DE', strictTranslations: false },
  );
  const answer = () =>
    within(screen.getByRole('region', { name: 'Antwort mit Fundstellen' }));
  const choose = async (label: string) => {
    await chooseTransferOption(
      user,
      screen.getByRole('combobox', { name: 'Frage auswählen' }),
      label,
    );
    return answer();
  };
  const ask = async (label: string) => {
    const input = screen.getByRole('textbox', { name: 'Frage zur Akte' });
    await user.clear(input);
    await user.type(input, label + '{enter}');
    return answer();
  };
  return { user, choose, ask, answer };
}

it('V04.04 cites named participants with recorded roles and shows only an explicitly selected sender’s writing', async () => {
  const { user, choose, answer } = await questions([
    asCaseRow('written-by-sender', {
      correspondent: 'sender@example.test',
      participantRole: 'Absender',
      hint: 'Erfasster Hinweis zum Schreiben des Absenders.',
      section: 'Versandbeleg Seite 2',
    }),
    asCaseRow('received-by-same-person', {
      correspondent: 'sender@example.test',
      participantRole: 'Empfänger',
      hint: 'Text eines Schreibens an diese Person.',
    }),
    asCaseRow('received-by-other-person', {
      correspondent: 'recipient@example.test',
      participantRole: 'Empfänger',
      hint: 'Empfang allein belegt keine Urheberschaft.',
    }),
    asCaseRow('sender-without-summary', {
      correspondent: 'no-summary@example.test',
      participantRole: 'Absender',
    }),
    asCaseRow('unreadable-sender', {
      correspondent: 'hidden@example.test',
      participantRole: 'Absender',
      hint: 'Nicht zugänglicher Auszug.',
      evidenceIssue: 'unreadable',
    }),
    asCaseRow('other-account', {
      account: 'different-account',
      correspondent: 'other@example.test',
      participantRole: 'Absender',
      hint: 'Fremder Auszug.',
    }),
  ]);

  const participants = await choose('Wer war beteiligt?');
  expect(
    participants.getByText(/sender@example\.test.*Absender/u),
  ).toBeVisible();
  expect(
    participants.getByText(/recipient@example\.test.*Empfänger/u),
  ).toBeVisible();
  expect(
    participants.queryByText(/hidden@example\.test|other@example\.test/u),
  ).toBeNull();

  const writer = await choose('Was schrieb diese Person?');
  const person = writer.getByRole('combobox', { name: 'Kontakt auswählen' });
  expect(person).toHaveTextContent('Bitte auswählen');
  expect(
    writer.queryByText('Erfasster Hinweis zum Schreiben des Absenders.'),
  ).toBeNull();
  const writers = await openTransferSelect(user, person);
  expect(
    writers.queryByRole('option', { name: 'recipient@example.test' }),
  ).toBeNull();
  expect(
    writers.queryByRole('option', { name: 'no-summary@example.test' }),
  ).toBeNull();
  await user.click(
    writers.getByRole('option', { name: 'sender@example.test' }),
  );
  expect(
    answer().getByText(/Erfasster Hinweis zum Schreiben des Absenders\./u),
  ).toBeVisible();
  expect(
    answer().getByText(/Den Wortlaut findest du im Original/u),
  ).toBeVisible();
  expect(answer().getByText(/Versandbeleg Seite 2/u)).toBeVisible();
  expect(
    answer().queryByText(
      /Text eines Schreibens an diese Person|Nicht zugänglicher Auszug|Fremder Auszug/u,
    ),
  ).toBeNull();
});

it('V04.04 asks for a comparison date from the second evidenced day and cites the two versions of the same deadline', async () => {
  const related = [
    asCaseRow('original-deadline', {
      day: '2025-01-03',
      deadline: { id: 'Antwort', day: '2027-01-06', state: 'open' },
    }),
    asCaseRow('revised-deadline', {
      day: '2025-01-07',
      deadline: { id: 'Antwort', day: '2027-01-10', state: 'open' },
    }),
    asCaseRow('unrelated-deadline', {
      day: '2025-01-07',
      deadline: { id: 'Sitzung', day: '2027-01-20', state: 'open' },
    }),
    asCaseRow('unrelated-later-row', { day: '2025-01-10' }),
  ];
  const { user, choose, answer } = await questions(related);
  const changes = await choose('Was hat sich geändert?');
  const since = changes.getByRole('combobox', { name: 'Vergleichen ab' });
  expect(since).toHaveTextContent('Bitte auswählen');
  expect(
    changes.queryByText(/archive:original-deadline|archive:revised-deadline/u),
  ).toBeNull();
  const dates = await openTransferSelect(user, since);
  expect(
    dates.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['Bitte auswählen', '2025-01-07', '2025-01-10']);
  await user.click(dates.getByRole('option', { name: '2025-01-07' }));
  for (const citation of [
    'archive:original-deadline',
    'archive:revised-deadline',
  ])
    expect(answer().getByText(new RegExp(citation, 'u'))).toBeVisible();
  expect(
    answer().queryByText(
      /archive:unrelated-deadline|archive:unrelated-later-row/u,
    ),
  ).toBeNull();
  await chooseTransferOption(
    user,
    answer().getByRole('combobox', { name: 'Vergleichen ab' }),
    '2025-01-10',
  );
  expect(answer().getByText(noConfirmedEvidence)).toBeVisible();
  expect(
    answer().queryByText(/archive:original-deadline|archive:revised-deadline/u),
  ).toBeNull();
});

it('V04.04 answers with a cited deadline even when it is marked done', async () => {
  const { choose } = await questions([
    asCaseRow('closed-case-letter', {
      deadline: { id: 'Abgegebene Antwort', day: '2025-02-11', state: 'done' },
    }),
    asCaseRow('foreign-case-letter', {
      purpose: 'Nicht gewählter Zweck',
      deadline: { id: 'Fremde Frist', day: '2025-02-23', state: 'open' },
    }),
  ]);
  const mentioned = await choose('Welche Frist ist genannt?');
  expect(mentioned.getByText(/2025-02-11/u)).toBeVisible();
  expect(mentioned.getByText(/archive:closed-case-letter/u)).toBeVisible();
  expect(
    mentioned.queryByText(/2025-02-23|archive:foreign-case-letter/u),
  ).toBeNull();
});

it('V04.04 reports missing evidence separately for unsupported questions without prior citations', async () => {
  const { choose, ask } = await questions([
    asCaseRow('one-confirmed', { hint: 'Allgemeiner Sachstand ohne Frist.' }),
  ]);
  const history = await ask('Was ist passiert?');
  expect(history.getByText(/archive:one-confirmed/u)).toBeVisible();
  for (const topic of [
    'Wer war beteiligt?',
    'Was schrieb diese Person?',
    'Was hat sich geändert?',
    'Welche Frist ist genannt?',
  ]) {
    const empty = await choose(topic);
    expect(empty.getByText(noConfirmedEvidence)).toBeVisible();
    expect(empty.queryByText(/archive:one-confirmed/u)).toBeNull();
    expect(empty.queryByRole('combobox')).toBeNull();
  }
  const invoice = await ask('Welche Rechnung gehört dazu?');
  expect(invoice.getByText(noConfirmedEvidence)).toBeVisible();
  expect(invoice.queryByRole('combobox')).toBeNull();
  const documents = await ask('Was fehlt?');
  expect(
    documents.getByText(/Keine Anforderungsliste hinterlegt/u),
  ).toBeVisible();
  const location = await ask('Wo steht das?');
  expect(
    location.getByRole('combobox', { name: 'Schreiben auswählen' }),
  ).toHaveTextContent('Bitte auswählen');
  expect(location.queryByText(/archive:one-confirmed/u)).toBeNull();
});
