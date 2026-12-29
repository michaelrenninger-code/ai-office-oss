import { z } from 'zod';
import { validScheduleZone } from './office-schedule.js';

export const officeCalendarTargetPath =
  '/systemSettings/officeFlows/calendarTarget';
export const calendarTrialReference = z.strictObject({
  profileId: z.uuid(),
  flowId: z.uuid(),
  revision: z.number().int().positive(),
  eventId: z.uuid(),
});
const snapshot = z.string().regex(/^[a-f0-9]{64}$/);
const context = {
  target: z.literal('own-crm-tasks'),
  trial: calendarTrialReference,
  displayZone: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine(validScheduleZone)
    .optional(),
};
export const calendarTargetCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('check'), ...context }),
  z.strictObject({ action: z.literal('readback'), ...context, snapshot }),
]);

export const calendarTargetResult = z.strictObject({
  target: z.literal('own-crm-tasks'),
  action: z.enum(['check', 'readback']),
  snapshot,
  checkedAt: z.iso.datetime(),
  slot: z.strictObject({
    startAt: z.iso.datetime(),
    endAt: z.iso.datetime(),
    localStart: z.iso.datetime({ offset: true }),
    localEnd: z.iso.datetime({ offset: true }),
    zone: z.string(),
    minutes: z.number().int().min(1).max(480),
  }),
  taskPoints: z.enum(['present', 'noneVisible']),
  availability: z.literal('unknown'),
  reservation: z.literal('blocked'),
  blocker: z.literal('nativeTaskCalendarHasNoReservationIntervals'),
});

export type CalendarTrialReference = z.infer<typeof calendarTrialReference>;
export type CalendarTargetCommand = z.infer<typeof calendarTargetCommand>;
export type CalendarTargetResult = z.infer<typeof calendarTargetResult>;
