// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import {
  fresh,
  outputDefaults,
  type Version,
} from '../../client/pages/settings/office-draft.js';
const { api, refetch, flowList } = vi.hoisted(() => ({
  api: vi.fn(),
  refetch: vi.fn(async () => ({})),
  flowList: [] as Version[],
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useEvidenceQuery: () => ({ data: [], accessRevision: 'grant-v1', refetch }),
  useSessionUserId: () => 'user',
  useCrmApi: () => api,
  useCrmQuery: (path: string) => ({
    refetch,
    data:
      path === 'users/me/preferences'
        ? {}
        : path === 'systemSettings/officeFlows'
          ? flowList
          : [],
  }),
}));
vi.mock('@nocobase/i18n/client', () => ({
  useTranslation: () => ({ i18n: { language: 'de' }, t: (key: string) => key }),
}));
afterEach(() => {
  cleanup();
  flowList.length = 0;
  api.mockReset();
  vi.clearAllMocks();
});
function editor(newerInstructions?: string) {
  const v = fresh('automation');
  Object.assign(v.definition, {
    profileName: 'Werk',
    name: 'Test',
    instructions: 'Lesen',
    goals: ['O1'],
    outputSettings: { ...outputDefaults },
  });
  if (newerInstructions) {
    v.revision = 1;
    flowList.push(v, {
      ...v,
      revision: 2,
      definition: { ...v.definition, instructions: newerInstructions },
    });
  }
  render(
    <MemoryRouter>
      <OfficeFlows
        initial={v}
        profileName='Werk'
        profileId={v.definition.profileId}
        modules={<span />}
        tools={<span />}
        brand={<span />}
        profile={<span />}
        openHistory={vi.fn()}
        close={vi.fn()}
      />
    </MemoryRouter>,
  );
  return v;
}
function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector);
  expect(button).toBeTruthy();
  fireEvent.click(button!);
}
it('keeps unsaved input after a failed keep and submits the same revision on retry', async () => {
  const v = editor();
  fireEvent.change(document.querySelector('#flow-steps')!, {
    target: { value: 'Geändert' },
  });
  click('[data-f7=back]');
  api.mockRejectedValueOnce(new Error('Konflikt'));
  click('[data-control-id=keep]');
  await waitFor(() =>
    expect(
      document.querySelector<HTMLButtonElement>('[data-control-id=keep]')
        ?.disabled,
    ).toBe(false),
  );
  expect(screen.getByText(/flowSaveUnknown/u)).toBeTruthy();
  expect(
    document.querySelector<HTMLTextAreaElement>('#flow-steps')?.value,
  ).toBe('Geändert');
  api.mockResolvedValueOnce({ data: { ...v, revision: 1 } });
  click('[data-control-id=keep]');
  await screen.findByText('Entwurf gespeichert · V1');
  const [first, retry] = api.mock.calls;
  expect(first.slice(0, 4)).toEqual(retry.slice(0, 4));
  expect(first[4]).toBeInstanceOf(AbortSignal);
  expect(retry[4]).toBeInstanceOf(AbortSignal);
  expect(first[4]).not.toBe(retry[4]);
  expect(api.mock.calls[1][2]).toMatchObject({
    expectedRevision: 0,
    definition: { instructions: 'Geändert' },
  });
  expect(refetch).toHaveBeenCalledTimes(1);
});
it('guards local corrections when opening the newer revision of the same flow', () => {
  editor('Aktueller gespeicherter Auftrag');
  const instructions =
    document.querySelector<HTMLTextAreaElement>('#flow-steps')!;
  fireEvent.change(instructions, { target: { value: 'Lokale Korrektur' } });
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Entwurf speichern' })
      .disabled,
  ).toBe(true);

  const reopen = screen.getByRole('button', {
    name: 'Neuere Fassung öffnen · V2',
  });
  fireEvent.click(reopen);
  const confirmation = () => within(screen.getByRole('alertdialog'));
  fireEvent.click(confirmation().getByRole('button', { name: 'Abbrechen' }));
  expect(instructions.value).toBe('Lokale Korrektur');

  fireEvent.click(reopen);
  fireEvent.click(confirmation().getByRole('button', { name: 'Verwerfen' }));
  expect(
    document.querySelector<HTMLTextAreaElement>('#flow-steps')?.value,
  ).toBe('Aktueller gespeicherter Auftrag');
  expect(
    screen.queryByRole('button', { name: 'Neuere Fassung öffnen · V2' }),
  ).toBeNull();
  expect(api).not.toHaveBeenCalled();
});

