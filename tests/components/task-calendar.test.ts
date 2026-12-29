import { describe, expect, it } from 'vitest';
import {
  calendarWeek,
  taskCalendarParts,
  taskInstant,
} from '../../client/components/crm/task-calendar.js';

describe('CRM business calendar', () => {
  it('aligns German weekdays and month boundaries on both grids', () => {
    expect(calendarWeek(Date.UTC(2026, 11, 1), 'de-DE')).toEqual({
      days: [1, 2, 3, 4, 5, 6, 0],
      leading: 1,
    });
    expect(calendarWeek(Date.UTC(2027, 0, 1), 'de').leading).toBe(4);
    expect(calendarWeek(Date.UTC(2026, 10, 1), 'de-DE').leading).toBe(6);
    expect(calendarWeek(Date.UTC(2026, 10, 1), 'en-US').leading).toBe(0);
  });
  for (const zone of [
    'Europe/Berlin',
    'America/New_York',
    'Asia/Kathmandu',
    'Pacific/Kiritimati',
  ]) {
    it('keeps dates and times in ' + zone, () => {
      for (const day of [
        new Date(2026, 0, 1),
        new Date(2026, 2, 29),
        new Date(2026, 9, 25),
        new Date(2026, 11, 31),
      ]) {
        for (const time of [null, [0, 1], [9, 30], [23, 59]] as const) {
          const saved = taskInstant(day, time, zone);
          const parts = taskCalendarParts(new Date(saved), zone);
          expect(parts.day.toDateString()).toBe(day.toDateString());
          expect(parts.clock).toBe(
            time ? time.map((v) => String(v).padStart(2, '0')).join(':') : '',
          );
        }
      }
    });
  }
  it('handles the missing and repeated Berlin hour deterministically', () => {
    const zone = 'Europe/Berlin';
    expect(taskInstant(new Date(2026, 2, 29), [2, 30], zone)).toBe(
      '2026-03-29T01:30:00.000Z',
    );
    expect(taskInstant(new Date(2026, 9, 25), [2, 30], zone)).toBe(
      '2026-10-25T00:30:00.000Z',
    );
  });
  it('reopens an untimed New York task on its actual business day', () => {
    const parts = taskCalendarParts(
      new Date('2027-01-01T04:59:59.999Z'),
      'America/New_York',
    );
    expect([
      parts.day.getFullYear(),
      parts.day.getMonth(),
      parts.day.getDate(),
      parts.clock,
    ]).toEqual([2026, 11, 31, '']);
  });
});
