import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { digest, profile } from './c-profile.js';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import {
  readOfficeBEvent,
  stillMissingOfficeBReply,
} from './office-b-events.js';
import { assignedOfficeMessage } from './office-b-profile.js';
import { jsonValue } from './values.js';

const ref = officeRun.shape.runId;
const observed = z.strictObject({
  accountId: ref,
  threadId: ref,
  eventId: ref,
  // Supplied only after checking the sender against the current contact.
  verifiedContactId: ref.nullable(),
});
const snapshot = z
  .strictObject({
    scope: z.literal('synthetic'),
    complete: z.literal(true),
    threadId: ref,
    contactId: ref,
    dueAt: z.number().int().nonnegative(),
    entries: z.array(observed).max(1000),
  })
  .refine(
    ({ entries }) =>
      new Set(
        entries.map(({ accountId, eventId }) =>
          JSON.stringify([accountId, eventId]),
        ),
      ).size === entries.length,
  );

type ReplyState = 'missing' | 'received' | 'uncertain';
const selection = z.object({ contactId: ref.optional() });

// The trusted source adapter passes a complete, current thread readback to
// this check within the authorized test transaction. The target receives
// only the state, including when a potential reply has no visible assignment.
export async function inspectOfficeBFollowReply(
  q: QueryAdapter,
  input: OfficeRun,
  evidence: unknown,
  now: number,
): Promise<ReplyState> {
  const run = officeRun.parse(input);
  const { binding, event: key } = run;
  const event = await readOfficeBEvent(q, binding.mandateId, key);
  const thread = snapshot.safeParse(evidence).data;
  if (
    !event ||
    event.source !== 'missingReply' ||
    event.origin !== 'synthetic' ||
    !thread ||
    !Number.isSafeInteger(now) ||
    !stillMissingOfficeBReply(event, { ...thread, lastReplyAt: null }, now)
  )
    return 'uncertain';

  const row = await q
    .selectFrom('officeProfileBindings')
    .select('config')
    .where('id', '=', binding.profileId)
    .where('ownerId', '=', binding.actorId)
    .where('scope', '=', binding.mandateId)
    .executeTakeFirst();
  const currentProfile = profile.safeParse(jsonValue(row?.config)).data;
  if (
    !currentProfile ||
    currentProfile.draft ||
    currentProfile.id !== binding.profileId ||
    currentProfile.scope !== binding.mandateId ||
    !currentProfile.accounts.includes(event.accountId) ||
    !currentProfile.contacts.includes(event.contactId)
  )
    return 'uncertain';

  const transfer = await q
    .selectFrom('officeProfileTransferPlans')
    .select('excludedAccounts')
    .where('profileId', '=', binding.profileId)
    .where('ownerId', '=', binding.actorId)
    .executeTakeFirst();
  if (transfer) {
    const excluded = z
      .array(ref)
      .safeParse(jsonValue(transfer.excludedAccounts)).data;
    if (!excluded || excluded.includes(event.accountId)) return 'uncertain';
  }

  let unresolved = false;
  for (const candidate of thread.entries) {
    // A mail in another account or thread is irrelevant. Mere similarity
    // of a sender name, domain or subject is not a potential reply.
    if (
      candidate.accountId !== event.accountId ||
      candidate.threadId !== event.threadId
    )
      continue;

    const mailKey = {
      source: 'mail',
      accountId: event.accountId,
      eventId: candidate.eventId,
    };
    const mail = await readOfficeBEvent(q, binding.mandateId, mailKey);
    if (
      !mail ||
      mail.source !== 'mail' ||
      mail.origin !== 'synthetic' ||
      mail.occurredAt > now
    ) {
      unresolved = true;
      continue;
    }
    if (mail.occurredAt < event.requestedAt) continue;

    const assignment = await assignedOfficeMessage(q, {
      ...run,
      event: mailKey,
    });
    if (!assignment || assignment.at > now || !candidate.verifiedContactId) {
      unresolved = true;
      continue;
    }
    const selected = await q
      .selectFrom('officeMessageTargets')
      .select('selection')
      .where(
        'id',
        '=',
        digest(binding.actorId, event.accountId, candidate.eventId),
      )
      .where('profileId', '=', binding.profileId)
      .where('revision', '=', assignment.assignmentRevision)
      .where('operationId', '=', assignment.operationId)
      .executeTakeFirst();
    const contact = selection.safeParse(jsonValue(selected?.selection)).data
      ?.contactId;
    if (contact !== candidate.verifiedContactId) {
      unresolved = true;
      continue;
    }
    if (contact === event.contactId) return 'received';
    // The verified sender and corrected C2 selection point elsewhere.
  }
  return unresolved ? 'uncertain' : 'missing';
}
