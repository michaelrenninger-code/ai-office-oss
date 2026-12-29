import { it, expect } from 'vitest';
import {
  fieldError,
  fieldSpecs,
  checkEntry,
  optionsFor,
  specFor,
} from '../../client/pages/settings/office-field-data.js';

it('has unique native IDs per section, labels and valid defaults', () => {
  const keys = new Set<string>();
  for (const [name, s] of Object.entries(fieldSpecs)) {
    expect(s.question.trim()).not.toBe('');
    const id = name[0] + '.' + s.id;
    expect(keys.has(id)).toBe(false);
    keys.add(id);
    if (s.choices.length)
      for (const o of s.initial.split(', ')) expect(s.choices).toContain(o);
  }
  expect(keys.size).toBe(50);
});
it('invalidates provider checks and requires a complete custom connection', () => {
  const v = {
    Schlüssel: 'Gültiger Platzhalter',
    Modelle: 'Standard',
    Aufgaben: 'Chat',
  };
  expect(checkEntry(1, v, true)).toBe('');
  expect(checkEntry(1, v, false)).toContain('testen');
  expect(
    checkEntry(1, { ...v, Schlüssel: 'Ungültiger Platzhalter' }, true),
  ).toContain('fehlgeschlagen');
  expect(checkEntry(1, { ...v, 'Eigener Anbieter': 'Test' }, true)).toContain(
    'Modellnamen',
  );
  expect(checkEntry(1, { ...v, Aufgaben: '' }, true)).toContain('Aufgabe');
  expect(optionsFor(specFor(1, 'Modelle'), { Anbieter: 'Anthropic' })).toEqual([
    'Analyse',
  ]);
});
it('limits selectable resources to the chosen services and checks write rights', () => {
  const v = {
    Kontoname: 'Test',
    Adresse: 'test@example.org',
    Verbindung: 'Verbunden',
    Dienste: 'E-Mail, Kalender',
    Berechtigung: 'Lesen',
    Richtung: 'Nur importieren',
    'Ordner, Kalender und Listen': 'Archiv, Teamkalender',
  };
  expect(checkEntry(2, v, false)).toBe('');
  expect(checkEntry(2, { ...v, Richtung: 'Beidseitig' }, false)).toContain(
    'Schreibrecht',
  );
  expect(
    checkEntry(2, { ...v, 'Ordner, Kalender und Listen': 'Archiv' }, false),
  ).toContain('jeden Dienst');
  expect(
    checkEntry(2, { ...v, Verbindung: 'Trennen', Dienste: '' }, false),
  ).toBe('');
  expect(optionsFor(specFor(2, 'Dienste'), { Anbieter: 'WhatsApp' })).toEqual([
    'Nachrichten',
  ]);
  expect(optionsFor(specFor(2, 'Ordner, Kalender und Listen'), v)).toEqual([
    'Posteingang',
    'Archiv',
    'Teamkalender',
  ]);
});
it('checks display names, delivery channels and both clock fields', () => {
  expect(checkEntry(3, { Anzeigename: '  ' }, false)).toContain('Anzeigename');
  const v = {
    Kanäle: 'In der App',
    'Ruhezeit ab': '23:59',
    'Ruhezeit bis': '00:00',
  };
  expect(checkEntry(4, v, false)).toBe('');
  for (const k of Object.keys(v))
    expect(checkEntry(4, { ...v, [k]: '' }, false)).toContain('prüfen');
  for (const time of ['24:00', '12:60', '00:-1', '3:00', '12:34:56'])
    expect(fieldError('Ruhezeit ab', time)).toBeTruthy();
});
it('rejects write access for readers, missing approvals and a login lockout', () => {
  expect(
    checkEntry(5, { Rolle: 'Lesen', Vorgänge: 'Lesen, Bearbeiten' }, false),
  ).toContain('nur Lesen');
  expect(checkEntry(7, {}, false)).toContain('Blockieren');
  expect(checkEntry(8, { Anmeldung: 'Alle sperren' }, false)).toContain(
    'Anmeldung',
  );
  for (const v of ['0', '5,75', '100'])
    expect(fieldError('Schwelle in Prozent', v)).toBe('');
  for (const v of ['-1', '100,01', '1e1', 'NaN', ' '])
    expect(fieldError('Schwelle in Prozent', v)).toBeTruthy();
});
