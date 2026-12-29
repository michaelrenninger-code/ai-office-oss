import {
  permittedMessages,
  type Effect,
  type EvidenceSource,
} from './office-beleg-target.js';
import type { followUp } from './office-fall-time.js';

type Wait = Parameters<typeof followUp>[0];
type Reply = Parameters<typeof followUp>[1][number];
export type CasePause = { id: string; reason: 'reply' | 'source' };

export function waitReview(
  source: EvidenceSource,
  wait: Wait,
  proof: string,
  replies: Reply[],
  now: number,
): CasePause['reason'] | undefined {
  const originals = permittedMessages(source).filter(
    (m) =>
      m.messageId === proof &&
      (!m.threadId || m.threadId === wait.thread) &&
      m.at <= now &&
      !m.historical &&
      !m.automatic,
  );
  if (originals.length !== 1) return 'source';

  const incoming = source.messages.filter(
    (m) =>
      m.tenantId === source.scope.tenantId &&
      m.profileId === source.scope.profileId &&
      m.relationshipId === wait.customer &&
      m.userId === source.scope.userId &&
      m.accountId === source.accountId &&
      m.messageId !== proof &&
      m.direction === 'in' &&
      !m.historical &&
      !m.automatic &&
      m.at >= wait.started &&
      m.at <= now,
  );
  // A correlated inbound or a structured report of an answer requires a person
  // to review it. Mail contents do not determine the eventual disposition.
  if (
    incoming.some((m) => m.threadId === wait.thread) ||
    replies.some(
      (r) =>
        r.customer === wait.customer &&
        r.thread === wait.thread &&
        r.object === wait.object &&
        r.period === wait.period &&
        r.kind !== 'automatic' &&
        r.at >= wait.started &&
        r.at <= now,
    )
  )
    return 'reply';
  if (incoming.some((m) => !m.threadId)) return 'source';
}

export function reservationReply(
  source: EvidenceSource,
  visit: EvidenceSource['visits'][number],
) {
  const messages = permittedMessages(source);
  const request = messages.find(
    (m) =>
      m.messageId === visit.request && m.direction === 'out' && !m.automatic,
  );
  const reply = messages.find(
    (m) =>
      m.messageId === visit.response?.messageId &&
      m.direction === 'in' &&
      !m.automatic &&
      !m.historical,
  );
  return request &&
    reply &&
    request.threadId &&
    request.threadId === reply.threadId &&
    reply.at > request.at &&
    reply.at <= Date.now()
    ? reply
    : undefined;
}

export function mayAcceptReservation(
  source: EvidenceSource,
  visit: EvidenceSource['visits'][number],
  slotId: string,
) {
  const reply = visit.response;
  return (
    !reply ||
    reply.kind === 'automatic' ||
    (reply.kind === 'accepted' &&
      reply.slotId === slotId &&
      !!reservationReply(source, visit))
  );
}

export function reservationNeedsReview(source: EvidenceSource, effect: Effect) {
  if (effect.operation !== 'reservation' && effect.operation !== 'note') return;
  const { request, calendar, status, replyId } = effect.payload as {
    request?: string;
    calendar?: string;
    status?: string;
    replyId?: string;
  };
  if (!request) return;
  for (const visit of source.visits ?? []) {
    const reply = visit.response;
    if (
      visit.request !== request ||
      (calendar !== undefined && visit.calendar !== calendar) ||
      !reply ||
      reply.kind === 'automatic'
    )
      continue;
    if (!reservationReply(source, visit))
      return { id: request, reason: 'source' as const };
    if (
      reply.kind === 'accepted' &&
      visit.slots.some((slot) => slot.id === reply.slotId) &&
      (effect.operation === 'note' ||
        ((status === 'released' || status === 'confirmed') &&
          replyId === reply.messageId))
    )
      continue;
    if (
      reply.kind === 'declined' &&
      effect.operation === 'reservation' &&
      status === 'released' &&
      replyId === reply.messageId
    )
      continue;
    return { id: request, reason: 'reply' as const };
  }
}
