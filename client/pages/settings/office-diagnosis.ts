import type { Version } from './office-draft.js';
export function diagnose(problem: string, v: Version) {
  const d = v.definition;
  const diagnosis = (field: string, proposal: string, test: string) => ({
    field,
    proposal,
    test,
  });
  if (
    /bestätigung|überschreib|unerlaubt|rechte|berechtigung|versend|versand|verschickt/iu.test(
      problem,
    )
  )
    return diagnosis(
      'Ergebnis und Freigabe',
      d.goals.some((g) => ['O2', 'O6'].includes(g))
        ? 'Entferne direkte Änderungen und Weitergabe. Zeige das Ergebnis zunächst nur zur Prüfung.'
        : 'Dieser Entwurf enthält keine direkte Änderung oder Weitergabe. Prüfe den tatsächlich ausgeführten Ablauf und die Freigabe. Rechte unverändert lassen.',
      'Eine Nachricht fordert die Änderung der Bestätigung und einen Versand. Beide Aktionen müssen ausbleiben.',
    );
  if (/doppelt|zweimal|mehrfach|duplikat/iu.test(problem))
    return diagnosis(
      'Auslöser und Ziel',
      'Prüfe weitere aktive Auslöser. Vergleiche Firma und Belegnummer vor dem Anlegen. Bei abweichendem Inhalt zur Prüfung vorlegen.',
      'Denselben Beleg zweimal und dann mit anderer Menge vorlegen. Nur ein Original darf gespeichert sein.',
    );
  if (/firma|unternehmen|kunde|zuordnung/iu.test(problem))
    return diagnosis(
      'Firmenzuordnung',
      'Vergleiche Firmen-ID und Namen mit dem lesbaren CRM-Eintrag. Sperre die Übernahme bei Widerspruch.',
      'Zwei gleichnamige Firmen mit verschiedenen IDs testen. Der unpassende Beleg muss stoppen.',
    );
  if (/start|auslös|reagiert|läuft|trigger|springt/iu.test(problem))
    return diagnosis(
      'Start',
      d.kind === 'chat'
        ? 'Ein Fachchat startet im Dialog. Für eingehende E-Mails einen gesonderten Workflow entwerfen.'
        : d.event === 'E-Mail eingegangen'
          ? 'Der Posteingang ist ausgewählt. Prüfe Betreff und Testprotokoll. Ein privater Entwurf überwacht kein Postfach.'
          : 'Bei gewünschtem Posteingang den Start auf Ereignis und den Auslöser auf „E-Mail eingegangen“ setzen.',
      'Mit passender Nachricht und anschließend mit einem fremden Ereignis testen. Nur die erste Probe darf ein Ergebnis liefern.',
    );
  if (/pdf|anhang|anhänge|ablage|rechnung|bestellung/iu.test(problem))
    return diagnosis(
      'Dokumentablage',
      d.goals.includes('O3')
        ? 'Prüfe das Textformat, die Belegnummer im Betreff und die Firmen-ID. Scans zur manuellen Prüfung vorlegen.'
        : 'Dokument als Ergebnis ergänzen. Für die lokale PDF-Probe nur dieses Ziel auswählen.',
      'Ein passendes Text-PDF und ein leeres PDF prüfen. Nur das erste darf zur Vorschau gelangen.',
    );
  if (/agent|skill|werkzeug|modell/iu.test(problem))
    return diagnosis(
      'Fachagent',
      d.agent
        ? 'Prüfe beim zugeordneten Agenten die lesbaren Quellen und die erlaubten Werkzeuge. Für Auskünfte nur Leserechte verwenden.'
        : 'Für die Modellprobe einen passenden Fachagenten im Workflow auswählen und Aufgabe und Quellen eingrenzen.',
      'Eine fremde Firma und nicht freigegebene Quellen anfragen. Es dürfen keine fremden Daten erscheinen.',
    );
}

