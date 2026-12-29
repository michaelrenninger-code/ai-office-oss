import { z } from 'zod';

const id = z.string().trim().min(1).max(256);
const revision = z.number().int().nonnegative();
export const officeBinding = z.strictObject({
  version: z.literal(1),
  actorId: id,
  mandateId: id,
  profileId: id,
  rightsId: id,
  kind: z.enum(['automation', 'workflow', 'agent', 'chat']),
  definitionId: id,
  revision,
  dependencyId: id,
});
export type OfficeBinding = z.infer<typeof officeBinding>;
export const officeAnswer = z.strictObject({
  questionId: id,
  revision,
  fieldId: id,
});
export const officeReview = z.strictObject({
  binding: officeBinding,
  scope: z.array(id).min(1),
  digest: id,
  auditorId: id,
  approved: z.boolean(),
});
export const officeEventKey = z.strictObject({
  source: id,
  accountId: id,
  eventId: id,
});
export const officeEffectKey = z.strictObject({
  caseId: id,
  actionId: id,
  targetId: id,
  occurrenceId: id,
});
export const officeRun = z.strictObject({
  binding: officeBinding,
  runId: id,
  event: officeEventKey,
  effect: officeEffectKey,
});
export type OfficeRun = z.infer<typeof officeRun>;
