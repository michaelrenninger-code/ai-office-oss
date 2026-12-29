// @vitest-environment node
import { expect, it } from 'vitest';
import { sheet } from '../../server/providers/crm/office-knowledge.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import type { DatabaseManager } from '@nocobase/db';
type Draft = Parameters<typeof sheet>[2];
const prefix = 'office.r14.profile.';
const base = {
  Name: 'Prüfung',
  Modell: 'Analyse',
  Anweisung: 'Bestellung prüfen',
  Werkzeuge: 'Postfach, PDF',
  Wissen: 'Profilwissen',
  Aktionen: 'lesen, vorschlagen',
  Skills: 'Abgleich',
};
const actor = { id: 'owner' } as Actor;
function database(agent: typeof base, extra: [string, unknown][] = []) {
  const rows = ['sample', '5.0', 'knowledge', '1.0.a'].map((k, i) => ({
    key: prefix + k,
    id: String(i),
    updatedAt: '2026-12-19',
    value: JSON.stringify(
      [
        { edition: '1' },
        { 'Aktionen je Profil': 'Wissen' },
        { edition: '2', blocked: 'no' },
        agent,
      ][i],
    ),
  }));
  for (const [key, value] of extra) {
    rows.push({
      key: prefix + key,
      id: String(rows.length),
      updatedAt: '2026-12-19',
      value: JSON.stringify(value),
    });
  }
  const query = {
    selectFrom: () => query,
    select: () => query,
    where: () => query,
    orderBy: () => query,
    execute: async () => rows,
  };
  return { query: () => query } as unknown as DatabaseManager;
}
const draft = {
  profileId: 'profile',
  steps: [{ type: 'Agent', agent: 'Prüfung', action: 'Vorschlag', pdf: true }],
} as Draft;
it.each([
  ['Modell', 'Kompakt', true],
  ['Anweisung', 'Neue Anleitung', true],
  ['Skills', 'Recherche', true],
  ['Werkzeuge', 'Postfach', false],
  ['Wissen', 'Kein Zugriff', false],
  ['Aktionen', 'lesen', false],
  ['Aktionen', 'vorschlagen', false],
  ['Name', 'Andere Prüfung', false],
] as const)(
  'invalidates a checked revision when %s changes to %s',
  async (field, value, allowed) => {
    const previous = await sheet(database(base), actor, draft, false);
    expect(previous?.edition).toBe('2');
    const saved = { ...draft, knowledgeStamp: previous?.stamp };
    const db = database({ ...base, [field]: value });
    expect(await sheet(db, actor, saved)).toBeUndefined();
    expect(!!(await sheet(db, actor, saved, false))).toBe(allowed);
  },
);

it.each([
  ['knowledge', { edition: '1' }],
  ['archive.1.0', 'invalid'],
  ['archive.1.0', { a: '1' }],
] satisfies [string, unknown][])(
  'blocks an ambiguous, invalid, or archived sheet entry at %s',
  async (key, value) => {
    expect(
      await sheet(database(base, [[key, value]]), actor, draft, false),
    ).toBeUndefined();
  },
);
