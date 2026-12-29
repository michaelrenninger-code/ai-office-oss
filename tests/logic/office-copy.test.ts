import { it, expect } from 'vitest';
import { entryDraft } from '../../client/pages/settings/office-copy.js';
const source = {
  'Name des Eintrags': 'Vorlage',
  Name: 'Prüfung',
  Schlüssel: 'K',
  Kennung: 'Q',
  Kontoname: 'Name',
  Adresse: 'M',
  Rolle: 'Eigentümer',
  Verbindung: 'Verbunden',
  Werkzeuge: 'PDF',
  Wissen: 'Profilwissen',
  Tabellen: 'Lesen',
  Skills: 'Abgleich',
  Anweisung: 'Nur vergleichen',
  Freigabe: 'Team',
  Anbieter: 'OpenAI',
  'Verbindung testen': 'OK',
};
it('creates an independent agent without tools or inherited data access', () => {
  const copy = entryDraft(source, 1, 0, true);
  expect(copy.Name).toBe('Prüfung Kopie');
  expect(copy.Anweisung).toBe(source.Anweisung);
  for (const field of [
    'Kennung',
    'Skills',
    'Werkzeuge',
    'Wissen',
    'Tabellen',
    'Schlüssel',
    'Verbindung testen',
    'Freigabe',
  ])
    expect(copy).not.toHaveProperty(field);
});
it.each([false, true])(
  'starts with no assigned key or resource, copy=%s',
  (copy) => {
    const access = entryDraft(source, 1, 1, copy);
    expect(access.Schlüssel).toBe('');
    expect(access.Freigabe).toBe('Gesperrt');
    expect(access).not.toHaveProperty('Verbindung testen');
    const connection = entryDraft(source, 2, 1, copy);
    expect(connection.Verbindung).toBe('Recht entzogen');
    expect(connection).not.toHaveProperty('Adresse');
    expect(connection).not.toHaveProperty('Kontoname');
    expect(entryDraft(source, 5, 1, copy).Rolle).toBe('Lesen');
    expect(source.Schlüssel).toBe('K');
  },
);
