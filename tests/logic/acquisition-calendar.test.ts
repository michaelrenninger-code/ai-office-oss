// @vitest-environment node
import { expect, it } from 'vitest';
import { dueOn } from '../../server/providers/crm/acquisition-follow.js';
it('rejects nonexistent and ambiguous business times and keeps day-only deadlines', () => {
  const zone = 'Europe/Berlin';
  for (const day of ['2027-03-28', '2027-10-31'])
    expect(() => dueOn(day, zone, { time: '02:30', zone })).toThrow();
  expect(dueOn('2027-03-28', zone, { time: '09:15', zone })).toBe(
    '2027-03-28T07:15:00.000Z',
  );
  expect(dueOn('2027-03-28', zone)).toBe('2027-03-28T21:59:59.999Z');
});
