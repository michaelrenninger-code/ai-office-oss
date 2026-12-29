import { officeAgentFormGroups } from '../../../server/providers/crm/office-editor-store-agent-definition.js';
import {
  Bot,
  KeyRound,
  Mail,
  Plug,
  FolderOpen,
  Palette,
  CalendarClock,
  Moon,
  ShieldCheck,
  Users,
  Database,
  Table2,
  Scale,
  ListChecks,
  History,
  Lock,
  type LucideIcon,
} from 'lucide-react';

export type Topic = {
  icon: LucideIcon;
  title: string;
  hint: string;
  heading: string;
  groups: [string, ...string[]][];
  steps?: string[];
};
export const summaries = [
  'Automatisierung, KI-Workflow und Chat',
  'Fachagenten, Wissen und Anbieter',
  'E-Mail, Kalender und WhatsApp',
  'Signatur, Sprache und Darstellung',
  'Kanäle, Erinnerungen und Ruhezeiten',
  'Personen, Rollen und Zugriff',
  'Tabellen, Felder und Beziehungen',
  'Zuständigkeiten und Genehmiger',
  'Anmeldung, Protokolle und Datenverwaltung',
];
// The first entry in a row is the field label. Further entries are selectable values.
export const topics: Topic[][] = [
  [],
  [
    {
      icon: Bot,
      title: 'Agenten & Wissen',
      hint: 'Hier bestimmst du, was ein Agent mit deinen Daten tun darf.',
      heading: 'Fachagenten',
      groups: officeAgentFormGroups(),
    },
    {
      icon: KeyRound,
      title: 'Zugänge & Modelle',
      hint: 'Du verbindest KI-Dienste und wählst verfügbare Modelle.',
      heading: 'KI-Zugang',
      steps: ['Anbieter', 'Schlüssel', 'Test', 'Freigabe'],
      groups: [
        [
          'Anbieter',
          'Name des Eintrags',
          'Anbieter|OpenAI|Anthropic|Google|Lokaler Dienst',
          'Verbindung|Neu verbinden|Zugang ersetzen',
        ],
        ['Schlüssel', 'Schlüssel|Gültiger Platzhalter|Ungültiger Platzhalter'],
        ['Test', 'Verbindung testen'],
        [
          'Freigabe',
          'Freigabe|Nur ich|Team|Gesperrt',
          'Modelle',
          'Aufgaben|Dokumente, Chat|Dokumente|Chat',
        ],
      ],
    },
  ],
  [
    {
      icon: FolderOpen,
      title: 'Konten & Originale',
      hint: 'Du bestimmst, wo Abläufe Dokumente finden und ablegen.',
      heading: 'Konten & Originale',
      groups: [
        [
          'Verbindung',
          'Konto',
          'Verbundene Dienste|Mail|Drive|Sheets|Docs|Kalender',
        ],
        ['Originale', 'Ablage', 'Name je Version'],
      ],
    },
    {
      icon: Plug,
      title: 'Dienste & Zugriff',
      hint: 'Du verwaltest einzelne Verbindungen und deren Zugriffe.',
      heading: 'Verbindung einrichten',
      steps: ['Anbieter', 'Konto', 'Dienste', 'Zugriff'],
      groups: [
        [
          'Anbieter',
          'Name des Eintrags',
          'Anbieter|Google|Microsoft|IMAP|WhatsApp',
        ],
        ['Konto', 'Kontoname', 'Adresse'],
        [
          'Dienste',
          'Dienste|E-Mail|Kalender|Dateien',
          'Ordner, Kalender und Listen',
        ],
        [
          'Zugriff',
          'Berechtigung|Lesen|Lesen und ablegen',
          'Richtung|Nur importieren|Beidseitig',
          'Verbindung|Verbunden|Recht entzogen|Trennen',
          'Kontozugriff prüfen',
        ],
      ],
    },
  ],
  [
    {
      icon: Mail,
      title: 'Absender & Signatur',
      hint: 'Diese Angaben erscheinen in Entwürfen für das Fachprofil.',
      heading: 'Absender & Signatur',
      groups: [
        [
          'Absender',
          'Anzeigename',
          'Sprache|Deutsch|Englisch|Französisch',
          'Signatur',
        ],
        [
          'Vorgaben',
          'Zeitzone|Europe/Berlin|Europe/Zurich|UTC',
          'Diktat anbieten|Nein|Ja',
        ],
      ],
    },
    {
      icon: Palette,
      title: 'Darstellung & Sprache',
      hint: 'Diese Auswahl ändert deine persönliche Ansicht.',
      heading: 'Persönliche Ansicht',
      steps: ['Profil', 'Darstellung', 'Sprache', 'Zeitzone'],
      groups: [
        ['Profil', 'Name des Eintrags', 'Anzeigename'],
        ['Darstellung', 'Farbschema|System|Hell|Dunkel'],
        [
          'Sprache',
          'Sprache|Deutsch|Englisch',
          'Datumsformat|TT.MM.JJJJ|JJJJ-MM-TT|MM/TT/JJJJ',
        ],
        [
          'Zeitzone',
          'Zeitzone|Europe/Berlin|Europe/London|Europe/Paris|UTC|America/New_York',
        ],
      ],
    },
  ],
  [
    {
      icon: CalendarClock,
      title: 'Wiedervorlage',
      hint: 'Wer wird wann an offene Vorgänge erinnert?',
      heading: 'Offene Vorgänge nachverfolgen',
      groups: [
        [
          'Erinnerung',
          'Art der Erinnerung|Aufgabe|Kalender|Hinweis',
          'Zuständig|Ich|Team|Prüfdienst',
        ],
        [
          'Zeitraum',
          'Wartezeit in Tagen|3',
          'Wann endet die Erinnerung?|Fachliche Antwort|Manuell erledigt|Nachweis liegt vor',
        ],
      ],
    },
    {
      icon: Moon,
      title: 'Kanäle & Ruhezeiten',
      hint: 'Welche Meldungen erhältst du und wann bleiben sie stumm?',
      heading: 'Benachrichtigung',
      steps: ['Ereignis', 'Kanäle', 'Ruhezeit', 'Vorschau'],
      groups: [
        [
          'Ereignis',
          'Name des Eintrags',
          'Ereignis|Aufgabe fällig|Freigabe|Neue Nachricht',
        ],
        ['Kanäle', 'Kanäle|In der App|E-Mail|Beides'],
        [
          'Ruhezeit',
          'Ruhezeit ab',
          'Ruhezeit bis',
          'Zeitzone|Europe/Berlin|Europe/London|UTC',
        ],
        ['Vorschau', 'Musterbenachrichtigung'],
      ],
    },
  ],
  [
    {
      icon: ShieldCheck,
      title: 'Profilrechte',
      hint: 'Du begrenzt, was Nutzer und Agenten in diesem Profil dürfen.',
      heading: 'Wer darf was?',
      groups: [
        [
          'Berechtigung',
          'Rolle der Testperson|Eigentümer|Team|Leser',
          'Aktionen je Profil|Mailtext|Anhänge|Tabelle lesen|Tabelle ändern|Wissen|Datei ablegen|Entwurf|Freigeben|Versandprobe|Aufgabe|Weitergabe|Preis',
        ],
      ],
    },
    {
      icon: Users,
      title: 'Personen & Rollen',
      hint: 'Du ordnest einer Person Bereiche und erlaubte Aktionen zu.',
      heading: 'Teammitglied',
      steps: ['Person', 'Rolle', 'Bereiche', 'Prüfung'],
      groups: [
        ['Person', 'Name des Eintrags', 'Person'],
        ['Rolle', 'Rolle|Lesen|Bearbeiten|Eigentümer'],
        [
          'Bereiche',
          'Sichtbare Bereiche|Vertrieb|Dokumente|Aufgaben',
          'Vorgänge|Lesen|Ändern|Freigeben',
          'Feldrechte|Keine|Unternehmen|Kontakte|Aufgaben',
        ],
        ['Prüfung', 'Wirksame Rechte'],
      ],
    },
  ],
  [
    {
      icon: Database,
      title: 'Tabellen & Beziehungen',
      hint: 'Verbinde Tabellen für Chat, Automatisierung und KI-Workflow.',
      heading: 'Tabellen & Beziehungen',
      groups: [],
    },
    {
      icon: Table2,
      title: 'Datenarten & Felder',
      hint: 'Ergänze Felder und Datenarten für deine Abläufe.',
      heading: 'Tabellen und Felder',
      groups: [],
    },
  ],
  [
    {
      icon: Scale,
      title: 'Freigabe vor Wirkung',
      hint: 'Wer muss Änderungen bestätigen, bevor sie wirksam werden?',
      heading: 'Freigabe vor Wirkung',
      groups: [
        [
          'Freigabe',
          'Prüft|Ich|Team|Prüfdienst',
          'Freigabe|Je Empfänger|Je Zeile|Gesamte Auswahl',
        ],
        ['Umfang', 'Zulässige Aktion|Vorschlag|Entwurf|Versandprobe'],
      ],
    },
    {
      icon: ListChecks,
      title: 'Einzelne Regeln',
      hint: 'Du prüfst Ausnahmen und Bedingungen einzelner Regeln.',
      heading: 'Freigaberegel',
      steps: ['Vorgang', 'Genehmiger', 'Vertretung', 'Probe'],
      groups: [
        [
          'Vorgang',
          'Name des Eintrags',
          'Vorgang|Rabattantrag|Dokument|Nachricht|Tabellenänderung',
          'Schwelle in Prozent',
        ],
        [
          'Genehmiger',
          'Zulässige Genehmiger|Teamleitung|Verantwortliche Person',
        ],
        ['Vertretung', 'Fehlende Zuständigkeit|Blockieren|Vertretung'],
        ['Probe', 'Rabatt in Prozent'],
      ],
    },
  ],
  [
    {
      icon: History,
      title: 'Verlauf & Belege',
      hint: 'Du prüfst, was im Profil ausgeführt oder angehalten wurde.',
      heading: 'Sicherheit & Verlauf',
      groups: [['Verlauf', 'Aufbewahrung in Tagen|90']],
    },
    {
      icon: Lock,
      title: 'Schutz & Sitzungen',
      hint: 'Diese Richtlinien betreffen Zugriff und Sicherheit.',
      heading: 'Schutz & Sitzungen',
      steps: ['Anmeldung', 'Sitzungen', 'Daten', 'Protokolle'],
      groups: [
        [
          'Anmeldung',
          'Name des Eintrags',
          'Anmeldung|Bestehende Anmeldung|Zweiter Faktor',
        ],
        ['Sitzungen', 'Sitzung|15 Minuten|30 Minuten|60 Minuten'],
        ['Daten', 'Aufbewahrung|7 Tage|30 Tage|90 Tage'],
        [
          'Protokolle',
          'Umfang|Nur Fehler|Änderungen|Beides',
          'Anmeldung prüfen',
        ],
      ],
    },
  ],
];

