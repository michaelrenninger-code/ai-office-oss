import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { acquisitionAnswer } from './office-acquisition-review-reader.js';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import { campaignFeedback } from './office-return-campaign.js';
import { returnDigest } from './office-return-store.js';
import { CrmError } from './schema.js';

export const acquisitionSource = z.strictObject({
  campaignId: z.uuid(),
  contactId: z.uuid(),
  accountId: z.uuid(),
  messageId: z.uuid(),
});
export type AcquisitionSource = z.output<typeof acquisitionSource>;
const proof = z.string().regex(/^[0-9a-f]{64}$/u);
const authorization = z.strictObject({
  basis: proof,
  config: proof,
  grant: proof,
});
export type AcquisitionAuthorization = z.output<typeof authorization>;
const draft = z.strictObject({
  source: acquisitionSource,
  authorization,
  answer: acquisitionAnswer(campaignFeedback),
  expiresAt: z.number().int().positive(),
});
export type AcquisitionDraft = z.output<typeof draft>;
const decision = z.strictObject({
  answer: acquisitionAnswer(campaignFeedback),
  label: z.uuid().optional(),
  status: z.enum(['feedbackRecorded', 'labelAttempted', 'completed']),
});
export type AcquisitionDecision = z.output<typeof decision>;
const kind = 'office-acquisition-review';
export const reviewKey = (actor: string, reviewId: string) =>
  returnDigest(kind, actor, reviewId);
export const effectKey = (actor: string, source: AcquisitionSource) =>
  returnDigest(
    kind,
    actor,
    source.contactId,
    source.accountId,
    source.messageId,
  );

export async function loadAcquisitionDraft(
  query: QueryAdapter,
  actor: string,
  reviewId: string,
) {
  const saved = await ledgerHead(query, reviewKey(actor, reviewId));
  if (!saved) throw new CrmError('notFound', 404);
  const parsed = draft.safeParse(saved.entry);
  if (saved.kind !== kind || saved.revision !== 1 || !parsed.success)
    throw new CrmError('conflict', 409);
  return parsed.data;
}
export function saveAcquisitionDraft(
  query: QueryAdapter,
  actor: string,
  reviewId: string,
  value: AcquisitionDraft,
) {
  return appendLedger(query, reviewKey(actor, reviewId), 1, kind, value);
}
export async function loadAcquisitionDecision(
  query: QueryAdapter,
  stream: string,
) {
  const saved = await ledgerHead(query, stream);
  if (!saved) return;
  const parsed = decision.safeParse(saved.entry);
  if (saved.kind !== kind || !parsed.success)
    throw new CrmError('conflict', 409);
  return { value: parsed.data, revision: saved.revision };
}
export async function saveAcquisitionDecision(
  query: QueryAdapter,
  stream: string,
  revision: number,
  value: AcquisitionDecision,
) {
  try {
    await appendLedger(query, stream, revision, kind, value);
  } catch (error) {
    if (isUniqueConstraintViolation(error)) throw new CrmError('conflict', 409);
    throw error;
  }
}
