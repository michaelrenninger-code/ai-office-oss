import { z } from 'zod';
import { localInstants } from './office-fall-time.js';
import { validScheduleZone } from './office-schedule.js';

const id = z.string().trim().min(1).max(140);
export const offerFacts = z.strictObject({
  documentId: id,
  threadId: id,
  messageId: id,
  amountCents: z.int().nonnegative(),
  currency: z.literal('EUR'),
  date: z.iso.date(),
  observedDay: z.iso.date(),
  zone: id.refine(validScheduleZone),
  replies: z
    .array(
      z.strictObject({
        threadId: id,
        inReplyTo: id.optional(),
        day: z.iso.date(),
        kind: z.enum(['automatic', 'answer', 'unclear']),
      }),
    )
    .max(500),
});
export type OfferFacts = z.infer<typeof offerFacts>;
export function offerSample(minimum?: number): OfferFacts | undefined {
  if (minimum === undefined) return;
  return {
    documentId: 'Angebot A-9',
    threadId: 'T-9',
    messageId: 'M-9',
    date: '2026-03-20',
    observedDay: '2040-01-01',
    zone: 'Europe/Berlin',
    amountCents: minimum,
    currency: 'EUR',
    replies: [],
  };
}
export function checkOffer(
  s: { wait: number; offerMinimumCents?: number; time: string },
  offer?: OfferFacts,
) {
  if (!offer || s.offerMinimumCents === undefined)
    return { review: 'Angebotsdaten fehlen.' };
  if (offer.amountCents < s.offerMinimumCents)
    return { ignored: 'Angebotsbetrag unter der Mindestgrenze.' };
  const target = new Date(Date.parse(offer.date) + 86400000 * s.wait)
    .toISOString()
    .slice(0, 10);
  const times = localInstants(target, s.time, offer.zone);
  if (times.length !== 1) return { review: 'Fälligkeit nicht eindeutig.' };
  const dueAt = times[0];
  let unclear = false;
  for (const r of offer.replies) {
    if (r.kind === 'automatic' || r.day > offer.observedDay) continue;
    const thread = r.threadId === offer.threadId;
    const direct = r.inReplyTo === offer.messageId;
    if (!thread && !direct) continue;
    if (thread && direct && r.kind === 'answer' && r.day >= offer.date)
      return { dueAt, ignored: 'Fachliche Antwort eingegangen.' };
    unclear = true;
  }
  if (unclear) return { dueAt, review: 'Antwortzuordnung prüfen.' };
  if (offer.observedDay < target)
    return { dueAt, ignored: 'Angebotsfrist noch offen.' };
  return { dueAt };
}
