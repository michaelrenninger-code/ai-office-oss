import { localInstants, validDay } from './office-fall-time.js';

type Values = Record<string, string | string[]>;
const weekdays = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const rules = [
  'Einmalig',
  'Täglich',
  'Werktags (Mo–Fr)',
  'Werktags',
  'Wöchentlich',
  'Monatlich',
  'Eigenes Intervall',
];
const months = ['Erster Montag', 'Erster Tag', 'Letzter Tag', 'Wie Startdatum'];
const dayMs = 86400000;
function number(input: unknown) {
  return (
    typeof input === 'string' &&
    /^[1-9]\d{0,4}$/.test(input) &&
    Number(input) <= 36600
  );
}
function exceptions(v: Values) {
  return typeof v.except === 'string' && v.except.trim()
    ? v.except.split(',').map((d) => d.trim())
    : [];
}
export function validScheduleZone(zone: string) {
  if (!zone.trim() || /^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
export function scheduleIssue(v: Values) {
  if (v.startKind !== 'Zeitplan') return;
  if (typeof v.date !== 'string' || !validDay(v.date)) return 'date';
  if (typeof v.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time))
    return 'time';
  if (typeof v.zone !== 'string' || !validScheduleZone(v.zone)) return 'zone';
  if (typeof v.repeat !== 'string' || !rules.includes(v.repeat))
    return 'repeat';
  if (v.dst !== 'Auslassen' && v.dst !== 'Verschieben') return 'dst';
  if (v.repeat === 'Einmalig') return;
  if (
    v.until &&
    (typeof v.until !== 'string' || !validDay(v.until) || v.until < v.date)
  )
    return 'until';
  if (v.count && !number(v.count)) return 'count';
  if (
    v.except &&
    (typeof v.except !== 'string' || !exceptions(v).every(validDay))
  )
    return 'except';
  if (
    v.repeat === 'Wöchentlich' &&
    (!Array.isArray(v.days) ||
      !v.days.length ||
      !v.days.every((d) => weekdays.includes(d)))
  )
    return 'days';
  if (
    v.repeat === 'Monatlich' &&
    (typeof v.month !== 'string' || !months.includes(v.month))
  )
    return 'month';
  if (v.repeat === 'Eigenes Intervall' && !number(v.interval))
    return 'interval';
}
function matches(v: Values, at: number, offset: number) {
  const d = new Date(at),
    day = d.getUTCDate(),
    weekday = d.getUTCDay();
  switch (v.repeat) {
    case 'Einmalig':
      return offset === 0;
    case 'Täglich':
      return true;
    case 'Werktags':
    case 'Werktags (Mo–Fr)':
      return weekday > 0 && weekday < 6;
    case 'Wöchentlich':
      return v.days.includes(weekdays[weekday]);
    case 'Eigenes Intervall':
      return offset % Number(v.interval) === 0;
    case 'Monatlich':
      if (v.month === 'Erster Montag') return weekday === 1 && day <= 7;
      if (v.month === 'Erster Tag') return day === 1;
      if (v.month === 'Letzter Tag')
        return new Date(at + dayMs).getUTCDate() === 1;
      return day === Number(String(v.date).slice(-2));
    default:
      return false;
  }
}
// Manual simulation only. Skip missing wall times or move to the first
// valid local minute. A repeated hour always represents one occurrence.
function occurrence(day: string, v: Values) {
  const time = String(v.time),
    zone = String(v.zone);
  let clock = time;
  for (let shift = 0; shift <= 180; shift++) {
    const candidates = localInstants(day, clock, zone);
    if (candidates.length)
      return { day, time: clock, instant: candidates[0], zone };
    if (v.dst !== 'Verschieben') break;
    const next = new Date(
      Date.parse(day + 'T' + time + 'Z') + (shift + 1) * 60000,
    ).toISOString();
    if (!next.startsWith(day)) break;
    clock = next.slice(11, 16);
  }
}
// Return the first eligible sample, or check a specific local day.
// Cap traversal of user-controlled intervals. No listeners or timers.
export function scheduleSample(v: Values, target?: string) {
  if (
    v.startKind !== 'Zeitplan' ||
    scheduleIssue(v) ||
    (target !== undefined && !validDay(target))
  )
    return;
  const start = Date.parse(String(v.date));
  const once = v.repeat === 'Einmalig';
  const until = once ? start : v.until ? Date.parse(String(v.until)) : Infinity;
  const end = Math.min(
    until,
    target ? Date.parse(target) : Infinity,
    start + 36600 * dayMs,
  );
  const excluded = new Set(once ? [] : exceptions(v));
  const limit = !once && v.count ? Number(v.count) : Infinity;
  let count = 0;
  for (let at = start; at <= end; at += dayMs) {
    if (!matches(v, at, (at - start) / dayMs)) continue;
    const date = new Date(at).toISOString().slice(0, 10);
    if (excluded.has(date)) continue;
    if (target && date !== target && limit === Infinity) continue;
    const result = occurrence(date, v);
    if (!result) continue;
    if (++count > limit) return;
    if (!target || date === target) return result;
  }
}
