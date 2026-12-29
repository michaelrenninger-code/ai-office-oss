import { z } from 'zod';

export const actionGoals = {
  archive: 'O3',
  order: 'O2',
  recognize: 'O5',
  forward: 'O4',
  reserve: 'O5',
  reply: 'O4',
} as const;
export type PreviewAction = keyof typeof actionGoals;
const action = z.enum([
  'archive',
  'order',
  'recognize',
  'forward',
  'reserve',
  'reply',
]);
const identity = z.string().trim().min(1).max(140);
const control = {
  readback: z.enum(['matching', 'missing', 'changedSource', 'wrongTarget']),
  targetAccess: z.enum(['allowed', 'denied']),
};
export const previewMinutes = z.number().int().min(1).max(480);
export const actionPreviewInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('archive'), ...control }),
  z.strictObject({
    action: z.literal('order'),
    ...control,
    orderId: identity,
    position: identity,
  }),
  z.strictObject({ action: z.literal('recognize'), ...control }),
  z.strictObject({ action: z.literal('forward'), ...control }),
  z.strictObject({
    action: z.literal('reserve'),
    ...control,
    day: z.iso.date(),
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    zone: identity,
    minutes: previewMinutes,
    availability: z.enum(['available', 'busy', 'absent']),
  }),
  z.strictObject({ action: z.literal('reply'), ...control }),
]);
export type ActionPreviewInput = z.infer<typeof actionPreviewInput>;

export const actionPreviewResult = z.object({
  action,
  scope: z.literal('synthetic'),
  flowRevision: z.number().int().positive(),
  source: z.object({
    id: z.string(),
    object: z.string(),
    revision: z.string(),
  }),
  target: z.object({
    adapter: z.enum(['file', 'order', 'task', 'mail', 'calendar']),
    id: z.string(),
    reference: z.string(),
  }),
  effect: z.enum([
    'fileCopy',
    'orderEntry',
    'taskProposal',
    'forwardDraft',
    'tentativeSlot',
    'replyDraft',
  ]),
  readback: z.enum(['verified', 'missing', 'changedSource', 'wrongTarget']),
});
export type ActionPreviewResult = z.infer<typeof actionPreviewResult>;
