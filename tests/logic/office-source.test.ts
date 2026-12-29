// @vitest-environment node
import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  excluded,
  sourceSettings,
} from '../../server/providers/crm/office-source.js';
import { auditDefinition } from '../../server/providers/crm/office-audit.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
const s = sourceSettings.parse({
  akLabel: 'Test',
  akView: '4',
  akChat: true,
  origin: 'E-Mail',
  view: 'Auswahl',
  secondary: false,
  depth: 1,
  readTables: ['profile:ab'],
  parts: ['Anhänge'],
  before: 'Alt',
  after: 'Neu',
  time: '09:00',
  repeat: 'Werktags',
  wait: 3,
  conditions: ['Profil passt', 'Anhang vorhanden'],
  logic: 'Alle',
  filter: 'PO',
  except: 'Entwurf',
});
const e = {
  source: 'po 4711',
  eventFacts: {
    before: 'Alt',
    after: 'Neu',
    attachment: true,
    time: '09:00',
    weekday: 5,
  },
  facts: { elapsed: 3, signal: 'Keines' },
};
it('honours scope, exceptions and any/all matching independently', () => {
  expect(excluded(s, 'CRM-Änderung', e)).toBeUndefined();
  expect(
    excluded(s, 'CRM-Änderung', {
      ...e,
      eventFacts: { ...e.eventFacts, before: 'Neu' },
    }),
  ).toMatch(/Wertwechsel/);
  expect(excluded(s, 'manual', { ...e, source: 'PO Entwurf' })).toMatch(
    /Ausnahme/,
  );
  expect(excluded(s, 'manual', { ...e, source: 'Anfrage' })).toMatch(
    /Suchtext/,
  );
  expect(excluded(s, 'manual', { source: e.source })).toMatch(/Bedingung/);
  expect(
    excluded({ ...s, logic: 'Mindestens eine' }, 'manual', {
      source: e.source,
    }),
  ).toBeUndefined();
  expect(excluded({ ...s, parts: [] }, 'E-Mail erhalten', e)).toMatch(
    /Nachrichtenteil/,
  );
});
it('checks simulated dates and stops on a reply', () => {
  expect(excluded(s, 'Antwort fehlt', e)).toBeUndefined();
  expect(
    excluded(s, 'Antwort fehlt', {
      ...e,
      facts: { elapsed: 2, signal: 'Keines' },
    }),
  ).toMatch(/Frist/);
  expect(
    excluded(s, 'Antwort fehlt', {
      ...e,
      facts: { elapsed: 4, signal: 'Fachliche Antwort' },
    }),
  ).toMatch(/Antwort/);
  expect(excluded(s, 'Zeitplan', e)).toBeUndefined();
  for (const f of [{ weekday: 6 }, { time: '09:01' }])
    expect(
      excluded(s, 'Zeitplan', { ...e, eventFacts: { ...e.eventFacts, ...f } }),
    ).toMatch(/Zeitplan/);
  for (const change of [
    { time: '24:00' },
    { wait: 0 },
    { depth: 3 },
    { akView: '99' },
    { parts: ['Mailtext', 'Mailtext'] },
  ])
    expect(sourceSettings.safeParse({ ...s, ...change }).success).toBe(false);
});
it('binds selected tables to stable ids and rechecks access', () => {
  const d = flowDefinition.parse({
    kind: 'automation',
    profileId: randomUUID(),
    profileName: 'A',
    name: 'A',
    start: 'manual',
    event: '',
    goals: ['O1'],
    mapping: [],
    instructions: 'Lesen',
    sourceSettings: s,
  });
  const t = { name: 'Umbenannt', id: 'profile:ab', read: ['id'], update: [] };
  expect(auditDefinition(d, [t])).toEqual([]);
  for (const table of [
    { ...t, read: [] },
    { ...t, id: 'profile:cd' },
  ])
    expect(auditDefinition(d, [table])).toEqual([
      { field: 'readTables', code: 'unknownSource' },
    ]);
});
