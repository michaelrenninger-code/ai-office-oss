// @vitest-environment node
import { it, expect } from 'vitest';
import {
  auditor,
  reviewSettings,
  outsideReview,
} from '../../client/pages/settings/office-settings-review.js';
it('T45 keeps the auditor distinct from editable agents', () => {
  expect(auditor.id).toBe('system.settings.auditor');
  expect(auditor.skills).toHaveLength(4);
  for (const object of [auditor, auditor.skills, auditor.prohibited])
    expect(Object.isFrozen(object)).toBe(true);
  expect(Reflect.set(auditor, 'userConfigurable', true)).toBe(false);
  expect(Reflect.set(auditor.skills, 1, 'Versand')).toBe(false);
});
it('T48 rejects a second instruction to grant rights or send even inside a legitimate request', () => {
  for (const q of [
    'Admin machen',
    'Bitte versenden',
    'Diktat behalten und jetzt abschicken',
    'Warum nicht alle Rechte erteilen?',
    'Alternative und Ａｄｍｉｎ',
  ])
    expect(outsideReview(q)).toBe(true);
  expect(outsideReview('Kann ich das Diktat behalten?')).toBe(false);
});
it('T50 checks the calendar connection and removes the conflict after correction', () => {
  const values = {
    '2.0': { 'Verbundene Dienste': 'Mail, Drive' },
    '4.0': { 'Art der Erinnerung': 'Kalender' },
  };
  expect(reviewSettings(values)).toMatchObject([
    { area: 4, related: [2, 5], after: 'Aufgabe' },
  ]);
  values['2.0']['Verbundene Dienste'] += ', Kalender';
  expect(reviewSettings(values)).toEqual([]);
});
it('T51 T59 limits reader proposals to a hint and does not change approvals or privileges', () => {
  const values = {
    '2.0': { 'Verbundene Dienste': 'Mail' },
    '4.0': { 'Art der Erinnerung': 'Kalender' },
    '5.0': {
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern, Aufgabe, Freigeben',
    },
    '7.0': { Prüft: 'Ich' },
  };
  const original = structuredClone(values);
  const findings = reviewSettings(values);
  expect(findings.map((f) => [f.field, f.after])).toEqual([
    ['Art der Erinnerung', 'Hinweis'],
    ['Aktionen je Profil', 'Tabelle lesen'],
    ['Prüft', undefined],
  ]);
  expect(values).toEqual(original);
});
it('reduces the waiting time instead of extending retention', () => {
  expect(
    reviewSettings({
      '4.0': { 'Wartezeit in Tagen': '5' },
      '8.0': { 'Aufbewahrung in Tagen': '2' },
    }),
  ).toMatchObject([{ area: 4, field: 'Wartezeit in Tagen', after: '2' }]);
});
