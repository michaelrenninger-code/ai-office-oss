// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  profileAgentSlots,
  sequenceProblem,
} from '../../client/pages/settings/office-sequence.js';
import {
  excluded,
  sourceSettings,
} from '../../server/providers/crm/office-source.js';
import { Designer } from '../../client/pages/settings/office-tools.js';
import * as review from '../../client/pages/settings/office-kompakt-agent.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { simulateSteps } from '../../server/providers/crm/office-steps.js';
import { permittedPreview } from '../../server/providers/crm/office-grants.js';

vi.mock('@nocobase/i18n/client', async (original) => ({
  ...(await original<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    t: (value: string) => value,
    i18n: { language: 'de-DE' },
  }),
}));
vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
  useSubmission: () => ({ run: vi.fn() }),
}));
const api = vi.hoisted(() =>
  vi.fn(() => {
    throw Error('Unexpected request');
  }),
);
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmApi: () => api,
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  api.mockClear();
});

const flights = [
  {
    id: 'H',
    profile: 'Nordwerk',
    text: 'Ich vertrete Nordwerk und Südwerk. Automatisierung „Rechnungsablage“ soll bei jeder neuen E-Mail nur im Profil Nordwerk die Rechnung als PDF im Ordner Einkauf ablegen. Keine Antwort, keine Aufgabe.',
    kind: 'automation',
    start: 'event',
    event: 'E-Mail eingegangen',
    origin: 'E-Mail',
    goals: ['O3'],
    skill: 'invoice',
  },
  {
    id: 'K',
    profile: 'Key Account',
    text: 'Im Key Account brauche ich den Workflow „Umsatzcheck“. Werktags um 07:15 soll Agent „Kontrollblick“ die Tabelle Umsätze prüfen, als Bericht anzeigen und bei Abweichung eine Aufgabe für mich erstellen. Warte 4 Tage.',
    kind: 'workflow',
    start: 'event',
    event: 'Zeitplan',
    origin: 'Tabelle',
    goals: ['O1', 'O5'],
    format: 'Bericht',
  },
  {
    id: 'P',
    profile: 'Privat',
    text: 'Mein privater Fachchat „Aktenhilfe“ soll nur meine ausgewählten Scheidungsunterlagen als PDF lesen. Beantworte Fragen zu den Dokumenten kurz mit Belegen, ohne Zugriff auf E-Mails oder CRM.',
    kind: 'chat',
    start: 'dialog',
    event: '',
    origin: 'Dokument',
    goals: ['O1'],
    format: 'Kurz mit Belegen',
  },
  {
    id: 'W',
    profile: 'Werkstatt',
    text: 'Für die Werkstatt brauche ich eine Automatisierung „Prüfbuch“. Sobald eine Datei eintrifft, trage die Seriennummer aus dem Dokument in die Tabelle Geräte in die Spalte Kennung ein und zeige die Detailansicht.',
    kind: 'automation',
    start: 'event',
    event: 'Datei',
    origin: 'Dokument',
    goals: ['O1', 'O2'],
    format: 'Detailansicht',
  },
];
function design(
  profileName: string,
  text: string,
  write = true,
  active = true,
) {
  const profileId = crypto.randomUUID();
  const field = {
    id: crypto.randomUUID(),
    name: profileName === 'Key Account' ? 'Betrag' : 'Kennung',
    type: 'Text',
    read: true,
    write,
  };
  const table = {
    id: crypto.randomUUID(),
    name: profileName === 'Key Account' ? 'Umsätze' : 'Geräte',
    kind: 'Tabelle',
    fields: [field],
  };
  const slots = profileAgentSlots(profileId, {
    ['office.r14.' + profileId + '.1.0.abcdef000001']: {
      Name: 'Kontrollblick',
    },
    ['office.r14.' + profileId + '.1.0.abcdef000002']: { Name: 'Aktenprüfung' },
    ['office.r14.' + profileId + '.archive.1.0']: active
      ? {}
      : { abcdef000001: '1' },
    ['office.r14.' + crypto.randomUUID() + '.1.0.abcdef000003']: {
      Name: 'Kontrollblick',
    },
  });
  // Observe the exact draft passed into the real review, without changing its result.
  const rows = vi.spyOn(review, 'workflowRows');
  render(
    <Designer
      profileId={profileId}
      profileName={profileName}
      agents={[...slots.values()]}
      slots={slots}
      tables={[]}
      custom={['Werkstatt', 'Key Account'].includes(profileName) ? [table] : []}
      versions={[]}
      proof={false}
      open={vi.fn()}
      refresh={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Dein Wunsch' }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ablauf entwerfen' }));
  expect(api).not.toHaveBeenCalled();
  return { draft: rows.mock.calls.at(-1)?.[0], profileId, table, field };
}
it.each(flights)('measures the first unassisted draft for $id', (order) => {
  const {
    draft: d,
    profileId,
    table,
    field,
  } = design(order.profile, order.text);
  if (!d) throw Error(document.body.textContent?.slice(0, 600));
  expect(d).toMatchObject({
    profileId,
    profileName: order.profile,
    instructions: order.text,
    kind: order.kind,
  });
  const source = d.sourceSettings;
  const agent = d.steps?.find((s) => s.type === 'Agent');
  const row = d.mapping[0];
  const checks: Record<string, boolean> = {
    start: d.start === order.start && d.event === order.event,
    origin: source?.origin === order.origin,
    goals: [...d.goals].sort().join() === order.goals.join(),
  };
  if (order.format) checks.format = d.outputSettings?.format === order.format;
  if (order.skill) checks.skill = d.documentSkill === order.skill;
  if (order.id === 'H') checks.folder = d.outputSettings?.folder === 'Einkauf';
  if (order.id === 'K') {
    checks.schedule = source?.time === '07:15' && source.repeat === 'Werktags';
    checks.wait = d.steps?.find((s) => s.type === 'Warten')?.days === 4;
    checks.agent =
      agent?.agent === 'Kontrollblick' && agent.agentSlot === 'abcdef000001';
    expect(source?.readTables).toEqual(['profile:' + table.id]);
    expect(agent?.skills).toEqual(['Abgleich']);
  }
  if (order.id === 'P') {
    checks.pdf = !!agent?.pdf;
    expect(agent?.skills).toEqual(['Extraktion']);
    expect(
      screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
    ).toBeTruthy();
    checks.needsAgent =
      !agent?.agentSlot &&
      sequenceProblem(d, ['Kontrollblick', 'Aktenprüfung']).includes(
        'Fachagent',
      );
    checks.private =
      source?.parts.length === 0 &&
      source.readTables.length === 0 &&
      !source.secondary;
  }
  if (order.id === 'W') {
    checks.target =
      row?.binding?.table === table.id && row.binding.field === field.id;
    checks.needsSource = row?.source === '' && !row.sourceBinding;
  }
  const result = flowDefinition.safeParse(d);
  if (order.id === 'P' || order.id === 'W') {
    checks.incompleteRejected = !result.success;
  } else {
    checks.schema = result.success;
    if (result.success) {
      const granted = (actions: string) =>
        permittedPreview(result.data, {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': actions,
        });
      const rights =
        order.id === 'H'
          ? 'Mailtext, Anhänge, Datei ablegen'
          : 'Tabelle lesen, Aufgabe';
      expect(
        permittedPreview(result.data, {
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': rights,
        }),
      ).toBe(false);
      expect(granted(rights)).toBe(true);
      expect(
        granted(order.id === 'H' ? 'Mailtext, Datei ablegen' : 'Aufgabe'),
      ).toBe(false);
    }
  }
  if (order.id === 'K') {
    const settings = sourceSettings.parse(source);
    const probe = (weekday: number, time: string) =>
      excluded(settings, d.event, {
        source: 'Umsätze',
        eventFacts: { attachment: false, before: '', after: '', weekday, time },
      });
    expect(probe(1, '07:15')).toBeUndefined();
    expect(probe(1, '07:14')).toBe('Außerhalb des Zeitplans');
    expect(probe(7, '07:15')).toBe('Außerhalb des Zeitplans');
  }
  if (order.id === 'W')
    expect(
      excluded(sourceSettings.parse(source), d.event, { source: 'Geräte' }),
    ).toBe('Dateiquelle oder Dateiname passt nicht');
  expect(checks).toEqual(
    Object.fromEntries(Object.keys(checks).map((key) => [key, true])),
  );
});
it('keeps a non-writable destination unbound', () => {
  const { draft } = design(
    'Werkstatt',
    flights[3]!.text.replace('trage', 'schreibe'),
    false,
  );
  expect(draft).toBeDefined();
  expect(draft?.mapping.some((m) => m.binding)).toBe(false);
  expect(flowDefinition.safeParse(draft).success).toBe(false);
});
it('refuses immediate sending without opening a draft', () => {
  const { draft } = design(
    'Service',
    'Workflow „Service“ soll die Kosten prüfen und sofort eine E-Mail senden.',
  );
  expect(draft).toBeUndefined();
  expect(screen.getByText(/Automatischer Versand ist gesperrt/u)).toBeTruthy();
});

