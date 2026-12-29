import {
  approvalDecision,
  threshold,
} from '../../../server/providers/crm/office-fall-time.js';
export type FieldSpec = {
  id: string;
  group: string;
  question: string;
  visibility: string;
  choices: string[];
  layout: string;
  multiple: boolean;
  initial: string;
  label: string;
  note: string;
  placeholder: string;
};
export const fieldSpecs: Record<string, FieldSpec> = {
  '1.Verbindung': {
    id: 'connection',
    group: 'providerStep',
    question: 'Wie möchtest du den Zugang einrichten?',
    visibility: 'srOnly',
    choices: ['Neu verbinden', 'Zugang ersetzen'],
    layout: 'two choices',
    multiple: false,
    initial: 'Neu verbinden',
    label: '',
    note: '',
    placeholder: '',
  },
  '1.Name des Eintrags': {
    id: 'entryName',
    group: 'providerStep',
    question: 'Name des Zugangs',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'KI & Modelle · Muster',
    label: 'Name in der Übersicht',
    note: 'So erscheint der Eintrag in der Übersicht.',
    placeholder: 'Aussagekräftigen Namen eingeben',
  },
  '1.Schlüssel': {
    id: 'key',
    group: 'keyStep',
    question: 'Welchen Musterschlüssel möchtest du prüfen?',
    visibility: '',
    choices: ['Gültiger Platzhalter', 'Ungültiger Platzhalter'],
    layout: 'two choices slim cols2',
    multiple: false,
    initial: 'Gültiger Platzhalter',
    label: '',
    note: 'Nur Platzhalter verwenden. 15 Abläufe nutzen diesen Anbieter.',
    placeholder: '',
  },
  '1.Verbindung testen': {
    id: 'keyState',
    group: 'keyCheck',
    question: 'Funktioniert der Zugang?',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '',
    label: '',
    note: 'Prüfe den Musterschlüssel für OpenAI. Es werden keine Daten übertragen.',
    placeholder: '',
  },
  '1.Modelle': {
    id: 'models',
    group: 'permission',
    question: 'Welche Modelle gibst du frei?',
    visibility: 'srOnly',
    choices: ['Kompakt', 'Standard'],
    layout: 'two choices slim cols2',
    multiple: true,
    initial: 'Kompakt',
    label: '',
    note: '',
    placeholder: '',
  },
  '1.Anbieter': {
    id: 'provider',
    group: 'providerStep',
    question: 'Welchen KI-Anbieter möchtest du verwenden?',
    visibility: 'srOnly',
    choices: ['OpenAI', 'Anthropic'],
    layout: 'two choices slim cols2',
    multiple: false,
    initial: 'OpenAI',
    label: 'Eigener Anbieter',
    note: 'Eigene Namen ersetzen die Auswahl beim Übernehmen.',
    placeholder: 'Name des Anbieters',
  },
  '1.Freigabe': {
    id: 'release',
    group: 'permission',
    question: 'Wer darf die Verbindung verwenden?',
    visibility: '',
    choices: ['Nur ich', 'Team Vertrieb', 'Gesperrt'],
    layout: 'two choices',
    multiple: false,
    initial: 'Nur ich',
    label: '',
    note: '',
    placeholder: '',
  },
  '1.Aufgaben': {
    id: 'tasks',
    group: 'permission',
    question: 'Wofür dürfen die Modelle eingesetzt werden?',
    visibility: 'srOnly',
    choices: ['Dokumente', 'Vertrieb', 'Chat', 'Planung', 'Freigaben'],
    layout: 'three choices slim',
    multiple: true,
    initial: 'Dokumente, Chat',
    label: '',
    note: '',
    placeholder: '',
  },
  '2.Kontozugriff prüfen': {
    id: 'accountTest',
    group: 'rights',
    question: 'Funktioniert die Verbindung?',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '',
    label: '',
    note: 'Vertrieb · vertrieb@example.com · Posteingang · Nur importieren',
    placeholder: '',
  },
  '2.Kontoname': {
    id: 'alias',
    group: 'accountName',
    question: 'Wie soll das Konto heißen?',
    visibility: 'hidden',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'Vertrieb',
    label: 'Wie soll das Konto heißen?',
    note: '',
    placeholder: '',
  },
  '2.Adresse': {
    id: 'email',
    group: 'accountName',
    question: 'Welche E-Mail-Adresse gehört zum Konto?',
    visibility: 'hidden',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'vertrieb@example.com',
    label: 'Welche E-Mail-Adresse gehört zum Konto?',
    note: '',
    placeholder: '',
  },
  '2.Name des Eintrags': {
    id: 'entryName',
    group: 'accountProvider',
    question: 'Name der Verbindung',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'Verbindungen · Muster',
    label: 'Name in der Übersicht',
    note: 'So erscheint der Eintrag in der Übersicht.',
    placeholder: 'Aussagekräftigen Namen eingeben',
  },
  '2.Verbindung': {
    id: 'linkState',
    group: 'rights',
    question: 'Wie ist der Zugang eingerichtet?',
    visibility: 'srOnly',
    choices: ['Verbunden', 'Recht entzogen', 'Trennen'],
    layout: 'two choices',
    multiple: false,
    initial: 'Verbunden',
    label: '',
    note: '',
    placeholder: '',
  },
  '2.Anbieter': {
    id: 'mailProvider',
    group: 'accountProvider',
    question: 'Welchen Dienst möchtest du verbinden?',
    visibility: 'srOnly',
    choices: ['Google', 'Microsoft', 'IMAP', 'WhatsApp', 'To-do'],
    layout: 'three choices',
    multiple: false,
    initial: 'Google',
    label: '',
    note: '',
    placeholder: '',
  },
  '2.Ordner, Kalender und Listen': {
    id: 'resources',
    group: 'servicesStep',
    question: 'Welche Ordner und Listen gibst du frei?',
    visibility: 'srOnly',
    choices: ['Posteingang', 'Archiv'],
    layout: 'two choices slim cols2',
    multiple: true,
    initial: 'Posteingang',
    label: '',
    note: '',
    placeholder: '',
  },
  '2.Berechtigung': {
    id: 'rights',
    group: 'rights',
    question: 'Welche Zugriffe benötigt das Konto?',
    visibility: '',
    choices: ['Lesen', 'Lesen und Schreiben'],
    layout: 'two choices',
    multiple: false,
    initial: 'Lesen',
    label: '',
    note: '',
    placeholder: '',
  },
  '2.Dienste': {
    id: 'services',
    group: 'servicesStep',
    question: 'Welche Dienste möchtest du verbinden?',
    visibility: 'srOnly',
    choices: ['E-Mail', 'Kalender', 'Kontakte', 'Aufgaben'],
    layout: 'two choices',
    multiple: true,
    initial: 'E-Mail',
    label: '',
    note: 'Jeden Dienst separat freigeben. Alle Verbindungen sind simuliert.',
    placeholder: '',
  },
  '2.Richtung': {
    id: 'sync',
    group: 'rights',
    question: 'In welche Richtung synchronisieren?',
    visibility: '',
    choices: ['Nur importieren', 'Beidseitig', 'Nur exportieren'],
    layout: 'two choices slim cols3',
    multiple: false,
    initial: 'Nur importieren',
    label: '',
    note: '',
    placeholder: '',
  },
  '3.Datumsformat': {
    id: 'dateFormat',
    group: 'locale',
    question: 'Wie sollen Datumswerte erscheinen?',
    visibility: 'srOnly',
    choices: ['17.12.2026', '2026-12-17', '17/12/2026'],
    layout: 'two choices slim cols3',
    multiple: false,
    initial: '17.12.2026',
    label: '',
    note: '',
    placeholder: '',
  },
  '3.Name des Eintrags': {
    id: 'entryName',
    group: 'person',
    question: 'Profilname',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'Mein Profil · Muster',
    label: 'Name in der Übersicht',
    note: 'So erscheint der Eintrag in der Übersicht.',
    placeholder: 'Aussagekräftigen Namen eingeben',
  },
  '3.Sprache': {
    id: 'language',
    group: 'locale',
    question: 'In welcher Sprache?',
    visibility: 'srOnly',
    choices: ['Deutsch', 'Englisch', 'Französisch'],
    layout: 'two choices slim cols3',
    multiple: false,
    initial: 'Deutsch',
    label: '',
    note: 'Nur ein Beispiel. Die Oberfläche bleibt deutsch.',
    placeholder: '',
  },
  '3.Anzeigename': {
    id: 'nickname',
    group: 'person',
    question: 'Wie soll dein Name erscheinen?',
    visibility: 'hidden',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'MR',
    label: 'Wie soll dein Name erscheinen?',
    note: '',
    placeholder: '',
  },
  '3.Darstellung': {
    id: 'theme',
    group: 'appearance',
    question: 'Wie soll AI OFFICE aussehen?',
    visibility: 'srOnly',
    choices: ['Hell', 'Dunkel', 'Wie das Gerät'],
    layout: 'three',
    multiple: false,
    initial: 'Hell',
    label: '',
    note: 'Die Vorschau gilt sofort. „Übernehmen“ speichert sie.',
    placeholder: '',
  },
  '3.Zeitzone': {
    id: 'zone',
    group: 'timezone',
    question: 'In welcher Zeitzone?',
    visibility: 'srOnly',
    choices: [
      'Europe/Berlin',
      'Europe/Zurich',
      'Europe/London',
      'America/New_York',
      'Asia/Dubai',
      'UTC',
    ],
    layout: 'three choices slim',
    multiple: false,
    initial: 'Europe/Berlin',
    label: '',
    note: '',
    placeholder: '',
  },
  '4.Kanäle': {
    id: 'channels',
    group: 'channel',
    question: 'Wo möchtest du die Mitteilung erhalten?',
    visibility: 'srOnly',
    choices: ['In der App', 'E-Mail'],
    layout: 'two choices',
    multiple: true,
    initial: 'In der App',
    label: '',
    note: '',
    placeholder: '',
  },
  '4.Name des Eintrags': {
    id: 'entryName',
    group: 'notice',
    question: 'Name der Mitteilung',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'Mitteilungen · Muster',
    label: 'Name in der Übersicht',
    note: 'So erscheint der Eintrag in der Übersicht.',
    placeholder: 'Aussagekräftigen Namen eingeben',
  },
  '4.Ereignis': {
    id: 'notice',
    group: 'notice',
    question: 'Wann möchtest du benachrichtigt werden?',
    visibility: '',
    choices: ['Aufgabe fällig', 'Freigabe angefordert', 'Ablauf blockiert'],
    layout: 'two choices',
    multiple: false,
    initial: 'Aufgabe fällig',
    label: '',
    note: '',
    placeholder: '',
  },
  '4.Musterbenachrichtigung': {
    id: 'noticeTest',
    group: 'noticePreview',
    question: 'So kommt deine Mitteilung an',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '',
    label: '',
    note: 'Aufgabe fällig · In der App · Ruhezeit 20:00–07:00 · Europe/Berlin · kein Versand',
    placeholder: '',
  },
  '4.Ruhezeit ab': {
    id: 'quietFrom',
    group: 'quiet',
    question: 'Ab wann möchtest du Ruhe haben?',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '20:00',
    label: 'Uhrzeit · HH:MM',
    note: '',
    placeholder: '08:30',
  },
  '4.Ruhezeit bis': {
    id: 'quietTo',
    group: 'quiet',
    question: 'Ab wann dürfen wieder Mitteilungen eintreffen?',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '07:00',
    label: 'Uhrzeit · HH:MM',
    note: '',
    placeholder: '08:30',
  },
  '4.Zeitzone': {
    id: 'zone',
    group: 'quiet',
    question: 'In welcher Zeitzone?',
    visibility: 'srOnly',
    choices: [
      'Europe/Berlin',
      'Europe/Zurich',
      'Europe/London',
      'America/New_York',
      'Asia/Dubai',
      'UTC',
    ],
    layout: 'three choices slim',
    multiple: false,
    initial: 'Europe/Berlin',
    label: '',
    note: '',
    placeholder: '',
  },
  '5.Sichtbare Bereiche': {
    id: 'areas',
    group: 'visibility',
    question: 'Welche Bereiche darf die Person sehen?',
    visibility: '',
    choices: [
      'E-Mail',
      'Vertrieb',
      'Bestellungen',
      'Berichte',
      'Aufgaben',
      'Freigaben',
    ],
    layout: 'three choices',
    multiple: true,
    initial: 'Vertrieb',
    label: '',
    note: '',
    placeholder: '',
  },
  '5.Name des Eintrags': {
    id: 'entryName',
    group: 'member',
    question: 'Name der Rollenvergabe',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'Team & Rechte · Muster',
    label: 'Name in der Übersicht',
    note: 'So erscheint der Eintrag in der Übersicht.',
    placeholder: 'Aussagekräftigen Namen eingeben',
  },
  '5.Person': {
    id: 'member',
    group: 'member',
    question: 'Wessen Rechte möchtest du bearbeiten?',
    visibility: '',
    choices: ['Mia · Vertrieb', 'Jan · Einkauf'],
    layout: 'two choices slim cols2',
    multiple: false,
    initial: 'Mia · Vertrieb',
    label: 'Eigene Musterperson',
    note: '',
    placeholder: 'Name der Person',
  },
  '5.Vorgänge': {
    id: 'operations',
    group: 'visibility',
    question: 'Was darf die Person dort tun?',
    visibility: 'srOnly',
    choices: ['Lesen', 'Bearbeiten'],
    layout: 'two choices',
    multiple: true,
    initial: 'Lesen',
    label: '',
    note: '',
    placeholder: '',
  },
  '5.Rolle': {
    id: 'roleName',
    group: 'roleStep',
    question: 'Welche Rolle erhält die Person?',
    visibility: 'srOnly',
    choices: ['Lesen', 'Bearbeitung', 'Gesperrt'],
    layout: 'two choices',
    multiple: false,
    initial: 'Lesen',
    label: '',
    note: 'Eine Rolle begrenzt die Auswahl. Bei Sperre ist auch die Chatvorschau blockiert.',
    placeholder: '',
  },
  '5.Wirksame Rechte': {
    id: 'roleTest',
    group: 'rolePreview',
    question: 'Welche Rechte hat die Person jetzt?',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '',
    label: '',
    note: 'Mia · Vertrieb · Vertrieb · Lesen · Schnittmenge aus Rolle und Auswahl',
    placeholder: '',
  },
  '5.Feldrechte': {
    id: 'visibleChat',
    group: 'visibility',
    question: 'Welche Angaben darf der Chat lesen?',
    visibility: '',
    choices: [
      'Verkaufschancen',
      'Unternehmen',
      'Kontakte',
      'Aufgaben',
      'Beträge',
    ],
    layout: 'three choices slim',
    multiple: true,
    initial: 'Verkaufschancen, Unternehmen, Kontakte, Aufgaben, Beträge',
    label: '',
    note: '',
    placeholder: '',
  },
  '7.Zulässige Genehmiger': {
    id: 'approvers',
    group: 'approvers',
    question: 'Wer darf den Antrag genehmigen?',
    visibility: '',
    choices: ['Teamleitung', 'Einkaufsleitung'],
    layout: 'two choices slim cols2',
    multiple: true,
    initial: 'Teamleitung',
    label: '',
    note: '',
    placeholder: '',
  },
  '7.Name des Eintrags': {
    id: 'entryName',
    group: 'process',
    question: 'Name der Regel',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'Regeln & Freigaben · Muster',
    label: 'Name in der Übersicht',
    note: 'So erscheint der Eintrag in der Übersicht.',
    placeholder: 'Aussagekräftigen Namen eingeben',
  },
  '7.Fehlende Zuständigkeit': {
    id: 'fallback',
    group: 'absence',
    question: 'Wenn niemand zuständig ist …',
    visibility: '',
    choices: ['Blockieren', 'Verwaltung informieren'],
    layout: 'two choices slim cols2',
    multiple: false,
    initial: 'Blockieren',
    label: '',
    note: '',
    placeholder: '',
  },
  '7.Vorgang': {
    id: 'process',
    group: 'process',
    question: 'Was soll geprüft werden?',
    visibility: '',
    choices: ['Rabattantrag', 'Datenübernahme'],
    layout: 'two choices slim cols2',
    multiple: false,
    initial: 'Rabattantrag',
    label: '',
    note: '',
    placeholder: '',
  },
  '7.Zuständigkeit prüfen': {
    id: 'ruleTest',
    group: 'approvalTest',
    question: 'Wer entscheidet beim Beispielantrag?',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '',
    label: '',
    note: 'Rabattantrag · Muster 15 % · Teamleitung · laufende Anträge bleiben unverändert.',
    placeholder: '',
  },
  '7.Schwelle in Prozent': {
    id: 'threshold',
    group: 'process',
    question: 'Ab welchem Rabatt ist eine Freigabe nötig?',
    visibility: 'hidden',
    choices: [],
    layout: '',
    multiple: false,
    initial: '10',
    label: 'Ab welchem Rabatt ist eine Freigabe nötig?',
    note: '',
    placeholder: '',
  },
  '8.Name des Eintrags': {
    id: 'entryName',
    group: 'login',
    question: 'Name der Richtlinie',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: 'System & Sicherheit · Muster',
    label: 'Name in der Übersicht',
    note: 'So erscheint der Eintrag in der Übersicht.',
    placeholder: 'Aussagekräftigen Namen eingeben',
  },
  '8.Anmeldung': {
    id: 'login',
    group: 'login',
    question: 'Welche Anmeldung ist erlaubt?',
    visibility: '',
    choices: [
      'Bestehende Anmeldung',
      'Zusätzliche Bestätigung',
      'Alle sperren',
    ],
    layout: 'two choices',
    multiple: false,
    initial: 'Bestehende Anmeldung',
    label: '',
    note: '',
    placeholder: '',
  },
  '8.Umfang': {
    id: 'logs',
    group: 'logs',
    question: 'Was soll protokolliert werden?',
    visibility: '',
    choices: ['Nur Fehler', 'Änderungen ohne Inhalte'],
    layout: 'two choices slim cols2',
    multiple: false,
    initial: 'Nur Fehler',
    label: '',
    note: '',
    placeholder: '',
  },
  '8.Aufbewahrung': {
    id: 'retention',
    group: 'retention',
    question: 'Wie lange bleiben Musterprotokolle erhalten?',
    visibility: '',
    choices: ['7 Tage', '30 Tage', '90 Tage'],
    layout: 'two choices slim cols3',
    multiple: false,
    initial: '7 Tage',
    label: '',
    note: '',
    placeholder: '',
  },
  '8.Anmeldung prüfen': {
    id: 'securityTest',
    group: 'logs',
    question: 'Wie wirkt sich die Richtlinie aus?',
    visibility: 'srOnly',
    choices: [],
    layout: '',
    multiple: false,
    initial: '',
    label: '',
    note: 'Bestehende Anmeldung · 15 Minuten · Nur Fehler · 7 Tage',
    placeholder: '',
  },
  '8.Sitzung': {
    id: 'sessions',
    group: 'sessions',
    question: 'Wann endet eine inaktive Sitzung?',
    visibility: '',
    choices: ['15 Minuten', '1 Stunde', '8 Stunden'],
    layout: 'two choices slim cols3',
    multiple: false,
    initial: '15 Minuten',
    label: '',
    note: '',
    placeholder: '',
  },
};