// Keys from Kontext-I01.json, grouped in the order of the R14 field matrix.
export const nativeFields: Record<string, string> = {
  Name: 'name',
  Aufgabe: 'task',
  Modell: 'model',
  Anweisung: 'prompt',
  Skills: 'skills',
  Werkzeuge: 'tools',
  Aktionen: 'rights',
  Wissen: 'pdf',
  Konto: 'account',
  'Verbundene Dienste': 'services',
  Ablage: 'folder',
  'Name je Version': 'naming',
  Anzeigename: 'sender',
  Sprache: 'language',
  Signatur: 'signature',
  Zeitzone: 'zone',
  'Diktat anbieten': 'dictation',
  'Art der Erinnerung': 'channel',
  Zuständig: 'owner',
  'Wartezeit in Tagen': 'days',
  'Wann endet die Erinnerung?': 'end',
  'Rolle der Testperson': 'role',
  'Aktionen je Profil': 'access',
  Prüft: 'approver',
  Freigabe: 'limit',
  'Zulässige Aktion': 'enabled',
  'Aufbewahrung in Tagen': 'retention',
};
export const restrictedForReader = [
  'Tabelle ändern',
  'Datei ablegen',
  'Entwurf',
  'Freigeben',
  'Versandprobe',
  'Aufgabe',
  'Weitergabe',
];
