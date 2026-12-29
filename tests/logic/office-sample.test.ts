import { it, expect } from 'vitest';
import {
  sampleContext,
  seed,
  traceSample,
  askSample,
  type Preferences,
} from '../../client/pages/settings/office-sample.js';
import {
  sourceDefaults,
  outputDefaults,
  type Definition,
  type FlowStep,
} from '../../client/pages/settings/office-draft.js';
const key = 'office.r14.a.';
const step: FlowStep = {
  type: 'Agent',
  agent: 'A',
  instruction: 'Prüfen',
  model: 'M',
  pdf: true,
  id: '1',
  days: 1,
  scope: ['Wert'],
  stop: 'Fachliche Antwort',
  after: 'Weiter',
  rule: '',
  yes: 'Weiter',
  no: 'Stopp',
  many: 'Rückfrage',
  action: 'Vorschlag',
};
const d: Definition = {
  kind: 'workflow',
  profileId: 'a',
  profileName: 'Werkstatt',
  start: 'both',
  name: 'Messwert',
  event: 'E-Mail erhalten',
  steps: [step],
  instructions: 'Prüfen',
  mapping: [],
  goals: ['O5'],
};
function prefs(): Preferences {
  return {
    [key + 'sample']: { kind: '2', edition: '1' },
    [key + '5.0']: {
      'Aktionen je Profil': 'Wissen, Mailtext, Anhänge, Freigeben',
    },
    [key + '7.0']: { Prüft: 'Ich' },
    [key + '2.0']: { 'Verbundene Dienste': 'Mail' },
    [key + '1.0.a']: {
      Name: 'A',
      Modell: 'M',
      Werkzeuge: 'Postfach, PDF',
      Wissen: 'Profilwissen',
    },
    [key + 'knowledge']: { edition: '2' },
  };
}
it('binds G-4 to current and historical knowledge and revokes both', () => {
  const v = prefs();
  const check = (value: number, old = false) =>
    traceSample(d, sampleContext(d, v), { ...seed, value, old }, '').ok;
  expect([check(75), check(78), check(78, true), check(81, true)]).toEqual([
    false,
    true,
    false,
    true,
  ]);
  v[key + 'knowledge']!.blocked = 'yes';
  expect([check(81), check(81, true)]).toEqual([false, false]);
  v[key + 'knowledge']!.blocked = 'no';
  v[key + '5.0']!['Aktionen je Profil'] = 'Mailtext, Anhänge';
  expect(check(81)).toBe(false);
});
it('matches only intended row and respects filters, waiting and reply', () => {
  const v = prefs();
  v[key + 'sample']!.kind = '0';
  const order = {
    ...d,
    goals: ['O2'],
    mapping: [{ source: 'Bestellposition.Wunsch', field: 'Datum', table: 'T' }],
    outputSettings: { ...outputDefaults, subset: 'Auswahl' },
    sourceSettings: { ...sourceDefaults, filter: 'Termin', except: 'Absage' },
    steps: [step, { ...step, type: 'Warten' }],
  };
  const c = sampleContext(order, v);
  const check = (change: Partial<typeof seed>) =>
    traceSample(order, c, { ...seed, elapsed: true, ...change }, '');
  expect(check({})).toMatchObject({ ok: true, id: '02' });
  for (const change of [
    { row: '01' },
    { reply: true },
    { elapsed: false },
    { input: 'Termin Absage' },
    { input: 'x' },
    { foreign: true },
    { duplicate: true },
    { ambiguous: true },
    { noFile: true },
  ])
    expect(check(change).ok).toBe(false);
});
it('never loads a foreign profile by name, or a reply without model', () => {
  const v = prefs();
  const c = sampleContext({ ...d, profileId: 'b' }, v);
  expect(c.kind).toBeUndefined();
  expect(c.approvalOk).toBe(false);
  expect(askSample(c, seed, true)).toEqual(['Kein Musterbestand.']);
  v[key + '1.0.a']!.Modell = '';
  expect(askSample(sampleContext(d, v), seed, true)).toEqual([
    'Modell oder Leserecht fehlt.',
  ]);
});
