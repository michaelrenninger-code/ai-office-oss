import { createHash } from 'node:crypto';
import { z } from 'zod';
import { checkBinding, type CheckBinding } from './office-check-contract.js';
import { demometalCheck } from './office-demometal-checks.js';
import { visitBatchCheck } from './office-visit-batch-checks.js';
import { calloffCheck, priceCheck } from './office-commercial-checks.js';

const key = z.string().trim().min(1).max(255);
const campaign = z.strictObject({
  accountId: key,
  contactId: key,
  campaignId: key,
  replies: z
    .array(
      z.strictObject({
        messageId: key,
        accountId: key,
        contactId: key,
        campaignId: key,
        confirmed: z.boolean(),
        kind: z.enum([
          'inquiry',
          'interest',
          'personalReply',
          'optOut',
          'permanentFailure',
          'ambiguous',
        ]),
      }),
    )
    .min(1)
    .max(100),
});
// A review of supplied classifications only. Native mail markings always
// go through campaignReturn and the authorized mail service.
const originalCampaign = campaign.extend({
  suppressed: z.enum(['optOut', 'permanentFailure']).optional(),
});
function campaignCheck(input: unknown, fromOriginal: boolean) {
  const data: z.infer<typeof originalCampaign> | undefined = fromOriginal
    ? originalCampaign.safeParse(input).data
    : campaign.safeParse(input).data;
  if (!data) return;
  const seen = new Map<string, string>();
  const steps = [];
  const unknown = new Set<string>();
  const stopReasons = new Set<'optOut' | 'permanentFailure'>();
  // The current suppression is not a classification of the new message.
  // Show the stop even for an open reply and do not increment its count.
  const suppression = data.suppressed;
  // An unrelated active suppression applies immediately. A stop already
  // evidenced in this history takes effect at its own step.
  if (
    suppression &&
    !data.replies.some((r) => r.confirmed && r.kind === suppression)
  )
    stopReasons.add(suppression);
  let paused = false;
  for (const r of data.replies) {
    if (
      r.accountId !== data.accountId ||
      r.contactId !== data.contactId ||
      r.campaignId !== data.campaignId
    )
      return;
    if (r.confirmed && r.kind !== 'ambiguous') {
      if (seen.has(r.messageId) && seen.get(r.messageId) !== r.kind) return;
      unknown.delete(r.messageId);
      seen.set(r.messageId, r.kind);
      if (r.kind === 'optOut' || r.kind === 'permanentFailure')
        stopReasons.add(r.kind);
      else paused = true;
    } else if (!seen.has(r.messageId)) unknown.add(r.messageId);
    steps.push({
      ...(fromOriginal && {
        messageId: r.messageId,
        confirmed: seen.has(r.messageId),
      }),
      state: stopReasons.size
        ? 'blocked'
        : unknown.size
          ? 'review'
          : paused
            ? 'paused'
            : 'review',
      count: seen.size,
    });
  }
  const branch = steps.at(-1)!.state;
  const findings = [];
  if (stopReasons.has('optOut')) findings.push('Bestätigter Widerspruch.');
  if (stopReasons.has('permanentFailure'))
    findings.push('Bestätigte dauerhafte Unzustellbarkeit.');
  if (branch === 'blocked') findings.push('Ansprache gesperrt.');
  if (paused && branch !== 'blocked')
    findings.push('Weitere Ansprache pausiert.');
  if (branch === 'review' || unknown.size)
    findings.push('Offene Antworten vor der Einstufung prüfen.');
  return {
    branch,
    references: [...new Set(data.replies.map((r) => r.messageId))],
    values: { steps, ...(suppression && { suppression }) },
    text: findings.join(' '),
  };
}
export const reviewResult = z.strictObject({
  binding: checkBinding,
  source: z.string().min(1).max(4000).optional(),
  branch: key,
  references: z.array(key).min(1),
  digest: z.string().length(64),
  // Serialized domain values never serve as an effect command.
  result: z.string(),
});
export async function reviewEvidence(
  binding: CheckBinding,
  source: string,
  fromOriginal = false,
) {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    return;
  }
  const { id } = binding;
  if (
    id === 'demometal-project' &&
    data &&
    typeof data === 'object' &&
    !Array.isArray(data)
  ) {
    data = {
      ...data,
      requireApprovalDate: binding.requireReleaseDate === true,
    };
  }
  const result =
    id === 'np-calloff'
      ? await calloffCheck(data, fromOriginal)
      : id === 'np-antwort'
        ? priceCheck(data, fromOriginal)
        : id === 'akquise-ruecklauf'
          ? campaignCheck(data, fromOriginal)
          : id.startsWith('demometal-')
            ? demometalCheck(id, data, fromOriginal)
            : visitBatchCheck(id, data, fromOriginal);
  if (!result) return;
  const review = reviewResult.safeParse({
    binding,
    branch: result.branch,
    references: result.references,
    digest: createHash('sha256').update(source).digest('hex'),
    result: JSON.stringify(result.values),
  });
  if (!review.success) return;
  return { review: review.data, text: result.text };
}