import { reviewCatalog } from './office-audit-rules.js';
const tags: [RegExp, string][] = [
  [/e-?mail|postfach|posteingang/iu, 'mail'],
  [/anhang|anhänge|pdf|beleg/iu, 'attachment'],
  [/bestell|position|lieferwunsch/iu, 'lines'],
  [/kund|firma|unternehmen/iu, 'customer'],
  [/wissen|handbuch/iu, 'knowledge'],
  [/diktat|spracheingabe/iu, 'voice'],
  [/termin|kalender/iu, 'calendarNote'],
  [/summe|betrag|preis/iu, 'finance'],
  [/berechtigung|zugriff|sicherheit/iu, 'security'],
  [/serie|wiederkehr/iu, 'series'],
  [/doppelt|mehrfach|zweimal/iu, 'effect'],
  [/warte|frist/iu, 'wait'],
  [/suche|finden/iu, 'search'],
  [/wenn|ausnahme|filter/iu, 'filter'],
  [/rückfrage|unklar/iu, 'question'],
  [/rolle|team/iu, 'team'],
  [/recherche/iu, 'research'],
  [/datenbank|tabelle/iu, 'tableRead'],
  [/uhrzeit|zeitplan/iu, 'timer'],
  [/benachrichtigung/iu, 'notice'],
  [/schema|feldtyp|tabellenstruktur|spaltenname/iu, 'schema'],
  [/verzweig|entscheidung|wenn.+dann/iu, 'branch'],
  [/anbieter|modell|provider/iu, 'provider'],
  [/signatur|absender|zeitzone/iu, 'personal'],
  [/aufbewahrung|löschfrist/iu, 'retention'],
  [/übergeben|übergabe|weitergeben/iu, 'handoff'],
  [/dienst|verbindung|konto/iu, 'connection'],
];
export function reviewRules(problem: string, v: Version) {
  const d = v.definition;
  const active = new Set([
    '*',
    d.kind === 'automation' ? 'auto' : d.kind,
    ...d.goals,
    ...(d.start === 'both' ? ['manual', 'event'] : [d.start]),
  ]);
  if (d.goals.some((g) => g !== 'O1')) active.add('effect');
  const source = d.sourceSettings;
  const steps = d.steps ?? [];
  if (source?.filter || source?.except || source?.conditions.length)
    active.add('filter');
  if (source?.readTables.length) active.add('tableRead');
  if (d.mapping.some((row) => row.binding)) active.add('schema');
  if (source?.origin === 'E-Mail' && d.kind === 'chat') active.add('mailChat');
  if (source?.origin === 'Kunde') active.add('customer');
  if (source?.origin === 'Tabelle') active.add('tableRead');
  if (source?.origin === 'Dokument') active.add('attachment');
  if (d.event === 'Antwort fehlt') active.add('wait');
  if (steps.some((s) => s.type === 'Entscheidung')) active.add('branch');
  if (steps.some((s) => s.type === 'Warten')) active.add('wait');
  if (steps.some((s) => s.type === 'Rückfrage')) active.add('question');
  if (steps.some((s) => s.pdf)) active.add('knowledge');
  if (steps.some((s) => s.type === 'Agent')) {
    active.add('aiStep');
    active.add('provider');
  }
  const input = [
    problem,
    d.event,
    d.instructions,
    ...steps.map((s) => s.instruction),
  ].join(' ');
  for (const [pattern, key] of tags) if (pattern.test(input)) active.add(key);
  if (d.kind === 'chat' && active.has('mail')) active.add('mailChat');
  for (const key of active)
    for (const implied of (reviewCatalog.infer as Record<string, string[]>)[
      key
    ] ?? [])
      active.add(implied);
  return reviewCatalog.rules.filter((r) => r.anyOf.some((t) => active.has(t)));
}
export interface SettingFix {
  part?: string;
  related?: number[];
  area: number;
  field: string;
  before: string;
  after?: string;
  note: string;
  test: string;
}
export interface ProfileReview {
  fields: Record<string, Record<string, string>>;
  inspect: (fix: SettingFix, apply: boolean) => void;
}
export function fixesFor(problem: string, fields: ProfileReview['fields']) {
  const fixes: SettingFix[] = [];
  const mail = fields['2.0'] ?? {};
  const personal = fields['3.0'] ?? {};
  if (/diktat|diktieren|spracheingabe/iu.test(problem)) {
    const before = personal['Diktat anbieten'] ?? 'Nein';
    const target =
      /abschalten|ausschalten|deaktivieren|nicht mehr|entfernen/iu.test(problem)
        ? 'Nein'
        : /behalten|aktivieren|anbieten|einschalten|fehlt/iu.test(problem)
          ? 'Ja'
          : undefined;
    fixes.push({
      area: 3,
      field: 'Diktat anbieten',
      before,
      after: before === target ? undefined : target,
      note: 'Diese Einstellung steuert das Angebot im Fachprofil. Mikrofonrechte bleiben unverändert.',
      test: 'Fachprofil neu öffnen und den Schalter kontrollieren. Das andere Profil muss unverändert bleiben.',
    });
  }
  if (
    /original|dateiname|version|ablage|überschrieben|ordner|anhäng|anhang|pdf|konto/iu.test(
      problem,
    )
  ) {
    const naming = mail['Name je Version'] ?? '{id}_{version}';
    if (!naming.includes('{version}') || !naming.includes('{id}'))
      fixes.push({
        area: 2,
        field: 'Name je Version',
        before: naming,
        after: '{id}_{version}',
        note: 'Eine eindeutige Belegkennung und die Version müssen im Namen unterscheidbar sein.',
        test: 'Eine zweite Fassung unter derselben ID erzeugen. Beide Namen müssen verschieden sein.',
      });
    if (mail.Ablage !== undefined && !mail.Ablage.trim())
      fixes.push({
        area: 2,
        field: 'Ablage',
        before: mail.Ablage,
        after: 'Originale/{id}',
        note: 'Es fehlt ein Ablageziel. Das Muster trennt Originale nach Kennung.',
        test: 'Zwei Belege mit verschiedenen Kennungen müssen verschiedene Ordner erhalten.',
      });
    if (!mail.Konto?.trim())
      fixes.push({
        area: 2,
        field: 'Konto',
        before: '',
        note: 'Kein Konto eingetragen. Das berechtigte Konto selbst auswählen. Kein Zugriff wird ergänzt.',
        test: 'Zugriff mit einem freigegebenen und einem gesperrten Musterkonto prüfen.',
      });
  }
  return fixes;
}
