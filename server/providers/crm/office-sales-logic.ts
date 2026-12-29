import { returnKey } from './office-return.js';
import { evaluate, outcomes } from './office-round-data.js';
import type { RoundData } from './office-round.js';
export const stamp = '2027-01-11';
export const shortDay = (day: string) =>
  day ? day.slice(0, 10).split('-').reverse().join('.') : 'Datum offen';
export const shift = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const monday = (day: string) =>
  shift(day, -((new Date(day).getUTCDay() + 6) % 7));
export function weekOf(day: string) {
  const thu = shift(monday(day), 3);
  return (
    1 +
    Math.round(
      (Date.parse(monday(thu)) -
        Date.parse(monday(thu.slice(0, 4) + '-01-04'))) /
        604800000,
    )
  );
}
export function batchDay(day: string, min: string, pair: boolean) {
  const week = weekOf(day);
  let tue = shift(monday(day), pair && week % 2 === 1 && week !== 53 ? 15 : 8);
  const floor = [stamp, min, shift(day, 1)].sort().pop()!;
  if (tue < floor) {
    tue = shift(monday(floor), 1);
    if (tue < floor) tue = shift(tue, 7);
  }
  return tue;
}
export function project(d: RoundData) {
  return d.records.map((x) => {
    const id = x.id,
      t = d.tasks[id],
      step = d.activities?.[id] ?? d.progress[id];
    const { event, result } = evaluate(id, d.plan, d.signals[id]);
    const active = t?.status === 'open',
      personal = x.messages
        .filter((m) => m.kind === 'Persönlich')
        .sort((a, b) => b.day.localeCompare(a.day))[0];
    const sources = x.messages.filter(
      (m) =>
        m.kind === 'Persönlich' &&
        m.filename &&
        m.file.startsWith('RFQ-' + id + ' ·') &&
        m.thread === x.account + '|' + event.source.tracking &&
        m.original === event.source.original,
    );
    const inquiry = sources.length === 1 ? sources[0] : undefined;
    const material = inquiry?.file.match(/Werkstoff (.+?) · Frist /)?.[1];
    const deadline = inquiry?.file.match(/Frist (\d{2})\.(\d{2})\.(\d{4})/);
    const positions = Array.from(
      (inquiry?.file ?? '').matchAll(/^(\d+) · (.+?) · Rev\. (\S+)$/gm),
      ([, number, part, revision]) => ({
        number,
        part,
        revision,
        material: material ?? 'Werkstoff offen',
      }),
    );
    const key = returnKey(event.source);
    const linked = !!t && (!t.sourceKey || t.sourceKey === key);
    const due = t?.dueAt.slice(0, 10) || '';
    const blocked = result.state === 'blocked';
    const next = result.state === 'suggestion' ? result.due : '';
    const status = blocked
      ? 'Gesperrt'
      : personal
        ? 'Persönlich'
        : step
          ? outcomes[step]
          : t?.status === 'completed'
            ? 'Erledigt'
            : !next
              ? 'Datum offen'
              : x.previous
                ? 'Früherer Kontakt'
                : next > stamp
                  ? 'Später fällig'
                  : 'Heute empfohlen';
    const hold = [
      blocked || !next ? result.reason : '',
      personal ? 'Persönliche Antwort' : '',
      x.previous ? 'Früherer Kontakt' : '',
      step ? 'Bearbeitung erfasst' : '',
      !active ? 'Keine offene Aufgabe' : '',
      t?.manual ? 'Manuell bearbeitet' : '',
      t && !linked ? 'Aufgabenbezug unklar' : '',
      active && due !== next ? 'Termin zuerst abgleichen' : '',
      t?.goal && t.goal !== d.plan.goal ? 'Ziel zuerst abgleichen' : '',
      !x.email || !x.job || !x.contactId || !x.companyId
        ? 'Zuordnung prüfen'
        : '',
      inquiry ? 'Kundenfrist prüfen' : '',
      sources.length > 1 ? 'Anfrage mehrdeutig' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    return {
      ...x,
      appointment: d.appointments?.[id],
      key,
      linked,
      inquiry,
      positions,
      rfq: !!inquiry,
      event,
      result,
      active,
      personal,
      due,
      next,
      status,
      hold,
      blocked,
      step,
      task: t,
      ref: 'K-' + id,
      companyRef: 'F-' + (x.group + 1),
      action: blocked
        ? 'Keine Ansprache'
        : t?.status === 'completed' && !step
          ? 'Erledigt'
          : step
            ? outcomes[step]
            : blocked
              ? 'Keine Ansprache'
              : personal
                ? 'Antwort prüfen'
                : !next
                  ? 'Datum klären'
                  : active
                    ? 'Wiedervorlage prüfen'
                    : 'Aufgabe planen',
      contactApproved: x.contactApproved === true,
      approval: x.approved ? 'Firma freigegeben' : 'Firmenfreigabe offen',
      deadline: deadline
        ? [deadline[3], deadline[2], deadline[1]].join('-')
        : '',
      proof:
        x.evidence === 'A'
          ? 'Zeichnung fehlt · prüfen'
          : x.evidence === 'B'
            ? 'B · Produktbeleg'
            : 'C · Hypothese',
    };
  });
}
export type Case = ReturnType<typeof project>[number];
export function proposal(c: Case, goal: string) {
  if (c.hold) return '';
  return (
    'Guten Tag ' +
    c.name +
    ',\n\n' +
    (goal === 'Technische Frage zum Bauteil klären'
      ? c.question
      : goal === 'Vorstellungstermin vorschlagen'
        ? 'Wäre ein kurzer Vorstellungstermin zu Ihrer Produktreihe ' +
          c.product +
          ' für Sie sinnvoll?'
        : goal) +
    '\n\nFreundliche Grüße\nVertrieb'
  );
}
export function scopeRows(rows: Case[], ids?: number[]) {
  const allowed = new Set(ids);
  return ids ? rows.filter((c) => allowed.has(c.id)) : rows;
}
export function eligible(c: Case, mode: string) {
  if (c.blocked || c.hold) return false;
  return (
    mode === 'Alle vormerken' ||
    (mode === 'Nur Firmen mit Freigabe' && c.approved) ||
    (mode === 'Freigabe erforderlich' && (!c.approved || !c.contactApproved))
  );
}

export function dispatches(rows: Case[]) {
  const sent = new Map<string, Case>();
  for (const c of rows) {
    const s = c.event.source;
    if (
      !s.tracking ||
      !c.messages.some((m) => m.kind === 'Ausgang' && m.ref === s.original)
    )
      continue;
    const key = JSON.stringify([s.office, s.account, s.campaign, s.tracking]);
    if (!sent.has(key)) sent.set(key, c);
  }
  return [...sent.values()];
}
