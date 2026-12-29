import { createHash } from 'node:crypto';
import { briefing, reviewKey, series } from './office-fall-process.js';
import { reviewPolicy } from './office-fall-policy.js';

function hash(value: string) {
  return createHash('sha256')
    .update(JSON.stringify([value]))
    .digest('hex');
}
export type Packet = {
  fields: Parameters<typeof briefing>[0];
  selected: string[];
  recipient: string;
  sender: string;
  version: string;
  id: string;
};
export function packetReview(p: Packet) {
  const fields = briefing(p.fields, p.selected, true, true)!;
  const draft = {
    id: p.id,
    version: p.version,
    sender: p.sender,
    recipient: p.recipient,
    attachments: fields
      .filter((f) => f.kind === 'attachment')
      .map((f) => f.value),
    body: JSON.stringify(fields),
  };
  return { draft, stamp: hash(reviewKey(draft)) };
}
export function prepareSeries(
  packets: Packet[],
  config: Omit<Parameters<typeof series>[0], 'approved'>,
  reviews: { id: string; stamp: string; person: string }[],
  policy: Parameters<typeof reviewPolicy>,
) {
  const decision = reviewPolicy(...policy);
  if (!decision || !config.testRecipient.match(/^[^\s,;@]+@[^\s,;@]+$/))
    return [];
  const candidates = packets
    .map(packetReview)
    .filter(({ draft, stamp }) =>
      reviews.some(
        (r) =>
          r.id === draft.id &&
          r.stamp === stamp &&
          r.person &&
          r.person !== policy[1].actor &&
          !policy[1].agents.includes(r.person) &&
          policy[1].people.includes(r.person) &&
          (!decision.required || decision.person === r.person),
      ),
    );
  const drafts = candidates.map((x) => x.draft);
  return series({ ...config, approved: drafts.map(reviewKey) }, drafts).map(
    (x) => ({
      id: x.id,
      to: x.to,
      from: x.sender,
      preview: candidates.find((c) => reviewKey(c.draft) === x.key)!.draft,
    }),
  );
}
