import { z } from 'zod';
import {
  decideAcquisition,
  type DecisionSignal,
} from './acquisition-decision.js';
import type {
  CampaignReturnEvidence,
  CampaignReturnTarget,
} from './office-return-campaign.js';

const priorities = [
  'verifyReply',
  'reviewInquiry',
  'reviewInterest',
  'reviewPersonal',
  'reviewRole',
  'reviewDue',
  'reviewReturn',
  'reviewRetry',
  'waitGap',
  'held',
  'completed',
] as const;
export const campaignFollowUp = z.strictObject({
  action: z.enum(priorities),
  due: z.iso.datetime().optional(),
  messageId: z.uuid().optional(),
});
export type CampaignFollowUp = z.infer<typeof campaignFollowUp>;
const signals: Partial<
  Record<NonNullable<CampaignReturnEvidence['kind']>, DecisionSignal>
> = {
  inquiry: 'question',
  interest: 'interest',
  personalReply: 'reply',
  employerChange: 'contactChange',
};
export function followUpOrder(
  left?: CampaignFollowUp,
  right?: CampaignFollowUp,
) {
  const order = (x?: CampaignFollowUp) =>
    x ? priorities.indexOf(x.action) : priorities.length;
  return (
    order(left) - order(right) ||
    (left?.due ?? '').localeCompare(right?.due ?? '')
  );
}

// Recompute from the native, authorized preview. The queue is advisory and
// carries neither an approval nor message content. It can never authorize send.
export function campaignNext(
  target: CampaignReturnTarget,
  revision: number,
  outcome: { state: string; reason?: string; until?: string },
  evidence: readonly CampaignReturnEvidence[],
): CampaignFollowUp {
  const { source } = target;
  if (outcome.state === 'blocked') return { action: 'held' };
  if (outcome.state === 'prepared') return { action: 'completed' };
  const ordered = [...evidence].sort(
    (a, b) => b.at - a.at || a.id.localeCompare(b.id),
  );
  const unresolved = ordered.find(
    (item) => !item.kind || item.kind === 'ambiguous',
  );
  if (
    unresolved ||
    outcome.reason === 'unclassifiedReply' ||
    outcome.reason === 'originalUnclear' ||
    outcome.reason === 'relationshipChanged'
  )
    return { action: 'verifyReply', messageId: unresolved?.id };
  const projectId = source.project ?? source.campaign;
  const decision = decideAcquisition({
    projectId,
    companyId: source.company,
    projectRevision: revision,
    contactId: source.contact,
    address: target.address,
    events: ordered.flatMap((item) => {
      const kind = item.kind && signals[item.kind];
      if (!kind || !item.exact || !item.fromContact || !item.verified)
        return [];
      return [
        {
          projectId,
          companyId: source.company,
          id: item.id,
          originalId: item.id,
          contactId: source.contact,
          address: target.address,
          at: new Date(item.at).toISOString(),
          origin: 'customer' as const,
          direction: 'inbound' as const,
          assertions: [
            {
              kind,
              topicId: item.id,
              evidence: item.id,
              status: 'confirmed' as const,
            },
          ],
        },
      ];
    }),
  });
  const step = (kind: string) =>
    [...decision.followUps].reverse().find((item) => item.kind === kind);
  if (outcome.reason === 'employerChange')
    return {
      action: 'reviewRole',
      messageId: step('relationship')?.originalId,
    };
  if (outcome.state === 'paused') {
    const inquiry = step('reviewAnswer');
    if (inquiry)
      return { action: 'reviewInquiry', messageId: inquiry.originalId };
    const interest = step('reviewInterest');
    if (interest)
      return { action: 'reviewInterest', messageId: interest.originalId };
    const reply = ordered.find(
      (item) => item.kind === 'personalReply' && item.verified,
    );
    return reply
      ? { action: 'reviewPersonal', messageId: reply.id }
      : { action: 'verifyReply' };
  }
  if (outcome.state === 'review') return { action: 'verifyReply' };
  const latest = ordered.find(
    (item) => item.kind === 'away' || item.kind === 'temporaryFailure',
  );
  if (latest && outcome.state === 'ready')
    return { action: 'reviewDue', messageId: latest.id };
  if (latest)
    return {
      action: latest.kind === 'away' ? 'reviewReturn' : 'reviewRetry',
      messageId: latest.id,
      due: outcome.until,
    };
  return outcome.state === 'wait'
    ? { action: 'waitGap', due: outcome.until }
    : { action: 'reviewDue' };
}
