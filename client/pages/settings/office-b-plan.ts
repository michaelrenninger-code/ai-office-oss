import { inspectIntent } from './office-intent.js';
import type { Kind } from './office-draft.js';

// A local proposal is never authority to run a task. No IDs are inferred from
// unrestricted text. The editor resolves references from the active profile.
export function officeKind(input: string): Kind {
  if (/fachchat|^chat\b/iu.test(input)) return 'chat';
  if (/automatisierung/iu.test(input)) return 'automation';
  if (/workflow|agent|prüf|vergleich|ausles|analys|pdf/iu.test(input))
    return 'workflow';
  return /fragen|auskunft/iu.test(input) ? 'chat' : 'automation';
}
export function profileQuestion(text: string, active?: string) {
  const name = active?.normalize('NFKC').trim().toLowerCase();
  const mentions = text
    .normalize('NFKC')
    .matchAll(
      /\b(?:[Ii]m|[Ff]ür das|[Ii]n dem)\s+(?:[Aa]rbeits)?[Pp]rofil\s+(?:[„"«]([^"”“»\n]+)["”“»]|([\p{L}\d_-]+(?:\s+[\p{Lu}][\p{L}\d_-]*)*))/gu,
    );
  for (const match of mentions) {
    if ((match[1] ?? match[2]).trim().toLowerCase() !== name)
      return 'Welches Profil meinst du? Bitte öffne zuerst das gewünschte Profil oder korrigiere den Auftrag.';
  }
  return '';
}

export function planOfficeRequest(text: string, kind: Kind) {
  const input = text.normalize('NFKC').trim();
  const intent = inspectIntent(input);
  const chat = kind === 'chat';
  const positive = input.replace(
    /(?:\bkein(?:e|en|em|er)?\b|\bohne\b|\bnicht\b)[^,;.!?\n]*/giu,
    ' ',
  );
  const mail =
    !chat &&
    /(?:bei|wenn|sobald|eingehend|neue).*?(?:e-?mail|posteingang|nachricht)/iu.test(
      positive,
    );
  const file =
    !chat &&
    /(?:sobald|wenn|bei)\s+(?:(?:eine|jeder|neue|neuer|einer)\s+){0,3}Datei\b/iu.test(
      positive,
    );
  const crm = !chat && /(?:bei|sobald|wenn).*?CRM-Änderung/iu.test(positive);
  const schedule =
    !chat &&
    !!intent.time &&
    /(?:\bum\s+\d|\buhr\b|werktags|täglich|zeitplan|wöchentlich|monatlich)/iu.test(
      positive,
    );
  const event = mail
    ? 'E-Mail eingegangen'
    : file
      ? 'Datei'
      : crm
        ? 'CRM-Änderung'
        : schedule
          ? 'Zeitplan'
          : '';
  const start = chat
    ? 'dialog'
    : event
      ? /manuell/iu.test(positive)
        ? 'both'
        : 'event'
      : 'manual';
  const wish =
    kind === 'workflow' &&
    /wunschtermin|lieferwunsch/iu.test(positive) &&
    /position/iu.test(positive);
  const write =
    wish ||
    (/\b(?:Tabelle|Spalte|Zielfeld)\b/iu.test(positive) &&
      /eintrag|schreib|übertrag|trag[e]?\b.*\bein\b|aktualisier/iu.test(
        positive,
      ));
  const archive =
    /ablegen|leg(?:e|en)?\b.*\bab\b|dokument erstellen|anhänge.*ordner|archivier/iu.test(
      positive,
    );
  const communication =
    /antwortentwurf|antwort(?:en)? (?:als (?:e-?mail-?)?entwurf |vorbereiten|verfassen|entwerfen)|nachricht verfassen|mail-?entwurf|entwurf (?:einer|für eine) (?:antwort|e-?mail)/iu.test(
      positive,
    );
  const task =
    /\b(?:aufgaben?|termin(?:e)?|kalender|to-?do|wiedervorlage|nachverfolgung)\b/iu.test(
      positive,
    );
  const format = /detailansicht/iu.test(positive)
    ? 'Detailansicht'
    : /\bals Bericht\b|\bBericht (?:anzeigen|erstellen)/iu.test(positive)
      ? 'Bericht'
      : /kurz mit belegen/iu.test(positive)
        ? 'Kurz mit Belegen'
        : undefined;
  const goals: string[] = [];
  if (
    format ||
    /\b(?:zeige|anzeigen|zeig|auskunft|beantworte)\b/iu.test(positive)
  )
    goals.push('O1');
  if (!chat) {
    if (write) goals.push('O2');
    if (archive) goals.push('O3');
    if (communication) goals.push('O4');
    if (task) goals.push('O5');
    if (/(?:übergib|übergeben|weitergeben)\b.*\bagent/iu.test(positive))
      goals.push('O6');
  }
  if (!goals.length) goals.push('O1');
  const origin = mail
    ? 'E-Mail'
    : file
      ? 'Dokument'
      : crm
        ? 'Kunde'
        : /\bTabelle\b/iu.test(positive) && !write
          ? 'Tabelle'
          : /dokument|unterlagen|pdf/iu.test(positive)
            ? 'Dokument'
            : /postfach|mailtext|e-?mail/iu.test(positive)
              ? 'E-Mail'
              : undefined;
  const skill: 'invoice' | 'order' | undefined =
    mail &&
    goals.length === 1 &&
    archive &&
    /rechnung/iu.test(positive) &&
    kind === 'automation'
      ? 'invoice'
      : mail &&
          goals.length === 1 &&
          archive &&
          /bestellung/iu.test(positive) &&
          kind === 'workflow'
        ? 'order'
        : undefined;
  const repeat = /werktags/iu.test(positive)
    ? 'Werktags'
    : /täglich/iu.test(positive)
      ? 'Täglich'
      : /wöchentlich/iu.test(positive)
        ? 'Wöchentlich'
        : /monatlich/iu.test(positive)
          ? 'Monatlich'
          : 'Einmalig';
  const skills: string[] = [];
  const pdf = kind !== 'automation' && /\bPDF\b/iu.test(positive);
  if (pdf || /extrahier|ausles/iu.test(positive)) skills.push('Extraktion');
  if (/vergleich|abgleich|abweichung/iu.test(positive)) skills.push('Abgleich');
  if (communication || /formulier/iu.test(positive))
    skills.push('Formulierung');
  if (/recherchier/iu.test(positive)) skills.push('Recherche');
  const folder = archive
    ? positive.match(/\bOrdner\s+(?:[„"«]([^"”“»\n]+)|([\p{L}\d_-]+))/iu)
    : undefined;
  let question = intent.question;
  if ([mail, file, crm, schedule].filter(Boolean).length > 1)
    question =
      'Mehrere Auslöser erkannt. Welches Ereignis soll den Ablauf starten?';
  if (
    chat &&
    (write || archive || communication || task) &&
    !/(?:nur|zu|über) (?:den |die |eine )?(?:Aufgaben?|Termine?)/iu.test(
      positive,
    )
  )
    question =
      'Soll der Fachchat nur Auskunft geben oder möchtest du einen Workflow vorbereiten?';
  if (
    /\bnur (?:lesen|anzeigen)\b/iu.test(positive) &&
    (write || archive || communication || task)
  )
    question =
      'Nur anzeigen oder eine Änderung vorschlagen? Wähle ein eindeutiges Ergebnis.';
  return {
    ...intent,
    kind,
    question,
    goals,
    start,
    event,
    origin,
    format,
    skill,
    skills,
    pdf,
    repeat,
    wish,
    folder: folder?.[1] ?? folder?.[2],
    time: schedule ? intent.time : undefined,
  };
}