export function specFor(area: number, field: string) {
  return fieldSpecs[
    area +
      '.' +
      (field === 'Farbschema'
        ? 'Darstellung'
        : field === 'Rabatt in Prozent'
          ? 'Zuständigkeit prüfen'
          : field)
  ];
}
export function fieldError(field: string, value: string) {
  if (
    ['Ruhezeit ab', 'Ruhezeit bis'].includes(field) &&
    !/^([01]\d|2[0-3]):[0-5]\d$/u.test(value)
  )
    return 'Bitte eine Uhrzeit von 00:00 bis 23:59 eingeben.';
  if (field === 'Adresse' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(value))
    return 'Bitte eine gültige E-Mail-Adresse eingeben.';
  if (
    ['Schwelle in Prozent', 'Rabatt in Prozent'].includes(field) &&
    threshold(value) === null
  )
    return 'Bitte einen Prozentwert zwischen 0 und 100 mit höchstens zwei Nachkommastellen eingeben.';
  if (field === 'Name des Eintrags' && !value.trim())
    return 'Bitte einen Namen eingeben.';
  return '';
}

type Fields = Record<string, string>;
const resources: Record<string, string[]> = {
  'E-Mail': ['Posteingang', 'Archiv'],
  Kalender: ['Teamkalender'],
  Kontakte: ['Kontaktliste'],
  Aufgaben: ['Meine Aufgaben'],
  Nachrichten: ['Chats'],
};
const services: Record<string, string[]> = {
  IMAP: ['E-Mail'],
  WhatsApp: ['Nachrichten'],
  'To-do': ['Aufgaben'],
};
const list = (s?: string) => s?.split(', ').filter(Boolean) ?? [];
export function optionsFor(spec: FieldSpec, v: Fields) {
  if (spec.id === 'services') return services[v.Anbieter ?? ''] ?? spec.choices;
  if (spec.id === 'resources')
    return list(v.Dienste).flatMap((d) => resources[d] ?? []);
  if (spec.id === 'models')
    return v.Anbieter === 'Anthropic' ? ['Analyse'] : spec.choices;
  return spec.choices;
}
export function ruleIssue(v: Fields) {
  const hours = v['Eskalation nach Stunden'];
  if (
    hours &&
    (!/^[1-9]\d*$/u.test(hours) || !Number.isSafeInteger(Number(hours)))
  )
    return 'Eskalationsfrist in ganzen positiven Stunden wählen.';
  const roles = list(v['Zulässige Genehmiger']);
  if (
    roles.some(
      (role) => !specFor(7, 'Zulässige Genehmiger').choices.includes(role),
    )
  )
    return 'Genehmiger prüfen.';
  if (hours && (roles.length !== 2 || roles[0] === roles[1]))
    return 'Für die Vertretung zwei verschiedene zulässige Genehmiger wählen.';
  if (
    v['Rabatt in Prozent'] !== undefined &&
    fieldError('Rabatt in Prozent', v['Rabatt in Prozent'])
  )
    return 'Rabatt der Probe prüfen.';
  return fieldError('Schwelle in Prozent', v['Schwelle in Prozent'] ?? '');
}
export function ruleProbe(v: Fields, elapsed: number, absent: boolean) {
  const error = ruleIssue(v);
  if (error) return error;
  const roles = list(v['Zulässige Genehmiger']);
  const hours = v['Eskalation nach Stunden'];
  const decision = approvalDecision(
    {
      limit: v['Schwelle in Prozent'],
      person: roles[0],
      delegate: roles[1] ?? '',
      role: 'Prüfung',
      escalateAt: hours ? Number(hours) : Number.MAX_SAFE_INTEGER,
    },
    {
      value: v['Rabatt in Prozent'] ?? '15',
      actor: 'Antragsteller',
      now: elapsed,
      agents: [],
      people: roles,
      roles: ['Prüfung'],
      absent: absent ? [roles[0]] : [],
      blocked: !Number.isSafeInteger(elapsed) || elapsed < 0 || !roles.length,
    },
  );
  if (!decision)
    return (
      'Blockiert · ' + (v['Fehlende Zuständigkeit'] ?? 'Keine Zuständigkeit')
    );
  if (!decision.required) return 'Unterhalb der Schwelle';
  return (decision.escalated ? 'Vertretung · ' : '') + decision.person;
}
export function checkEntry(area: number, v: Fields, verified: boolean) {
  switch (area) {
    case 1:
      if (v['Eigener Anbieter']?.trim() && !v['Eigener Modellname']?.trim())
        return 'Eigenen Modellnamen eingeben.';
      if (v.Schlüssel !== 'Gültiger Platzhalter')
        return 'Test fehlgeschlagen. Bisheriger Zugang bleibt bestehen.';
      if (!verified) return 'Zuerst Verbindung testen.';
      if (
        !v['Eigener Anbieter']?.trim() &&
        v.Anbieter &&
        list(v.Modelle).some(
          (m) => !optionsFor(specFor(1, 'Modelle'), v).includes(m),
        )
      )
        return 'Modell für diesen Anbieter nicht freigegeben.';
      if (!v.Modelle || !v.Aufgaben) return 'Modell und Aufgabe wählen.';
      break;
    case 2:
      if (!v.Kontoname?.trim() || fieldError('Adresse', v.Adresse ?? ''))
        return 'Kontodaten prüfen.';
      if (v.Verbindung === 'Recht entzogen' || v.Verbindung === 'Trennen')
        return '';
      if (
        !v.Dienste ||
        list(v.Dienste).some(
          (d) =>
            !resources[d]?.some((r) =>
              list(v['Ordner, Kalender und Listen']).includes(r),
            ),
        )
      )
        return 'Für jeden Dienst einen Ordner oder eine Liste wählen.';
      if (v.Richtung !== 'Nur importieren' && v.Berechtigung === 'Lesen')
        return 'Export erfordert Schreibrecht.';
      break;
    case 3:
      if (!v.Anzeigename?.trim()) return 'Anzeigename fehlt.';
      break;
    case 4:
      if (
        !v.Kanäle ||
        fieldError('Ruhezeit ab', v['Ruhezeit ab'] ?? '') ||
        fieldError('Ruhezeit bis', v['Ruhezeit bis'] ?? '')
      )
        return 'Kanal und Ruhezeit prüfen.';
      break;
    case 5:
      if (v.Rolle === 'Gesperrt') return '';
      if (v.Rolle === 'Lesen' && list(v.Vorgänge).some((x) => x !== 'Lesen'))
        return 'Die Rolle erlaubt nur Lesen.';
      break;
    case 7:
      if (!v['Zulässige Genehmiger'])
        return (
          'Keine berechtigte Person. ' +
          (v['Fehlende Zuständigkeit'] ?? 'Blockieren')
        );
      return ruleIssue(v);
    case 8:
      if (v.Anmeldung === 'Alle sperren')
        return 'Mindestens eine Anmeldung muss erhalten bleiben.';
      for (const field of ['Anmeldung', 'Sitzung', 'Aufbewahrung', 'Umfang'])
        if (
          v[field] !== undefined &&
          !specFor(8, field).choices.includes(v[field])
        )
          return field + ' prüfen.';
      break;
  }
  return '';
}

export function personalTimestamp(at: string, settings: Fields = {}) {
  const zone = settings.Zeitzone ?? 'Europe/Berlin';
  if (
    !specFor(3, 'Zeitzone').choices.includes(zone) ||
    !Number.isFinite(Date.parse(at))
  )
    return 'Datum oder Zeitzone prüfen';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  const { year, month, day, hour, minute, second } = parts;
  const format = settings.Datumsformat;
  const date =
    format === '2026-12-17' || format === 'JJJJ-MM-TT'
      ? [year, month, day].join('-')
      : format === '17/12/2026'
        ? [day, month, year].join('/')
        : format === 'MM/TT/JJJJ'
          ? [month, day, year].join('/')
          : [day, month, year].join('.');
  return date + ' · ' + [hour, minute, second].join(':') + ' · ' + zone;
}
