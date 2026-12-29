import { createHash } from 'node:crypto';
import type {
  BoundDraftSource,
  DraftSourceCheck,
} from './mail-draft-source.js';
import type { MailMessage } from '@nocobase/app-plugin-mail/server';
import type { QueryAdapter } from '@nocobase/db';

export const unknownDraftReceipt = {
  code: 'mailFailed',
  delivery: 'unknown',
} as const;

export const planDraftKey = (row: { planId: string; id: string }) =>
  'crm-plan:' + row.planId + ':' + row.id;

interface DraftMail {
  senderStamp?: string;
  recipientStamp?: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  source?: DraftSourceCheck;
}

export type DraftOriginal = { entity: string; id: string; updatedAt: string };

export function draftHandoffStamp(
  actorId: string,
  key: string,
  mail: DraftMail,
  original: DraftOriginal | null,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'crm-plan-draft-handoff-v1',
        actorId,
        key,
        mail.senderStamp,
        mail.recipientStamp,
        mail.from,
        mail.to,
        mail.cc,
        mail.subject,
        mail.text,
        original ? [original.entity, original.id, original.updatedAt] : null,
        ...(mail.source
          ? [mail.source.kind, mail.source.messageId, mail.source.stamp]
          : []),
      ]),
    )
    .digest('hex');
}

/** Use the native account/provider key, unique in Mail's storage. The candidate
 * must still be read through the actor's Mail service before showing anything. */
export async function planDraftCandidate(
  query: QueryAdapter,
  accountId: string,
  key: string,
) {
  const row = await query
    .selectFrom('mailMessages')
    .select('id')
    .where('accountId', '=', accountId)
    .where('providerMessageId', '=', 'local-draft:' + key)
    .executeTakeFirst();
  return typeof row?.id === 'string' && row.id ? row.id : undefined;
}

export function matchesPlanDraft(
  draft: MailMessage | undefined,
  candidate: {
    id: string;
    accountId: string;
    displayName?: string;
    key: string;
  },
  approved: DraftMail,
  source?: BoundDraftSource,
): draft is MailMessage {
  const matches = (
    addresses: readonly { address: string; name?: string }[],
    expected: string[],
  ) =>
    addresses.length === expected.length &&
    addresses.every(
      (address, index) => !address.name && address.address === expected[index],
    );
  return (
    !!draft &&
    draft.id === candidate.id &&
    draft.accountId === candidate.accountId &&
    draft.providerMessageId === 'local-draft:' + candidate.key &&
    draft.draft &&
    draft.draftRevision === 1 &&
    !draft.draftConflict &&
    !draft.scheduledSend &&
    (draft.draftSource?.replyToMessageId ?? undefined) ===
      (source?.check.kind === 'reply' ? source.check.messageId : undefined) &&
    (draft.draftSource?.forwardOfMessageId ?? undefined) ===
      (source?.check.kind === 'forward' ? source.check.messageId : undefined) &&
    (draft.inReplyTo ?? undefined) === source?.inReplyTo &&
    draft.references.length === (source?.references.length ?? 0) &&
    draft.references.every(
      (reference, index) => reference === source?.references[index],
    ) &&
    !draft.attachments.length &&
    !draft.bcc.length &&
    draft.from?.address === approved.from &&
    (draft.from.name || undefined) === (candidate.displayName || undefined) &&
    matches(draft.to, approved.to) &&
    matches(draft.cc, approved.cc) &&
    draft.subject === approved.subject &&
    draft.text === approved.text &&
    !draft.html
  );
}
