import {
  shortDay,
  stamp,
  shift,
  type Case,
} from '../../../server/providers/crm/office-sales-logic.js';
export const sections = [
  'Überblick',
  'Auswertung',
  'Post',
  'Aufgaben',
  'Abwesenheiten',
  'Agenda',
  'Verlauf',
  'Firmen',
  'Kontakte',
  'Chancen',
  'Bauteile',
] as const;
export type Section = (typeof sections)[number];
export const reports = [
  'Rückmeldungen',
  'Versandwellen',
  'Branchen',
  'Zustellung',
  'Aufgaben',
  'Anfragen & Angebote',
];
export const tabs: Partial<Record<Section, string[]>> = {
  Post: ['Eingang', 'Ausgang', 'Persönlich', 'Abwesenheit', 'Mit Anlage'],
  Aufgaben: [
    'Alle Aufgaben',
    'Rückkehr-Aufgaben',
    'Offen',
    'Erledigt',
    'Ohne Aufgabe',
    'Kundenfrist',
  ],
  Abwesenheiten: [
    'Tagesübersicht',
    'Wochen',
    'Nachfassrunden',
    'Klärfälle',
    'Antwort erhalten',
  ],
  Agenda: [
    'Alle Termine',
    'Überfällig',
    'Diese Woche',
    'Heute',
    'Nächste 7 Tage',
    'Ohne Datum',
  ],
  Verlauf: ['Chronik', 'Verlauf Firma', 'Verlauf Kontakte', 'Rollenvergleich'],
  Firmen: ['Alle Firmen', 'Mit Chancen', 'Mit Aufgaben', 'Mit Freigabe'],
  Kontakte: [
    'Alle Kontakte',
    'Einkauf',
    'Entwicklung',
    'Frühere Kontakte',
    'Gesperrt',
  ],
  Chancen: [
    'Letzte Antworten',
    'Erfasste Chancen',
    'Anfragen',
    'Positionen',
    'Angebote',
  ],
  Bauteile: [
    'Produktfelder',
    'Bauteilgruppen',
    'A-Beleg',
    'B-Beleg',
    'C-Hypothese',
  ],
  Auswertung: reports,
};
export type Row = {
  c: Case;
  key: string;
  day?: string;
  cells: string[];
  line: string;
  message?: string;
  pos?: string;
};
export function table(section: Section, tab: string, all: Case[]) {
  const rows: Row[] = [];
  let heads = ['Firma', 'Kontakt', 'Status', 'Bezug', 'Nächster Schritt'];
  const add = (
    c: Case,
    cells: string[],
    line = '',
    message?: string,
    pos?: string,
  ) =>
    rows.push({
      c,
      key: [c.id, message, pos].join('-'),
      cells,
      line,
      message,
      pos,
    });
  if (section === 'Bauteile' && tab === 'Bauteilgruppen') {
    const groups = new Map<string, Case[]>();
    for (const c of all) {
      const key = JSON.stringify([
        c.product,
        c.application,
        c.part,
        c.material,
      ]);
      const members = groups.get(key) ?? [];
      members.push(c);
      groups.set(key, members);
    }
    const rank = (c: Case) =>
      c.blocked
        ? 0
        : 1 + Number(c.job.includes('Einkauf')) * 2 + Number(!!c.personal);
    for (const group of groups.values()) {
      const c = group.sort((a, b) => rank(b) - rank(a))[0];
      const count = new Set(group.map((o) => o.companyId)).size;
      add(
        c,
        [c.product, c.application, c.part, c.material, c.proof],
        count + (count === 1 ? ' Firma' : ' Firmen'),
      );
    }
    rows.sort((a, b) => rank(b.c) - rank(a.c));
    return {
      heads: ['Produktreihe', 'Einsatz', 'Bauteil', 'Werkstoff', 'Beleg'],
      rows,
    };
  }
  for (const c of all) {
    const who = c.firm + ' · ' + c.site,
      related = all.filter((o) => o.companyId === c.companyId),
      stage = c.stage === 'contact' ? 'Kontakt' : c.stage || 'Offen';
    const date = c.due ? shortDay(c.due) : 'Ohne Aufgabe';
    if (section === 'Firmen') {
      heads = ['Firma', 'Branche', 'Zugang', 'Signale', 'Aufgaben'];
      if (
        related[0] !== c ||
        (tab === 'Mit Chancen' && !related.some((o) => o.deal)) ||
        (tab === 'Mit Aufgaben' && !related.some((o) => o.active)) ||
        (tab === 'Mit Freigabe' && !related.some((o) => o.approved))
      )
        continue;
      add(
        c,
        [
          c.firm,
          c.sector,
          related.some((o) => o.personal) ? 'Persönlich' : 'Erstkontakt',
          related.some((o) => o.deal)
            ? 'Chance'
            : related.some((o) => o.approved)
              ? 'Firma freigegeben'
              : 'Zu prüfen',
          related.filter((o) => o.active).length + ' offen',
        ],
        c.companyRef + ' · ' + c.product,
      );
    } else if (section === 'Kontakte') {
      heads = [
        'Firma',
        'Funktion',
        'Kontaktführung',
        'Mandat & Signale',
        'E-Mail',
      ];
      if (
        tab === 'Frühere Kontakte'
          ? !c.previous
          : tab === 'Gesperrt'
            ? !c.blocked
            : tab !== 'Alle Kontakte' && tab !== c.job && !c.job.includes(tab)
      )
        continue;
      add(
        c,
        [
          who,
          c.job,
          c.name + (c.previous ? ' · Früherer Kontakt' : ''),
          c.blocked
            ? 'Gesperrt'
            : c.personal
              ? 'Direkt geantwortet'
              : 'Mandat offen',
          c.email,
        ],
        c.ref +
          ' · ' +
          c.approval +
          ' · ' +
          (c.contactApproved ? 'Kontakt freigegeben' : 'Kontaktfreigabe offen'),
      );
    } else if (
      section === 'Post' ||
      (section === 'Verlauf' && tab !== 'Rollenvergleich')
    ) {
      heads = ['Firma', 'Person', 'Ereignis', 'Reaktion', 'Bearbeitung'];
      c.messages.forEach((m) => {
        if (
          section === 'Verlauf' &&
          ((tab === 'Verlauf Firma' && m.kind !== 'Ausgang') ||
            (tab === 'Verlauf Kontakte' && m.kind === 'Ausgang'))
        )
          return;
        if (
          section === 'Post' &&
          (tab === 'Eingang'
            ? m.kind === 'Ausgang'
            : tab === 'Mit Anlage'
              ? !m.filename || !m.file
              : tab !== m.kind)
        )
          return;
        add(
          c,
          [
            who,
            c.name + (c.previous ? ' · früher' : ''),
            m.kind,
            m.manual ? 'Vermerk ohne Original' : m.subject,
            c.action,
          ],
          shortDay(m.day) + ' · ' + m.ref + ' · ' + c.account,
          m.providerId,
        );
      });
    } else if (section === 'Verlauf') {
      heads = ['Firma', 'Kontakt', 'Funktion', 'Beteiligung', 'Mandat'];
      add(
        c,
        [
          who,
          c.name,
          c.job,
          c.personal ? 'Direkte Antwort' : 'Nur Automatik',
          c.previous ? 'Früher' : 'Nicht belegt',
        ],
        c.ref,
      );
    } else if (section === 'Agenda') {
      heads = ['Firma', 'Person', 'Anlass', 'Datum', 'Quelle'];
      const events = [
        [c.event.exact ? c.event.day : '', 'Rückkehr', c.event.mail],
        [c.active ? c.due : '', 'Intern', c.active ? (c.task?.id ?? '') : ''],
        [c.deadline, 'Kundenfrist', c.inquiry?.ref ?? ''],
        [c.appointment?.date ?? '', 'Termin', c.appointment?.proof ?? ''],
      ];
      for (const [date, kind, ref] of events) {
        if (
          !ref ||
          (!date && tab !== 'Ohne Datum') ||
          (tab === 'Ohne Datum' && date) ||
          (tab === 'Heute' && date !== stamp) ||
          (tab === 'Überfällig' && date >= stamp) ||
          (tab === 'Nächste 7 Tage' &&
            (date <= stamp || date > shift(stamp, 7))) ||
          (tab === 'Diese Woche' &&
            shift(date, -((new Date(date).getUTCDay() + 6) % 7)) !==
              shift(stamp, -((new Date(stamp).getUTCDay() + 6) % 7)))
        )
          continue;
        rows.push({
          c,
          day: date,
          key: c.key + kind,
          cells: [who, c.name, kind, shortDay(date), ref],
          line: c.ref,
          message: c.messages.find((m) => m.ref === ref)?.providerId,
        });
      }
    } else if (section === 'Aufgaben') {
      heads = ['Firma', 'Handlung', 'Priorität', 'Intern', 'Kundenfrist'];
      if (
        section === 'Aufgaben' &&
        (tab === 'Rückkehr-Aufgaben'
          ? !c.linked
          : tab === 'Alle Aufgaben'
            ? !c.task
            : tab === 'Offen'
              ? !c.active
              : tab === 'Erledigt'
                ? c.task?.status !== 'completed'
                : tab === 'Kundenfrist'
                  ? !c.deadline
                  : !!c.task)
      )
        continue;
      add(
        c,
        [
          who,
          c.task?.name.replace(/^\[Test\] /, '') || c.action,
          c.priority,
          date,
          c.deadline ? shortDay(c.deadline) : '—',
        ],
        c.name +
          ' · ' +
          (c.task?.status === 'completed'
            ? 'Erledigt'
            : c.active
              ? 'Offen'
              : 'Prüfen'),
      );
    } else if (section === 'Chancen') {
      if (tab === 'Letzte Antworten') {
        heads = [
          'Firma',
          'Letzte Antwort',
          'Reaktion',
          'Priorität',
          'Fälligkeit',
        ];
        if (c.personal)
          add(
            c,
            [
              who,
              c.name,
              c.blocked ? 'Widerspruch' : c.rfq ? 'Anfrage' : 'Rückfrage',
              c.priority,
              date,
            ],
            c.personal.ref,
            c.personal.providerId,
          );
      } else if (tab === 'Erfasste Chancen') {
        heads = ['Firma', 'Anwendung', 'Phase', 'Letzte Antwort', 'Priorität'];
        if (c.deal)
          add(c, [who, c.application, stage, c.name, c.priority], c.part);
      } else if (c.inquiry) {
        if (tab === 'Anfragen') {
          heads = ['Firma', 'Anfrage', 'Stand', 'Kontakt', 'Kundenfrist'];
          add(
            c,
            [who, 'RFQ-' + c.id, 'Prüfung', c.name, shortDay(c.deadline)],
            c.part,
            c.inquiry.providerId,
          );
        } else if (tab === 'Positionen') {
          heads = ['Firma', 'Position', 'Bauteil', 'Werkstoff', 'Revision'];
          for (const pos of c.positions)
            add(
              c,
              [who, pos.number, pos.part, pos.material, pos.revision],
              'RFQ-' + c.id,
              c.inquiry.providerId,
              pos.number,
            );
        }
      }
    } else if (section === 'Bauteile') {
      heads = ['Firma', 'Produktreihe', 'Einsatz', 'Bauteil', 'Beleg'];
      if (
        (!tab.includes('-') || (tab[0] === c.evidence && tab[0] !== 'A')) &&
        !rows.some(
          (r) =>
            r.c.companyId === c.companyId &&
            r.c.material === c.material &&
            r.c.part === c.part &&
            r.c.product === c.product &&
            r.c.application === c.application,
        )
      )
        add(c, [c.firm, c.product, c.application, c.part, c.proof], c.material);
    } else {
      heads = [
        'Person und Werk',
        'Rückkehr',
        'Reaktion',
        'Aufgabe und Fristen',
      ];
      if (
        (tab === 'Klärfälle' && (!!c.event.day || c.personal)) ||
        (tab === 'Antwort erhalten' && !c.personal)
      )
        continue;
      add(
        c,
        [c.name + ' · ' + c.site, shortDay(c.event.day), c.status, c.action],
        c.firm + ' · ' + c.ref + ' · ' + c.job,
      );
    }
  }
  if (section === 'Verlauf' || section === 'Post') {
    const date = (r: Row) =>
      r.c.messages.find((m) => m.providerId === r.message)?.day ?? '';
    rows.sort((a, b) => date(b).localeCompare(date(a)));
  }
  if (section === 'Agenda' || section === 'Aufgaben') {
    const date = (r: Row) => r.day ?? (r.c.due || r.c.deadline || 'z');
    rows.sort((a, b) => date(a).localeCompare(date(b)));
  }
  return { heads, rows };
}
export type Columns = Record<number, string[]>;
export function matches(r: Row, cols: Columns, except = -1) {
  return r.cells.every(
    (v, i) => i === except || !cols[i]?.length || cols[i].includes(v),
  );
}
