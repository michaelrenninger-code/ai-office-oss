import {
  endOfDay,
  isEndOfDay,
  zoneOffsetMinutes,
} from '../../../server/providers/crm/zone-time.js';

// The DatePicker uses browser-local calendar fields. Its value represents
// a calendar day, never the UTC instant that is persisted as dueAt.
export function taskCalendarParts(at: Date, zone: string) {
  const local = new Date(at.getTime() + zoneOffsetMinutes(zone, at) * 60000);
  const day = new Date(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
    12,
  );
  return {
    day,
    clock: isEndOfDay(at, zone) ? '' : local.toISOString().slice(11, 16),
  };
}

export function taskInstant(
  day: Date,
  time: readonly [number, number] | null,
  zone: string,
): string {
  const wall = Date.UTC(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    time?.[0] ?? 12,
    time?.[1] ?? 0,
  );
  // Try the offsets on both sides of a clock change. Prefer the earlier
  // occurrence of a repeated hour. In a skipped hour advance by the gap,
  // and display the resolved time back in the controlled field.
  const offsets = new Set(
    [-1, 0, 1].map((delta) =>
      zoneOffsetMinutes(zone, new Date(wall + delta * 86400000)),
    ),
  );
  const options = [...offsets]
    .map((offset) => new Date(wall - offset * 60000))
    .sort((a, b) => a.getTime() - b.getTime());
  const instant =
    options.find(
      (at) => at.getTime() + zoneOffsetMinutes(zone, at) * 60000 >= wall,
    ) ?? new Date(wall);
  return (time ? instant : endOfDay(instant, zone)).toISOString();
}

// Both grids must agree on the weekday headings and the leading cells.
export function calendarWeek(monthStart: number, language: string) {
  const offset = /^de(?:-|$)/i.test(language) ? 1 : 0;
  return {
    days: Array.from({ length: 7 }, (_, index) => (index + offset) % 7),
    leading: (new Date(monthStart).getUTCDay() + 7 - offset) % 7,
  };
}
