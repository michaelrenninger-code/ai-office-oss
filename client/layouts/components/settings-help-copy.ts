// Contextual help for existing settings pages only. This static display copy
// deliberately does not register routes or inspect/modify any account data.
import { additionalSettingsHelp, type SettingsHelpLabels, type SettingsHelpTopic } from '../../locales/settings-help.js';
type Topic = SettingsHelpTopic;
type Entry = readonly [path: string, de: Topic, en: Topic];

const TOPICS: readonly Entry[] = [
  [
    "/settings/automation/schedules",
    [
      "Geplante Aufgaben",
      "Aufgaben: einen Zeitplan öffnen, Regel, Zeitzone und nächste Ausführung ansehen; berechtigte Nutzer können ihn pausieren oder fortsetzen. Ausführungen: vergangene Läufe nach Zeitplan, Ergebnis und Zeitraum filtern; einen Lauf für seine Details öffnen. Konfiguration: Job-Einstellungen lesen.",
      "Beispiel: Beim täglichen Lead-Check zuerst die nächste Ausführung prüfen. Danach unter Ausführungen kontrollieren, ob der Lauf erfolgreich war; der erzeugte KI-Vorschlag wird über die vorhandene Aktionsansicht bearbeitet.",
      "Cron-Regel und Laufzeitkonfiguration werden im Programm festgelegt und sind hier nur lesbar. Ein Agentenschalter kann den zugehörigen Zeitplan erneut abstimmen. Diese Seite ist kein Editor für beliebige neue Auslöser, Bedingungen oder E-Mail-Regeln."
    ],
    [
      "Schedules",
      "Tasks: open a schedule to inspect its rule, time zone and next execution; authorized users can pause or resume it. Runs: filter past executions by schedule, result and time range; open a run for details. Configuration: inspect job settings.",
      "For example, check the daily lead review's next run, then its result in Runs; handle any generated AI suggestion in the existing action inbox.",
      "Cron rules and runtime configuration are defined in code and read-only here. Agent switches can realign schedules. This is not an editor for arbitrary new triggers, conditions or email rules."
    ]
  ],
  [
    "/settings/models",
    [
      "KI-Modellservices",
      "Vorhandene Modellservices und deren Konfiguration verwalten.",
      "Ein Agent benötigt einen verfügbaren Modellservice für seine Auswertung.",
      "Änderungen an Schlüsseln oder Anbietern können die Verfügbarkeit beeinflussen. Modellnutzung kann Kosten verursachen."
    ],
    [
      "Model services",
      "Manage available AI model services and their configuration.",
      "An agent needs an available model service to prepare an assessment.",
      "Changing keys or providers can affect availability. Model usage can incur costs."
    ]
  ],
  [
    "/settings/skills",
    [
      "Skills",
      "Neuer Skill: in der Bibliothek Neu wählen oder ein ZIP mit SKILL.md importieren. Bestehenden Skill ergänzen: öffnen → Bearbeiten → Dateien im Arbeitsbereich hochladen oder in einen Ordner ziehen → neue Version speichern. SKILL.md bestimmt Name und Beschreibung.",
      "Beispiel: Eine vorhandene Lead-Bewertungsanweisung um eine Referenzdatei ergänzen. Für ein vollständiges Austauschpaket am bestehenden Skill „Neue Version importieren“ wählen, nicht einen neuen Skill anlegen. Anhänge/Anbindungen zeigen Zuordnungen; dort werden keine Arbeitsdateien hochgeladen.",
      "Globale Anbindung speichert sofort und gilt für künftige Läufe. Jede Speicherung oder ein Versionsimport erzeugt einen neuen Stand; frühere Versionen bleiben erhalten, vergleichbar, exportierbar und als neue Version wiederherstellbar. Bei einem Versionskonflikt eigene Entwurfsänderungen sichern, bevor der neueste Stand geladen wird."
    ],
    [
      "Skills",
      "New skill: choose New in the library or import a ZIP containing SKILL.md. Extend an existing skill: open it → Edit → upload files in the workbench or drop them into a folder → save a new version. SKILL.md defines its name and description.",
      "For example, add a reference file to an existing lead-assessment skill. For a complete replacement package, use Import new version on that skill rather than creating another. Attachments show scope assignments, not file uploads.",
      "Global attachment saves immediately and applies to future runs. Every save or version import creates a new version; earlier versions remain comparable, exportable and restorable as a new version. In a version conflict, preserve your draft changes before loading the latest version."
    ]
  ],
  [
    "/settings/usage",
    [
      "KI-Nutzung",
      "Die vorhandene Nutzungsübersicht für KI-Dienste prüfen.",
      "Die Modellnutzung im Blick behalten, bevor weitere Agenten aktiviert werden.",
      "Die Übersicht ist eine Nutzungsanzeige, keine Modellkonfiguration und keine Garantie für dauerhaft kostenlosen Betrieb."
    ],
    [
      "AI usage",
      "Inspect the available model usage overview.",
      "Review model usage before enabling more agents.",
      "This is a usage overview, not a model configuration or a guarantee of permanently free operation."
    ]
  ],
  [
    "/settings/database-explorer",
    [
      "Datenbank-Explorer",
      "Verbindung wählen, in der Tabellenliste nach einem Namen suchen und die gewünschte Tabelle öffnen. Feldnamen, Datentypen und Beziehungen zeigen die Struktur des vorhandenen Systems.",
      "Beispiel: Die Struktur einer Firmen- oder Kontakttabelle nachschlagen. Geschäftsdaten selbst über Unternehmen bzw. Kontakte öffnen und dort bearbeiten, sofern berechtigt.",
      "Diese Ansicht liest die Struktur; sie bearbeitet weder Datensätze noch das Schema."
    ],
    [
      "Database explorer",
      "Choose a connection, search the table list by name and open a table. Field names, types and relationships describe the existing system.",
      "For example, look up a company or contact table; open Companies or Contacts to work with business records, subject to permissions.",
      "This view reads structure; it does not edit records or schema."
    ]
  ],
  [
    "/settings/file-storage",
    [
      "Dateispeicher",
      "Die registrierten Speicherorte, deren Konfiguration, Verwendung und Betriebsstatus einsehen. Die Speicherübersicht ist keine Dateiverwaltung und kein Schema-Editor.",
      "Beispiel: Prüfen, welchem Speicher die Dateifelder zugeordnet sind und ob ein Speicher vollständig konfiguriert ist.",
      "Die Speicherkonfiguration wird im Programm festgelegt. Eine angebotene Speicherprüfung ist eine echte technische Diagnose und keine bloße Anzeige."
    ],
    [
      "File storage",
      "Inspect registered storage locations, their configuration, usage and operational status. This overview is not a file manager or schema editor.",
      "For example, check which storage is used by file fields and whether its configuration is complete.",
      "Storage is configured in code. An offered storage check is an actual technical diagnostic, not just a view."
    ]
  ],
  [
    "/settings/general",
    [
      "Geschäftskonfiguration",
      "Standardwerte (Währung, Zeitzone, KI-Arbeitssprache und Lead-Pool-Regel) und Erinnerungen/Benachrichtigungen verwalten. Änderungen werden erst mit der zugehörigen Speichern-Schaltfläche übernommen.",
      "Beispiel: Die Lead-Pool-Regel und die Stillstandsschwelle gemeinsam lesen, um zu verstehen, wann ein Lead in den Pool zurückgeht. Die Erinnerungswerte werden im zweiten Bereich gespeichert.",
      "Die beiden Bereiche werden unabhängig gespeichert. Gespeicherte Werte gelten für die vorgesehenen CRM-Abläufe; die Lead-Pool-Regel kann auch den zugehörigen Zeitplan beeinflussen."
    ],
    [
      "Business configuration",
      "Manage defaults (currency, time zone, AI working language and lead-pool rule), reminders and notifications. Changes take effect through the corresponding Save button.",
      "For example, read the lead-pool rule together with the stale-lead threshold to understand when a lead returns to the pool. Reminder values are saved in the second section.",
      "The two sections save independently. Saved values apply to the corresponding CRM processes; the lead-pool rule can also affect its schedule."
    ]
  ],
  [
    "/settings/approval-flow",
    [
      "Genehmigungsregeln",
      "Das Diagramm zeigt die vorhandenen Genehmigungszustände und erlaubten Übergänge. Die Schrittkarten erklären, wer welchen Übergang ausführt. Die vorhandene Konfiguration der Genehmiger ist separat zugänglich.",
      "Beispiel: einen Übergang vom Antrag zur Entscheidung im Diagramm verfolgen und die zugehörige Schrittkartenerklärung lesen.",
      "Das Diagramm beschreibt den vorhandenen Ablauf; es ist kein frei konfigurierbarer Workflow-Editor. Änderungen an den zuständigen Genehmigern wirken auf echte Genehmigungsvorgänge."
    ],
    [
      "Approval rules",
      "The diagram shows existing approval states and allowed transitions. Step cards explain who performs each transition. The existing approver configuration is available separately.",
      "For example, follow the transition from a request to its decision and read the matching step card.",
      "The diagram describes the existing flow, not an arbitrary workflow editor. Changes to approvers affect actual approval processes."
    ]
  ],
  [
    "/settings/users",
    [
      "Benutzer",
      "Die vorhandene Benutzerverwaltung und zugewiesene Rollen ansehen.",
      "Prüfen, welcher Benutzer welcher Rolle zugeordnet ist.",
      "Benutzerverwaltung kann Zugang und Kontosicherheit beeinflussen."
    ],
    [
      "Users",
      "Inspect user management and assigned roles.",
      "Review which role is assigned to a user.",
      "User management can affect access and account security."
    ]
  ],
  [
    "/settings/roles",
    [
      "Rollen & Berechtigungen",
      "Seitenzugriffe, Geschäftsvorgänge und Datenbereiche der vorhandenen Rollen nachvollziehen.",
      "Prüfen, ob eine Rolle Unternehmen oder Kontakte sehen darf.",
      "Änderungen können Zugriff auf Daten gewähren oder entziehen."
    ],
    [
      "Roles & permissions",
      "Review page access, operations and data scopes for existing roles.",
      "Check whether a role may view companies or contacts.",
      "Changes can grant or revoke access to data."
    ]
  ],
  [
    "/settings/authentication",
    [
      "Authentifizierung",
      "Die installierten Anmeldemethoden, Registrierung, Passwort- und Sitzungsregeln ansehen. Wo Anleitungen angeboten werden, erklären sie die Einrichtung der jeweiligen Methode.",
      "Beispiel: prüfen, ob eine Anmeldemethode verfügbar ist, bevor Benutzer zu ihrer Verwendung eingeladen werden. Persönliche Anmeldesicherheit wird getrennt im eigenen Konto verwaltet.",
      "Die Systemseite zeigt die Authentifizierungskonfiguration lesend; eine Anleitung ist kein aktivierter Anbieter. Änderungen an serverseitigen Regeln erfordern die vorgesehene Konfiguration."
    ],
    [
      "Authentication",
      "Inspect installed sign-in methods, registration, password and session rules. Where guides are offered, they explain the corresponding method.",
      "For example, check whether a sign-in method is available before inviting users to use it. Personal sign-in security is managed separately in your own account.",
      "The system page displays authentication configuration read-only; a guide is not an enabled provider. Server-side rule changes require the supported configuration."
    ]
  ],
  [
    "/me/security",
    [
      "Kontosicherheit",
      "Die für dein Konto angebotenen Sicherheitsoptionen und Anmeldemethoden ansehen. Nur die tatsächlich verfügbaren Funktionen verwenden.",
      "Beispiel: persönliche Anmeldesicherheit prüfen, ohne die Regeln für alle Benutzer zu ändern.",
      "Änderungen an persönlichen Zugangsmethoden können die nächste Anmeldung beeinflussen. Die systemweiten Regeln werden separat unter Authentifizierung angezeigt."
    ],
    [
      "Account security",
      "Review the security options and sign-in methods offered for your own account. Use only the functions that are available.",
      "For example, review personal sign-in security without changing rules for all users.",
      "Personal sign-in changes may affect your next sign-in. System-wide rules are displayed separately in Authentication."
    ]
  ],
  [
    "/settings/api-keys",
    [
      "API-Schlüssel",
      "Vorhandene Schlüsselverwaltung für autorisierte Schnittstellen prüfen.",
      "Nachvollziehen, welche Schlüssel verwaltet werden können.",
      "Schlüssel sind vertraulich. Das Erstellen oder Widerrufen eines Schlüssels kann den Zugriff von Integrationen beeinflussen."
    ],
    [
      "API keys",
      "Inspect key management for authorized interfaces.",
      "Review which keys can be managed.",
      "Keys are confidential. Creating or revoking a key can affect access for integrations."
    ]
  ],
  [
    "/settings/notifications",
    [
      "Benachrichtigungen",
      "Die vorhandenen Benachrichtigungseinstellungen nachvollziehen.",
      "Prüfen, welche Benachrichtigungsoptionen für das CRM vorgesehen sind.",
      "Konfigurationsänderungen können die Zustellung von Benachrichtigungen beeinflussen."
    ],
    [
      "Notifications",
      "Review existing notification settings.",
      "Inspect the available notification options for the CRM.",
      "Configuration changes can affect notification delivery."
    ]
  ],
  [
    "/settings/mail",
    [
      "E-Mail-Konfiguration",
      "Die vorhandene administrative Mail-Konfiguration nachvollziehen.",
      "Prüfen, welche Einstellungen der installierte Mailbereich anbietet.",
      "Änderungen an Konten, Zugangsdaten oder Anbietern können Zugriff und Versand beeinflussen."
    ],
    [
      "Mail settings",
      "Inspect the existing administrative mail configuration.",
      "Review settings offered by the installed mail area.",
      "Changes to accounts, credentials or providers can affect access and sending."
    ]
  ],
  [
    "/me/mail",
    [
      "Persönliche E-Mail-Konten",
      "Die vorhandenen persönlichen Mailkonten und ihre Konfiguration ansehen.",
      "Prüfen, ob ein Konto verbunden ist.",
      "Änderungen an Zugangsdaten können die Verbindung beeinflussen. Ein E-Mail-Versand ist eine tatsächliche Aktion."
    ],
    [
      "Personal mail accounts",
      "Inspect your existing mail accounts and their configuration.",
      "Check whether an account is connected.",
      "Credential changes can affect connectivity. Sending mail is a real action."
    ]
  ],
  [
    "/me/api-keys",
    [
      "Persönliche API-Schlüssel",
      "Die vorhandene Verwaltung eigener Schnittstellenschlüssel ansehen.",
      "Prüfen, welche Schlüsseloptionen verfügbar sind.",
      "Schlüssel vertraulich behandeln. Das Widerrufen eines Schlüssels kann Integrationen unterbrechen."
    ],
    [
      "Personal API keys",
      "Inspect management of your own interface keys.",
      "Review the available key options.",
      "Keep keys confidential; revoking a key can interrupt integrations."
    ]
  ],
  [
    "/me/preferences",
    [
      "Persönliche Präferenzen",
      "Sprache und Erscheinungsbild für deinen Browser einstellen.",
      "Hell/Dunkel und die vorhandenen Dichtevarianten vergleichen.",
      "Die Einstellungen ändern nicht die Geschäftslogik oder CRM-Datensätze."
    ],
    [
      "Preferences",
      "Configure language and appearance in your browser.",
      "Compare light/dark mode and the existing density presets.",
      "These preferences do not change business logic or CRM records."
    ]
  ]
];

function helpLanguage(language: string): string {
  const lang = language.toLowerCase();
  if (lang.startsWith('zh-tw') || lang.startsWith('zh-hant')) return 'zh-tw';
  if (lang.startsWith('zh-cn') || lang.startsWith('zh-hans')) return 'zh-cn';
  return lang.split('-')[0] ?? '';
}

export function settingsHelpLabelsFor(language: string): SettingsHelpLabels | undefined {
  const lang = helpLanguage(language);
  if (lang === 'de') return ['Hilfe zu dieser Seite', 'Hilfe', 'So gehst du vor', 'Praxisbeispiel', 'Speicherung und Grenzen'];
  if (lang === 'en') return ['Help for this page', 'Help', 'How to use it', 'Example', 'Saving and limits'];
  return additionalSettingsHelp[lang]?.labels;
}

export function settingsHelpFor(path: string, language: string): Topic | undefined {
  const normalized = path.replace(/\/+$/u, '');
  const match = TOPICS.find(([base]) => normalized === base || normalized.startsWith(base + '/'));
  if (!match) return undefined;
  const lang = helpLanguage(language);
  if (lang === 'de') return match[1];
  if (lang === 'en') return match[2];
  return additionalSettingsHelp[lang]?.topics[match[0]];
}