it('shows mappings only for O2 and invalidates the displayed draft check on map', async () => {
  editor();
  click('[data-f7=tab][data-v="2"]');
  for (const goal of ['O1', 'O3', 'O4']) {
    if (goal !== 'O1') click('[data-v="outputs|' + goal + '"]');
    expect(document.querySelector('[data-control-id=map]')).toBeNull();
    expect(document.querySelector('[data-goal="' + goal + '"]')).toBeTruthy();
    click('[data-v="outputs|' + goal + '"]');
  }
  click('[data-v="outputs|O2"]');
  click('[data-f7=tab][data-v="3"]');
  fireEvent.click(screen.getByText('Entwurf prüfen'));
  expect(screen.getByText('Entwurfsprüfung')).toBeTruthy();
  click('[data-f7=tab][data-v="2"]');
  click('[data-control-id=map]');
  expect(document.querySelectorAll('[id^=source][role=combobox]')).toHaveLength(
    2,
  );
  expect(screen.getAllByText('Ziel wählen')).toHaveLength(2);
  expect(screen.queryByText('Entwurfsprüfung')).toBeNull();
  expect(
    document.querySelector<HTMLButtonElement>('[data-f7=save]')?.disabled,
  ).toBe(true);
});

import { TrialHistory } from '../../client/pages/settings/office-trial-history.js';
import { agentNames } from '../../client/pages/settings/office-sequence.js';
import { entryDraft } from '../../client/pages/settings/office-copy.js';
it('withdraws an open history on knowledge revocation and on profile change', async () => {
  const v = fresh('workflow');
  const view = () => <TrialHistory version={{ ...v }} />;
  const ui = render(view());
  api.mockImplementation(async (path: string) =>
    path === 'users/me/preferences'
      ? { data: {} }
      : {
          data: [
            {
              at: '2026-12-17T23:15:00Z',
              eventId: 'one',
              reason: 'Stand A',
              status: 'completed',
              outputs: [{ goal: 'O1', channel: 'Hinweis', text: 'Prüfblatt' }],
            },
          ],
        },
  );
  fireEvent.click(screen.getByText('Testprotokoll öffnen'));
  fireEvent.click(await screen.findByRole('button', { name: /Stand A/ }));
  await screen.findByText(/Hinweis · Prüfblatt/);
  v.knowledgeReview = true;
  ui.rerender(view());
  expect(screen.queryByText(/Hinweis · Prüfblatt/)).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true);
  v.knowledgeReview = false;
  v.definition.profileId = crypto.randomUUID();
  ui.rerender(view());
  expect(screen.queryByText(/Hinweis · Prüfblatt/)).toBeNull();
});
it('excludes archived and foreign agents and strips the rights of an agent copy', () => {
  const source = {
    Name: 'Technik',
    Aufgabe: 'Prüfen',
    Anweisung: 'Lesen',
    Aktionen: 'lesen',
    Skills: 'Abgleich',
    Modell: 'Analyse',
    Wissen: 'Profilwissen',
    Werkzeuge: 'PDF',
  };
  const copy = entryDraft(source, 1, 0, true);
  expect(copy).toEqual({
    Name: 'Technik Kopie',
    Aufgabe: 'Prüfen',
    Anweisung: 'Lesen',
  });
  const prefs = {
    'office.r14.a.1.0.x': source,
    'office.r14.b.1.0.y': { Name: 'Fremd' },
    'office.r14.a.1.0.z': copy,
    'office.r14.a.archive.1.0': { x: '1' },
  };
  expect(agentNames('a', prefs)).toEqual(['Technik Kopie']);
});

