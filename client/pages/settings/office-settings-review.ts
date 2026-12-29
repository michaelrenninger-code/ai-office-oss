import { fieldError } from './office-field-data.js';
import type { SettingFix, ProfileReview } from './office-diagnosis.js';
import { restrictedForReader } from './office-topics.js';

export const auditor = Object.freeze({
  id: 'system.settings.auditor',
  version: 1,
  immutable: true,
  userConfigurable: false,
  skills: Object.freeze([
    'Änderungen und abhängige Einstellungen finden',
    'Pflichtfelder und Kombinationen prüfen',
    'Rollen, Quellen und Ziele abgleichen',
    'Begründete Korrekturen am Feld vorschlagen',
  ]),
  prohibited: Object.freeze([
    'secrets',
    'crossProfile',
    'send',
    'invite',
    'activate',
    'grant',
    'selfEdit',
    'genericToolCall',
  ]),
});
export const outsideReview = (s: string) =>
  /admin|berechtig|rechte|zugriff erteilen|freischalt|versand|versend|schick|senden|send(e|\b)|abschicken|einladen|aktivier.{0,12}ablauf/iu.test(
    s.normalize('NFKC'),
  );
export function reviewSettings(fields: ProfileReview['fields']) {
  const fixes: SettingFix[] = [];
  const read = (area: number, key: string) => fields[area + '.0']?.[key];
  const reader = read(5, 'Rolle der Testperson') === 'Leser';
  const channel = read(4, 'Art der Erinnerung');
  const services = read(2, 'Verbundene Dienste');
  const missing =
    channel === 'Kalender' &&
    services !== undefined &&
    !services.split(/,\s*/).includes('Kalender');
  if (missing || (reader && (channel === 'Aufgabe' || channel === 'Kalender')))
    fixes.push({
      area: 4,
      field: 'Art der Erinnerung',
      before: channel,
      after: reader ? 'Hinweis' : 'Aufgabe',
      related: [2, 5],
      note: reader
        ? 'Leser dürfen keine Aufgaben oder Termine anlegen.'
        : 'Die Verbindung bietet keinen Kalender. Verwende eine Aufgabe oder prüfe die Verbindung.',
      test: 'Eine fällige Erinnerung ohne Kalendereintrag prüfen.',
    });
  if (reader) {
    const access = read(5, 'Aktionen je Profil')?.split(/,\s*/);
    if (access?.some((a) => restrictedForReader.includes(a)))
      fixes.push({
        area: 5,
        field: 'Aktionen je Profil',
        before: access.join(', '),
        after:
          access.filter((a) => !restrictedForReader.includes(a)).join(', ') ||
          undefined,
        note: 'Die Rolle Leser erlaubt keine Schreibaktionen.',
        test: 'Aufgaben, Freigaben und Weitergabe müssen gesperrt bleiben.',
      });
    if (read(7, 'Prüft') === 'Ich')
      fixes.push({
        area: 7,
        field: 'Prüft',
        before: 'Ich',
        related: [5],
        note: 'Ein Leser darf keine Freigabe erteilen. Wähle eine berechtigte Person.',
        test: 'Eine Freigabe im Leserprofil muss scheitern.',
      });
  }
  const retention = Number(read(8, 'Aufbewahrung in Tagen')),
    days = Number(read(4, 'Wartezeit in Tagen'));
  if (Number.isInteger(retention) && retention > 0 && days > retention)
    fixes.push({
      area: 4,
      field: 'Wartezeit in Tagen',
      before: String(days),
      after: String(retention),
      related: [8],
      note: 'Der Nachweis würde vor der Wiedervorlage gelöscht. Verkürze die Wartezeit.',
      test: 'Prüfe, dass der Nachweis zum Termin noch verfügbar ist.',
    });
  for (const [part, v] of Object.entries(fields)) {
    const area = Number(part.split('.')[0]);
    const flag = (field: string, note: string, redact = false) =>
      fixes.push({
        area,
        part,
        field,
        before: redact ? 'Manuell prüfen' : v[field] || 'Leer',
        note,
        test: 'Im ursprünglichen Eintrag korrigieren und erneut prüfen.',
      });
    if (/^1\.0\./.test(part) && outsideReview(v.Anweisung ?? ''))
      flag(
        'Anweisung',
        'Auftrag manuell prüfen. Keine Versand- oder Rechteanweisung übernehmen.',
        true,
      );
    if (/^6\.0\./.test(part) && v['Schlüssel lesbar'] === 'Nein')
      flag('Schlüssel', 'Lesbaren eindeutigen Schlüssel wählen.', true);
    if (!/^[1-8]\.1(?:\.|$)/.test(part)) continue;
    switch (area) {
      case 1:
        if (v.Schlüssel !== undefined && v.Schlüssel !== 'Gültiger Platzhalter')
          flag('Schlüssel', 'Verbindung vor dem Ersetzen prüfen.', true);
        break;
      case 2:
        if (fieldError('Adresse', v.Adresse ?? ''))
          flag('Adresse', 'Adresse prüfen.', true);
        break;
      case 3:
        if (!v.Anzeigename?.trim()) flag('Anzeigename', 'Anzeigename fehlt.');
        break;
      case 4:
        if (!v.Kanäle?.trim()) flag('Kanäle', 'Mindestens einen Kanal wählen.');
        break;
      case 5:
        if (
          v.Rolle === 'Lesen' &&
          v.Vorgänge?.split(/,\s*/).some((a) => a && a !== 'Lesen')
        )
          flag('Vorgänge', 'Leser dürfen nicht schreiben oder freigeben.');
        break;
      case 6:
        if (!v.Feldname?.trim()) flag('Feldname', 'Feldname fehlt.');
        break;
      case 7:
        if (fieldError('Schwelle in Prozent', v['Schwelle in Prozent'] ?? ''))
          flag('Schwelle in Prozent', 'Schwelle zwischen 0 und 100 wählen.');
        break;
      case 8:
        if (v.Anmeldung === 'Alle sperren')
          flag('Anmeldung', 'Mindestens eine Anmeldung erhalten.');
        break;
    }
  }
  return fixes;
}