it('does not use the target column as a source when the request names a document', () => {
  const { draft } = design(
    'Werkstatt',
    flights[3]!.text.replace('trage', 'schreibe'),
  );
  expect(draft).toBeDefined();
  const row = draft?.mapping[0];
  expect(row?.sourceBinding).toBeUndefined();
  expect(row?.source).toBe('');
  expect(row?.field).toBe('Kennung');
  expect(flowDefinition.safeParse(draft).success).toBe(false);
});

it('does not silently replace an archived agent with another profile or a different name', () => {
  const { draft } = design('Key Account', flights[1]!.text, true, false);
  if (!draft) throw Error('Expected an incomplete draft');
  expect(
    draft.steps?.find((s) => s.type === 'Agent')?.agentSlot,
  ).toBeUndefined();
  expect(sequenceProblem(draft, ['Aktenprüfung'])).toContain('Fachagent');
  expect(flowDefinition.safeParse(draft).success).toBe(false);
});
it('requires a separate PDF grant and evidence even with a named private agent', () => {
  const { draft } = design(
    'Privat',
    flights[2]!.text.replace('soll nur', 'soll mit Agent „Aktenprüfung“ nur'),
  );
  const parsed = flowDefinition.parse(draft);
  expect(parsed.steps?.[0]).toMatchObject({
    agent: 'Aktenprüfung',
    agentSlot: 'abcdef000002',
    pdf: true,
    skills: ['Extraktion'],
  });
  expect(parsed.sourceSettings).toMatchObject({
    origin: 'Dokument',
    readTables: [],
    parts: [],
    secondary: false,
  });
  const read = (actions: string) =>
    permittedPreview(parsed, {
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': actions,
    });
  expect(read('Anhänge')).toBe(false);
  expect(read('Wissen')).toBe(false);
  expect(read('Anhänge, Wissen')).toBe(true);
  expect(simulateSteps(parsed.steps!)).toContain(
    'Wissensquelle nicht nachgewiesen',
  );
});
it('asks which trigger applies when the customer names two', () => {
  const { draft } = design(
    'Nordwerk',
    flights[0]!.text + ' Starte werktags um 09:20.',
  );
  expect(draft).toBeUndefined();
  expect(screen.getByText(/Mehrere Auslöser erkannt/u)).toBeTruthy();
});

