import { z } from 'zod';
import { calendarTrialReference } from './office-calendar-target-contract.js';

export const officeCalendarReservationPath =
  '/systemSettings/officeFlows/calendarReservation';

const reference = { trial: calendarTrialReference };
const confirmation = z.string().regex(/^[a-f0-9]{64}$/);
export const calendarReservationCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('check'), ...reference }),
  z.strictObject({ action: z.literal('reserve'), ...reference, confirmation }),
  z.strictObject({ action: z.literal('readback'), ...reference }),
]);

const interval = { startAt: z.iso.datetime(), endAt: z.iso.datetime() };
const reservationId = z.string().min(1).max(255);
export const persistedCalendarReservation = z.strictObject({
  requestKey: confirmation,
  reservationId,
  ...interval,
});
export const calendarReservationResult = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('blocked'),
    reason: z.literal('calendarTargetUnavailable'),
  }),
  z.strictObject({ status: z.literal('available'), confirmation, ...interval }),
  z.strictObject({ status: z.literal('occupied'), ...interval }),
  z.strictObject({ status: z.literal('missing') }),
  z.strictObject({ status: z.literal('reserved'), reservationId, ...interval }),
]);

export type CalendarReservationCommand = z.infer<
  typeof calendarReservationCommand
>;
export type CalendarReservationResult = z.infer<
  typeof calendarReservationResult
>;
export type PersistedCalendarReservation = z.infer<
  typeof persistedCalendarReservation
>;
export type CalendarInterval = Pick<
  PersistedCalendarReservation,
  'startAt' | 'endAt'
>;
