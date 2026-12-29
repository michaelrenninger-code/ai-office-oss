// Copies are new drafts. Never inherit identifiers, credentials, grants or test receipts.
export function entryDraft(
  source: Record<string, string>,
  area: number,
  tab: number,
  copy: boolean,
) {
  const label = area === 1 && !tab ? 'Name' : 'Name des Eintrags';
  const draft: Record<string, string> = {};
  if (copy) {
    for (const key of [
      'Aufgabe',
      'Anweisung',
      'Anbieter',
      'Farbschema',
      'Sprache',
      'Datumsformat',
      'Zeitzone',
      'Ereignis',
      'Ruhezeit ab',
      'Ruhezeit bis',
      'Beschreibung',
      'Schwelle in Prozent',
      'Rabatt in Prozent',
    ]) {
      if (source[key]) draft[key] = source[key];
    }
    draft[label] = (source[label] || 'Entwurf') + ' Kopie';
  }
  if (area === 1 && tab)
    Object.assign(draft, {
      Schlüssel: '',
      Freigabe: 'Gesperrt',
      Verbindung: 'Neu verbinden',
    });
  if (area === 2 && tab)
    Object.assign(draft, {
      Verbindung: 'Recht entzogen',
      Dienste: '',
      Berechtigung: 'Lesen',
      Richtung: 'Nur importieren',
    });
  if (area === 5 && tab)
    Object.assign(draft, {
      Rolle: 'Lesen',
      Vorgänge: 'Lesen',
      'Sichtbare Bereiche': '',
      Feldrechte: 'Keine',
    });
  return draft;
}
