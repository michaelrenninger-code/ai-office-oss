import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CrmError } from './schema.js';
import { z } from 'zod';
import type { ReviewResult } from './mail-review.js';
import { mailAddress } from './mail-target.js';

type Row = ReviewResult['rows'][number];
function eligible(row: Row) {
  return (
    row.rule === 'address' &&
    (row.category === 'spam' || row.category === 'advertising') &&
    row.confidence !== 'low' &&
    row.sentCount === 0 &&
    row.exceptions === 0 &&
    row.candidates >= 2 &&
    row.candidates === row.count &&
    row.reasons.length > 0 &&
    row.reasons.every((reason) =>
      ['spamFlag', 'spamPattern', 'marketing', 'list'].includes(reason),
    )
  );
}

// Server-only, in-memory review. The caller supplies the currently authorized
// personal preview on each read, never a request body or a saved agent reply.
// Replacing an export (including a re-upload) invalidates all pending cases.
export function prepareSenderCase(
  accountId: string,
  senderId: string,
  current: () => ReviewResult | undefined,
) {
  function read() {
    const preview = current();
    if (
      !preview ||
      !accountId ||
      preview.accountId !== accountId ||
      !preview.key ||
      !senderId
    )
      return;
    const matches = preview.rows.filter((row) => row.id === senderId);
    if (matches.length !== 1) return;
    const row = matches[0];
    if (
      !row.address ||
      mailAddress(row.address) !== row.address ||
      preview.rows.some(
        (other) => other !== row && mailAddress(other.address) === row.address,
      )
    )
      return;
    return {
      accountId: preview.accountId,
      ownerAddress: preview.address,
      key: preview.key,
      row,
      spamFeedback: preview.selection?.[senderId] === 'spam' && eligible(row),
      kept: preview.selection?.[senderId] === 'keep',
    };
  }
  const initial = read();
  if (!initial) return;
  const snapshot = structuredClone(initial);
  const { row, kept } = snapshot;
  const reference = randomUUID();
  const evidence = [
    'Eingänge ' + row.count,
    'Gesendet ' + row.sentCount,
    'Treffer ' + row.candidates,
    'Geschützt ' + row.exceptions,
    'Persönliche Ausnahme ' +
      (kept || row.reasons.includes('manual') ? 'ja' : 'nein'),
    ...(snapshot.spamFeedback
      ? ['Persönliche Einschätzung Spam (keine Freigabe)']
      : []),
    'Hinweise ' + row.reasons.join(', '),
  ].join(' · ');
  const identity = 'Absenderkennung ' + reference;
  const result = z.strictObject({
    category: z.literal('ADRESSVORSCHLAG'),
    evidence: z.literal(evidence),
    values: z.tuple([
      z.strictObject({
        field: z.literal('Absenderkennung'),
        value: z.literal(reference),
        quote: z.literal(identity),
      }),
      z.strictObject({
        field: z.literal('Beleglage'),
        value: z.literal(evidence),
        quote: z.literal(evidence),
      }),
    ]),
  });
  return {
    reference,
    evidence,
    source: identity + '. Beleglage ' + evidence,
    // Only the structured comparison step may narrow a server proposal.
    // The final narrative never authorizes a decision or a provider action.
    forPersonalReview(comparison: unknown) {
      if (
        kept ||
        !eligible(row) ||
        !result.safeParse(comparison).success ||
        !isDeepStrictEqual(snapshot, read())
      )
        return;
      return { accountId, senderId };
    },
  };
}

// Only a server-installed, read-only comparison can enable this path. Never
// accept the comparison, a preview, or an account binding from the client.
export type SenderComparison = (
  brief: Readonly<
    Pick<
      NonNullable<ReturnType<typeof prepareSenderCase>>,
      'reference' | 'evidence' | 'source'
    >
  >,
  signal: AbortSignal,
) => Promise<unknown>;
// Incoming-only access cannot establish whether the user already replied.
// Require explicit access to all four inputs before reading any summary.
// This interface has no body, attachment download, preference or write port.
export type SenderReviewPort = {
  access: (
    actorId: string,
    sessionId: string,
  ) => Promise<
    | {
        actorId: string;
        profileId: string;
        accountId: string;
        revision: string;
        incoming: boolean;
        sent: boolean;
        attachmentIndicators: boolean;
        derivedEvidence: boolean;
      }
    | undefined
  >;
};
export async function senderReadScope(
  port: SenderReviewPort,
  actorId: string,
  sessionId: string,
  profileId: string | undefined,
  accountId: string,
) {
  const grant = await port.access(actorId, sessionId);
  if (
    !profileId ||
    !grant ||
    grant.actorId !== actorId ||
    grant.profileId !== profileId ||
    grant.accountId !== accountId ||
    !grant.revision ||
    grant.incoming !== true ||
    grant.sent !== true ||
    grant.attachmentIndicators !== true ||
    grant.derivedEvidence !== true
  )
    throw new CrmError('forbidden', 403);
  return createHash('sha256')
    .update(
      JSON.stringify([
        actorId,
        sessionId,
        profileId,
        accountId,
        grant.revision,
      ]),
    )
    .digest('hex');
}
export async function inspectSenderCase(
  scope: string,
  first: ReviewResult,
  individual: { senderId: string; revision: string } | undefined,
  compare: SenderComparison,
  refresh: () => Promise<ReviewResult>,
  signal: AbortSignal,
): Promise<ReviewResult | undefined> {
  const stamp = (preview: ReviewResult) =>
    createHash('sha256')
      .update(JSON.stringify([scope, preview]))
      .digest('hex');
  const revision = stamp(first);
  if (!individual) return { ...first, specialist: { revision } };
  if (individual.revision !== revision || signal.aborted) return;
  const { senderId } = individual;
  let current = first;
  const pending = prepareSenderCase(first.accountId, senderId, () => current);
  if (!pending) return;
  const { reference, evidence, source } = pending;
  const comparison = await compare({ reference, evidence, source }, signal);
  if (signal.aborted) return;
  current = await refresh();
  if (signal.aborted || stamp(current) !== revision) return;
  const accepted = pending.forPersonalReview(comparison);
  const eligible =
    accepted?.accountId === current.accountId && accepted.senderId === senderId;
  return {
    ...current,
    specialist: { revision, checked: { senderId, eligible } },
  };
}
