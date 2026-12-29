import type { QueryAdapter, Row } from '@nocobase/db';
import { z } from 'zod';
import { campaignForExactOriginal } from './office-campaign.js';
import type { CampaignContext } from './office-campaign-project.js';
import { mailAddress } from './mail-target.js';
import {
  evidenceLines,
  mailInternetId,
} from './office-original-mail-evidence.js';
import {
  mailAutomaticReply,
  sentParent,
} from './office-original-mail-replies.js';
import { matchesCampaignOriginalProof } from './office-return-mail.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const addresses = z.array(z.object({ address: z.string() }));
const envelope = z.object({
  to: addresses.length(1),
  cc: addresses.length(0),
  bcc: addresses.length(0),
});
const references = z.array(z.string()).max(100);
const deliveryAgent = /^(?:mailer-daemon|postmaster)@/iu;
const recipientField = /^Final-Recipient:[ \t]*/iu;
const originalRecipientField = /^Original-Recipient:[ \t]*/iu;
const originalMessageField = /^Original-Message-ID:[ \t]*/iu;
const actionField = /^Action:[ \t]*/iu;
const statusField = /^Status:[ \t]*/iu;
const rfcRecipient = /^rfc822\s*;\s*([^<>\s;]+)$/iu;

type CampaignOrigin = {
  address: string;
  recipient: string;
  parent: string;
  mailSignal?: 'away' | 'permanentFailure';
};

function valuesOf(lines: string[], label: RegExp) {
  return lines
    .filter((line) => label.test(line))
    .map((line) => line.replace(label, ''));
}

// A server DSN is an origin hint only. The synchronized mailbox does not
// preserve an authenticated transport envelope or raw MIME report.
function failureRecipient(lines: string[], parent: string) {
  const final = valuesOf(lines, recipientField);
  const original = valuesOf(lines, originalRecipientField);
  const anchor = valuesOf(lines, originalMessageField);
  const action = valuesOf(lines, actionField);
  const status = valuesOf(lines, statusField);
  if (
    final.length !== 1 ||
    original.length > 1 ||
    anchor.length > 1 ||
    action.length !== 1 ||
    action[0].toLowerCase() !== 'failed' ||
    status.length !== 1 ||
    !/^5\.\d{1,3}\.\d{1,3}$/u.test(status[0]) ||
    (anchor.length === 1 && mailInternetId(anchor[0]) !== parent)
  )
    return;
  const address = mailAddress(rfcRecipient.exec(final[0])?.[1]);
  if (
    address &&
    (!original.length ||
      mailAddress(rfcRecipient.exec(original[0])?.[1]) === address)
  )
    return address;
}

export function campaignMailOrigin(
  row: Row,
  sender: string,
  body: string | undefined,
): CampaignOrigin | undefined {
  if (typeof row.subject !== 'string') return;
  const parent = mailInternetId(row.inReplyTo);
  const matched = references.safeParse(jsonValue(row.references)).data;
  const target = envelope.safeParse(jsonValue(row.recipients)).data;
  const replyTo = addresses.safeParse(jsonValue(row.replyTo)).data;
  const recipient = mailAddress(target?.to[0]?.address);
  if (
    !body ||
    !parent ||
    !recipient ||
    !matched ||
    !replyTo ||
    (matched.length > 0 &&
      (matched.some((id) => !mailInternetId(id)) ||
        mailInternetId(matched.at(-1)) !== parent)) ||
    replyTo.length > 1 ||
    (replyTo.length && mailAddress(replyTo[0].address) !== sender)
  )
    return;
  const lines = evidenceLines(body).filter(Boolean);
  if (deliveryAgent.test(sender)) {
    const address = failureRecipient(lines, parent);
    if (address)
      return { address, recipient, parent, mailSignal: 'permanentFailure' };
    return;
  }
  // DSN fields copied into a personal-looking message cannot prove a personal reply.
  if (
    lines.some(
      (line) =>
        recipientField.test(line) ||
        (actionField.test(line) && /\bfailed\b/iu.test(line)),
    )
  )
    return;
  const mailSignal = mailAutomaticReply(row.subject, lines[0])
    ? 'away'
    : undefined;
  return { address: sender, recipient, parent, mailSignal };
}

export async function campaignReplyEvidence(
  q: QueryAdapter,
  owner: string,
  source: { accountId: string; messageId: string },
  row: Row,
  origin: CampaignOrigin,
  contact: { companyId: string; contactId: string; revision: string },
  context?: CampaignContext,
) {
  // An absence notice cannot enter the personal-response confirmation path.
  if (origin.mailSignal === 'away') return;
  if (
    typeof row.receivedAt !== 'string' ||
    typeof row.internetMessageId !== 'string'
  )
    return;
  const received = Date.parse(row.receivedAt);
  if (!Number.isFinite(received) || received > Date.now()) return;
  const mailboxId = mailInternetId(row.internetMessageId);
  if (!mailboxId) return;
  const { accountId, messageId } = source;
  const matches = await q
    .selectFrom('mailMessages')
    .select('id')
    .where('accountId', '=', accountId)
    .where('draft', '=', false)
    .where('internetMessageId', 'in', [mailboxId, `<${mailboxId}>`])
    .limit(2)
    .execute();
  if (matches.length !== 1 || matches[0]?.id !== messageId) return;
  const parent = await sentParent(
    q,
    owner,
    accountId,
    origin.address,
    received,
    origin.parent,
  );
  if (!parent || parent.id === messageId || parent.sender !== origin.recipient)
    return;
  try {
    const campaign = await campaignForExactOriginal(
      q,
      owner,
      {
        accountId,
        originalId: parent.id,
        ...contact,
      },
      context,
    );
    if (
      !campaign ||
      campaign.target.address !== origin.address ||
      Date.parse(campaign.target.dueAt) !== parent.sentAt ||
      !(await matchesCampaignOriginalProof(
        q,
        owner,
        accountId,
        parent.id,
        parent,
      )) ||
      (await campaign.guard(q, false)) !== 'active'
    )
      return;
    const parties = {
      accountId,
      contactId: contact.contactId,
      campaignId: campaign.target.source.campaign,
      ...(context?.projectId ? { projectId: context.projectId } : {}),
    };
    return {
      fields: {
        ...parties,
        replies: [
          { ...parties, messageId, confirmed: false, kind: 'ambiguous' },
        ],
      },
      refs: [messageId, parent.id],
      version: [campaign.revision, contact.revision, parent, mailboxId, origin],
    };
  } catch (error) {
    if (!(error instanceof CrmError && [403, 404].includes(error.status)))
      throw error;
  }
}