import type { Definition } from './office-draft.js';
import type { Table } from './use-office-profile.js';
import { mappingOptions } from './office-mapping-options.js';
import type { TableChoice } from './office-flows.js';

function words(text: string) {
  return (
    ' ' +
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim() +
    ' '
  );
}
function only<T>(list: T[]) {
  return list.length === 1 ? list[0] : undefined;
}

export function draftBindings(
  input: string,
  tables: TableChoice[],
  custom: Table[],
  proof: boolean,
  wish: boolean,
) {
  const menu = mappingOptions(tables, custom, proof);
  const phrase = words(input);
  const row: Definition['mapping'][number] = {
    table: '',
    field: '',
    source: '',
  };
  const targets = menu.options('table', row);
  const target = only(
    targets.filter((t) =>
      wish
        ? t.value === 'Bestellpositionen'
        : phrase.includes(words('Tabelle ' + t.value)) ||
          phrase.includes(words('Zieltabelle ' + t.value)),
    ),
  );
  if (target) {
    row.table = target.value;
    const matches = menu.options('field', row);
    const explicit = matches.filter((o) =>
      ['spalte', 'zielfeld', 'zielspalte'].some((key) =>
        phrase.includes(words(key + ' ' + o.value)),
      ),
    );
    const field = only(
      wish
        ? matches.filter((o) => o.value === 'Wunsch' && o.ref?.type === 'Datum')
        : explicit.length
          ? explicit
          : matches.filter((o) => phrase.includes(words(o.value))),
    );
    if (field) Object.assign(row, menu.change('field', field.id, row));
  }
  // An unlabeled target is never also a source. Resolve explicit sources
  // separately and leave ambiguous, absent or incompatible choices open.
  const source = only(
    menu
      .options('source', row)
      .filter((o) =>
        wish
          ? proof && o.value === 'Musterbeleg A-9.Wunschposition 02'
          : ['aus', 'quelle', 'quellfeld', 'von'].some((key) =>
              phrase.includes(words(key + ' ' + o.value)),
            ),
      ),
  );
  if (
    source &&
    !(
      source.ref &&
      row.binding &&
      (source.ref.type !== row.binding.type ||
        (source.ref.table === row.binding.table &&
          source.ref.field === row.binding.field))
    ) &&
    source.value !== row.table + '.' + row.field
  )
    Object.assign(row, menu.change('source', source.id, row));
  return row;
}
export function draftTable(
  input: string,
  custom: Table[],
  tables: TableChoice[],
) {
  const phrase = words(input);
  const found = only(
    [
      ...custom
        .filter((t) => t.fields.some((f) => f.read && !f.archived))
        .map((t) => ({ name: t.name, id: 'profile:' + t.id })),
      ...tables
        .filter((t) => t.read.length)
        .map((t) => ({ name: t.name, id: 'crm:' + t.name })),
    ].filter((t) => phrase.includes(words('Tabelle ' + t.name))),
  );
  return found ? [found.id] : [];
}