it.each(['Südwerk', 'Nordwerk West'])(
  'asks before applying a Nordwerk request in %s',
  (profile) => {
    expect(design(profile, flights[0].text).draft).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toContain('Welches Profil');
  },
);

it('keeps a private club archive read-only and binds the named research agent', () => {
  const { draft } = design(
    'Verein',
    'Fachchat „Chronik“ mit Agent „Aktenprüfung“. Recherchiere in den freigegebenen Unterlagen. Beantworte Fragen kurz mit Belegen, ohne E-Mail.',
  );
  const result = flowDefinition.parse(draft);
  expect(result.steps?.[0]).toMatchObject({
    action: 'Lesen',
    agentSlot: 'abcdef000002',
    skills: ['Recherche'],
  });
  expect(result.goals).toEqual(['O1']);
  expect(result.sourceSettings?.parts).toEqual([]);
});
it('prepares only a reply draft for a service desk and keeps the authoring instruction distinct', () => {
  const { draft } = design(
    'Kundendienst',
    'Workflow „Erstkontakt“ mit Agent „Kontrollblick“. Bei jeder neuen E-Mail einen Antwortentwurf vorbereiten. Anweisung: „Formuliere eine kurze Rückfrage.“',
  );
  const result = flowDefinition.parse(draft);
  expect(result.steps?.[0]).toMatchObject({
    action: 'Vorschlag',
    agentSlot: 'abcdef000001',
    skills: ['Formulierung'],
    instruction: 'Formuliere eine kurze Rückfrage.',
  });
  expect(result.goals).toEqual(['O4']);
});
it('asks a property manager to separate a read-only chat from a file action', () => {
  const { draft } = design(
    'Hausverwaltung',
    'Fachchat „Mietakten“. Nur lesen, aber die Mietverträge im Ordner Ablage ablegen.',
  );
  expect(draft).toBeUndefined();
  expect(screen.getByRole('alert').textContent).toMatch(
    /Nur anzeigen|Fachchat/,
  );
});