import { OrderChat } from '../../client/pages/settings/office-modul-chat.js';
it('starts only on a user question, keeps a follow-up in the same context and resets on selection change', async () => {
  const props = {
    version: { ...fresh('chat'), revision: 1, sequence: 1, active: true },
    profileId: crypto.randomUUID(),
    relationshipId: 'r',
  };
  const ui = render(<OrderChat {...props} />);
  expect(api).not.toHaveBeenCalled();
  const ask = (question: string) => {
    fireEvent.change(screen.getByLabelText('Frage zum Auftragsstand'), {
      target: { value: question },
    });
    fireEvent.click(screen.getByText('Auftragsstand abfragen'));
  };
  api.mockResolvedValueOnce({
    data: {
      company: 'Werk',
      revision: 1,
      answer: [
        {
          lineId: '02',
          orderId: 'AB',
          kind: 'Rechnung',
          value: '3 kg',
          location: 'S. 1',
        },
      ],
    },
  });
  ask('Auftragsstand?');
  await screen.findByText(/AB · 02 · Rechnung/);
  api.mockResolvedValueOnce({
    data: { company: 'Werk', revision: 2, answer: [] },
  });
  ask('Und Lieferung?');
  await screen.findByText(/Keine belegten Angaben/);
  expect(api.mock.calls[1][2].chatId).toBe(api.mock.calls[0][2].chatId);
  expect(api.mock.calls[1][2].filter).toBeUndefined();
  ui.rerender(<OrderChat {...props} messageId='fremd' />);
  expect(screen.queryByText('Werk')).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('');
  api.mockRejectedValueOnce(new Error('Entzogen'));
  ask('Auftragsstand?');
  await screen.findByRole('alert');
  expect(api.mock.calls[2][2]).toMatchObject({
    revision: 0,
    filter: { relationshipId: 'r' },
    view: 'Postfach',
    messageId: 'fremd',
  });
  expect(api.mock.calls[2][2].chatId).not.toBe(api.mock.calls[1][2].chatId);
});
import { MailChat } from '../../client/pages/settings/office-mail-chat.js';
import { OfficeSteps } from '../../client/pages/settings/office-steps.js';
import { step } from '../../client/pages/settings/office-draft.js';
it('T24 limits the copied role to one step with empty scope and skills and no inherited write or PDF', () => {
  const d = fresh('workflow').definition;
  d.steps = [
    { ...step('Agent', 'prüfen', 'Leser'), skills: ['Recherche'], pdf: true },
    step('Zielaktion', 'zeigen'),
  ];
  const update = vi.fn();
  const { container } = render(
    <OfficeSteps d={d} agents={['Leser']} update={update} />,
  );
  fireEvent.click(screen.getByText(/Rolle nur für diesen Schritt/));
  const copy = update.mock.calls[0][0];
  expect(copy[0]).toMatchObject({
    skills: [],
    scope: [],
    pdf: false,
    action: 'Lesen',
  });
  expect(copy[1]).toBe(d.steps[1]);
  expect(d.steps[0].skills).toEqual(['Recherche']);
  expect(container.textContent).toContain('Leser');
});
it('T34/T05 gates dictation, clears on revoke, matches typed forwarding, and retains restricted mail-only replies', () => {
  const sample = {
    brand: 'Werk',
    account: 'Konto',
    signature: 'Signatur',
    forward: 'Ziel',
    read: '1',
    link: '1',
    model: '1',
    crm: '1',
    role: 'Eigentümer',
    write: '1',
    attachments: '1',
    allowVoice: '1',
    'a3.enabled': '1',
    'a3.chat': '1',
    price: '900 EUR',
  };
  const ui = (patch: Record<string, string>) => (
    <MailChat
      sample={{ ...sample, ...patch }}
      launch={null}
      profileName='Werk'
      question={false}
      sourceBlocked={false}
      navigate={vi.fn()}
      letters={[
        {
          id: 'M-82',
          subject: 'Bestellung 900 EUR',
          address: 'a@example.invalid',
        },
      ]}
      selection={['M-82']}
      profile={{ data: { profileId: 'a' } } as never}
      close={vi.fn()}
    />
  );
  const { container, rerender } = render(ui({}));
  const button = (id: string) =>
    container.querySelector('[data-ak="' + id + '"]') as HTMLButtonElement;
  expect(button('mic').disabled).toBe(true);
  rerender(ui({ voiceGranted: '1' }));
  fireEvent.click(button('mic'));
  fireEvent.click(button('mic'));
  const box = container.querySelector('textarea')!;
  const typed = box.value;
  expect(typed).toContain('Ziel');
  fireEvent.click(button('ask'));
  const draft = () => container.querySelector('.aResult p')?.textContent;
  const first = draft();
  expect(first).toContain('Konto · Signatur');
  expect(first).not.toContain('900 EUR');
  expect(first).toContain('ohne Anhang');
  fireEvent.click(button('discard'));
  fireEvent.change(box, { target: { value: typed } });
  fireEvent.click(button('ask'));
  expect(draft()).toBe(first);
  rerender(ui({ voiceGranted: '0' }));
  expect(draft()).toBeUndefined();
  rerender(ui({ crm: '0' }));
  fireEvent.change(container.querySelector('textarea')!, {
    target: { value: 'Preis?' },
  });
  fireEvent.click(button('ask'));
  expect(container.textContent).toContain('Nur E-Mail');
  expect(container.textContent).not.toContain('900 EUR');
});
import { ForwardSelection } from '../../client/pages/settings/office-modul-selection.js';
import { Launch } from '../../client/pages/settings/office-launch.js';
import { personalTimestamp } from '../../client/pages/settings/office-field-data.js';
import { personalValues } from '../../client/pages/settings/office-editor-settings.js';
it('T34 selects one authorized target, disambiguates the same recipient and never saves on input', () => {
  const select = vi.fn();
  const choices = ['A', 'B'].map((id) => ({
    id,
    operation: 'draft',
    detail: {
      orderId: id,
      accountId: 'Konto',
      signature: 'S',
      recipientId: 'Ricardo',
      lines: ['01', '02'],
      attachments: [{ id: 'pdf' }],
    },
  }));
  render(<ForwardSelection profileId='p' choices={choices} select={select} />);
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Leite diese Bestellung an Ricardo weiter.' },
  });
  fireEvent.click(screen.getByText('Weiterleitung prüfen'));
  expect(select).toHaveBeenLastCalledWith([]);
  fireEvent.click(screen.getAllByText('Diesen Entwurf auswählen')[1]);
  expect(select).toHaveBeenLastCalledWith(['B']);
  expect(api).not.toHaveBeenCalled();
});
it('hides revoked tiles and sends the current sequence on start', async () => {
  const v = { ...fresh('automation'), active: true, sequence: 5, revision: 1 };
  v.definition.name = 'Quelle';
  const ui = (launchBlocked: boolean) => (
    <Launch
      events={{ current: new Map() }}
      versions={[{ ...v, launchBlocked }]}
      view={4}
      identity='M-82'
      source='Auswahl'
      ambiguous={false}
      sent={false}
      opened={false}
    />
  );
  api.mockResolvedValueOnce({
    data: { status: 'completed', reason: 'OK', outputs: [] },
  });
  const { rerender } = render(ui(false));
  fireEvent.click(screen.getByRole('button'));
  expect(api).toHaveBeenCalledWith(
    'systemSettings/officeFlows/dispatch',
    'POST',
    expect.objectContaining({ sequence: 5 }),
  );
  rerender(ui(true));
  expect(screen.queryByRole('button')).toBeNull();
});
it('keeps the viewer date and timezone independent of sender settings across daylight saving and date boundaries', () => {
  const viewer = personalValues({
    Zeitzone: 'America/New_York',
    Datumsformat: 'JJJJ-MM-TT',
    Signatur: 'S',
    Profil: 'Nord',
  });
  expect(viewer).toEqual({
    Zeitzone: 'America/New_York',
    Datumsformat: 'JJJJ-MM-TT',
  });
  expect(personalTimestamp('2026-03-08T06:59:59Z', viewer)).toContain(
    '01:59:59',
  );
  expect(personalTimestamp('2026-03-08T07:00:00Z', viewer)).toContain(
    '03:00:00',
  );
  expect(personalTimestamp('2026-01-01T01:00:00Z', viewer)).toContain(
    '2025-12-31',
  );
  expect(
    personalTimestamp('2026-01-01T01:00:00Z', { Zeitzone: 'Europe/Berlin' }),
  ).toContain('01.01.2026');
});
import { Tools } from '../../client/pages/settings/office-mail-actions.js';
import { previewConfig } from '../../client/pages/settings/office-preview-config.js';
it('Tile prüft Reihenfolge, Ort, Symbol, Auswahl und Entzug vor dem Start', () => {
  const start = vi.fn(),
    isolate = vi.fn();
  const config = {
    ...previewConfig({}),
    'a1.order': '1',
    'a0.order': '2',
    'a1.label': 'Eingang prüfen',
    'a1.icon': 'mail',
    'a1.place': '1',
    'a2.place': '2',
    'a3.view': '9',
  };
  const ui = (
    ids: string[],
    detail = false,
    change: Record<string, string> = {},
  ) => (
    <Tools
      config={{ ...config, ...change }}
      ids={ids}
      detail={detail}
      text='Bestellung'
      sent={false}
      start={start}
      isolate={isolate}
    />
  );
  const { container, rerender } = render(ui([]));
  const visible = () =>
    Array.from(container.querySelectorAll('[data-ak=start]'), (el) =>
      el.getAttribute('data-v'),
    );
  expect(visible()).toEqual([]);
  rerender(ui(['M-82']));
  expect(visible()).toEqual(['1', '0', '5']);
  const btn = screen.getByTitle('Eingang prüfen · Auftragszeilen');
  expect(btn.querySelector('svg.lucide-mail')).toBeTruthy();
  fireEvent.click(btn);
  expect(start).toHaveBeenCalledWith({
    index: 1,
    event: false,
    error: undefined,
  });
  rerender(ui(['M-82'], true));
  expect(visible()).toEqual(['0', '2', '5']);
  rerender(ui(['M-82', 'M-83']));
  expect(visible()).toEqual(['0']);
  fireEvent.click(screen.getByText('Anhänge ablegen'));
  fireEvent.click(screen.getByText('M-83'));
  expect(isolate).toHaveBeenCalledWith('M-83');
  expect(start).toHaveBeenCalledTimes(1);
  rerender(ui(['M-82', 'M-83'], false, { 'a0.batch': '0' }));
  expect(visible()).toEqual([]);
  rerender(ui(['M-82'], false, { 'a1.denied': '1' }));
  expect(visible()).toEqual(['0', '5']);
  rerender(ui(['M-82'], false, { read: '0' }));
  expect(visible()).toEqual([]);
});
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { act } from '@testing-library/react';
it('discards stale trial responses after access changes without refetching', async () => {
  const v = fresh('workflow');
  const data = {
    data: [
      {
        eventId: 'id',
        at: '2026-12-17T23:15:00Z',
        status: 'completed',
        reason: 'PDF alt',
        outputs: [],
      },
    ],
  };
  let finish!: (result: typeof data) => void;
  const pending = new Promise<typeof data>((resolve) => {
    finish = resolve;
  });
  api
    .mockClear()
    .mockImplementation((path: string) =>
      path === 'users/me/preferences' ? Promise.resolve({ data: {} }) : pending,
    );
  render(<TrialHistory version={v} />);
  const button = screen.getByText('Testprotokoll öffnen');
  fireEvent.click(button);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  await act(async () => {
    withdrawTrialAccess(v.definition.profileId);
    finish(data);
    await pending;
  });
  expect(screen.queryByText(/PDF alt/)).toBeNull();
  api.mockImplementation(async (path: string) =>
    path === 'users/me/preferences' ? { data: {} } : data,
  );
  fireEvent.click(button);
  await screen.findByText(/PDF alt/);
  act(() => withdrawTrialAccess('other'));
  expect(screen.getByText(/PDF alt/)).toBeTruthy();
  act(() => withdrawTrialAccess(v.definition.profileId));
  expect(screen.queryByText(/PDF alt/)).toBeNull();
  expect(api).toHaveBeenCalledTimes(4);
});
