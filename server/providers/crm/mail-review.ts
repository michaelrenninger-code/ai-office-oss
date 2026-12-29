import { reviewSelection } from './mail-review-selection.js';
import { createHash } from 'node:crypto';
import type {
  MailMessageSummary,
  MailService,
  MailOperationContext,
} from '@nocobase/app-plugin-mail/server';
import { z } from 'zod';
import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { profileVisibility } from './office-profile-mandate.js';
import { jsonValue } from './values.js';
import { mailboxPages, mailboxScopes } from './mail-context.js';
import { mailAddress } from './mail-target.js';
import {
  reviewMailHistory,
  type HistoryMessage,
} from './mail-history-review.js';
import { CrmError } from './schema.js';

const individual = z.strictObject({
  senderId: z.string().regex(/^[a-f0-9]{32}$/u),
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
});
export const reviewRequest = z
  .strictObject({
    profileId: z.string().min(1).max(160).optional(),
    profileRevision: z.int().positive().optional(),
    individual: individual.optional(),
    accountId: z.string().min(1).max(160),
    expectedUserId: z.string().min(1).max(160),
  })
  .refine(
    ({ profileId, profileRevision }) =>
      profileRevision === undefined || !!profileId,
  );

const reviewProfile = z.object({
  accounts: z.array(z.string()),
  personalOnly: z.literal(true).optional(),
});

export async function reviewProfileRevision(
  q: QueryAdapter,
  actor: Actor,
  id: string,
  accountId: string,
) {
  const known = new Map<string, boolean>();
  const visible = await profileVisibility(q, actor, id, known);
  if (!known.has(id) || !visible(id)) throw new CrmError('forbidden', 403);
  const binding = await q
    .selectFrom('officeProfileBindings')
    .innerJoin(
      'officeProfileData',
      'officeProfileData.profileId',
      'officeProfileBindings.id',
    )
    .select(['officeProfileBindings.config', 'officeProfileData.revision'])
    .where('officeProfileBindings.id', '=', id)
    .where('officeProfileBindings.ownerId', '=', actor.id)
    .where('officeProfileData.ownerId', '=', actor.id)
    .executeTakeFirst();
  const current = reviewProfile.safeParse(jsonValue(binding?.config)).data;
  const revision = Number(binding?.revision);
  if (
    !current?.accounts.includes(accountId) ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  )
    throw new CrmError('forbidden', 403);
  if (current.personalOnly) {
    const delegated = await q
      .selectFrom('officeInboxAccess')
      .select('id')
      .where('ownerId', '=', actor.id)
      .where('accountId', '=', accountId)
      .executeTakeFirst();
    if (delegated) throw new CrmError('forbidden', 403);
  }
  return revision;
}
export const reviewResult = z.strictObject({
  local: z
    .strictObject({
      revision: z.int(),
      proof: z.hash('sha256'),
      eligible: z.int(),
      approved: z.int(),
      hidden: z.array(
        z.strictObject({
          id: z.string(),
          subject: z.string(),
          address: z.string(),
          reason: z.enum(['advertising', 'spam']),
        }),
      ),
    })
    .optional(),
  specialist: z
    .strictObject({
      revision: individual.shape.revision,
      checked: z
        .strictObject({
          senderId: individual.shape.senderId,
          eligible: z.boolean(),
        })
        .optional(),
    })
    .optional(),
  evidenceRevision: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  selection: reviewSelection.nullable().optional(),
  incoming: z.int(),
  sent: z.int(),
  skipped: z.int(),
  months: z.array(
    z.strictObject({ period: z.string(), incoming: z.int(), sent: z.int() }),
  ),
  first: z.string().nullable(),
  last: z.string().nullable(),
  accountId: z.string(),
  address: z.string(),
  key: z.string(),
  rows: z.array(
    z.strictObject({
      id: z.string(),
      address: z.string(),
      count: z.int(),
      sentCount: z.int(),
      first: z.string().nullable(),
      last: z.string().nullable(),
      category: z.enum([
        'spam',
        'advertising',
        'legitimate',
        'unclear',
        'protected',
      ]),
      confidence: z.enum(['low', 'medium', 'high']),
      reasons: z.array(z.string()),
      candidates: z.int(),
      exceptions: z.int(),
      rule: z.enum(['address', 'message', 'none']),
    }),
  ),
});
export type ReviewResult = z.infer<typeof reviewResult>;
const token = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// An approval is for this exact inbox item, not future mail from the sender.
export function localMailMarker(m: MailMessageSummary) {
  if (
    !m.providerMessageId ||
    !m.receivedAt ||
    !Number.isFinite(Date.parse(m.receivedAt)) ||
    m.hasAttachments ||
    m.starred ||
    m.todo ||
    m.draft ||
    m.scheduledSend ||
    m.cc.length ||
    m.bcc.length ||
    m.to.length !== 1 ||
    (m.contentStatus && m.contentStatus !== 'complete')
  )
    return;
  return token(
    m.id,
    m.providerMessageId,
    m.internetMessageId ?? '',
    mailAddress(m.from?.address),
    mailAddress(m.to[0].address),
    m.subject,
    new Date(m.receivedAt).toISOString(),
  );
}

// Only native, already synchronized summaries. Never request a body, mark a
// message read, schedule a synchronization or contact a model.
export async function inspectMailbox(
  mail: MailService,
  ctx: MailOperationContext,
  accountId: string,
  bindEvidence = false,
  collect?: (
    messages: HistoryMessage[],
    inbox: Map<string, string>,
    scopeKey: string,
  ) => void,
): Promise<ReviewResult> {
  const scope = (await mailboxScopes(mail, ctx, accountId)).get(accountId);
  if (!scope) throw new CrmError('forbidden', 403);
  const folders = await mail.listFolders(ctx, accountId);
  const kinds = new Map(
    folders
      .filter((f) => f.accountId === accountId)
      .map((f) => [f.providerFolderId ?? f.id, f.type]),
  );
  const messages: HistoryMessage[] = [];
  const inbox = new Map<string, string>();
  const seen = new Map<string, string>();
  const uncertain = new Set<string>();
  let skipped = 0;
  for await (const page of mailboxPages(mail, ctx, scope)) {
    for (const item of page) {
      const from = mailAddress(item.from?.address);
      const types = item.folderIds.map((id) => kinds.get(id));
      const outgoing = types.includes('sent');
      const to = [...item.to, ...item.cc, ...item.bcc]
        .map((a) => mailAddress(a.address))
        .filter(Boolean);
      const time = Date.parse(
        (outgoing ? item.sentAt : item.receivedAt) ??
          item.sentAt ??
          item.receivedAt ??
          '',
      );
      // Pagination may overlap. A changed direction or changed evidence
      // requires a fresh snapshot, never a first-page-wins decision.
      const fingerprint = token(
        from,
        JSON.stringify([
          to,
          types,
          time,
          item.draft,
          !!item.scheduledSend,
          item.subject,
          item.hasAttachments,
        ]),
      );
      if (seen.has(item.id)) {
        if (seen.get(item.id) !== fingerprint)
          throw new CrmError('conflict', 409);
        continue;
      }
      seen.set(item.id, fingerprint);
      if (
        !from ||
        !Number.isFinite(time) ||
        item.draft ||
        item.scheduledSend ||
        types.includes('drafts') ||
        types.includes('trash') ||
        !types.some(Boolean) ||
        outgoing !== scope.own.has(from) ||
        (!outgoing && !to.some((a) => scope.own.has(a)))
      ) {
        // An archived outgoing message may no longer be in Sent. It is
        // insufficient to count a reply but rules out a whole-address rule.
        if (
          !item.draft &&
          !item.scheduledSend &&
          !types.includes('drafts') &&
          (scope.own.has(from) || outgoing)
        ) {
          for (const address of to)
            if (!scope.own.has(address)) uncertain.add(address);
        }
        skipped++;
        continue;
      }
      if (
        collect &&
        !outgoing &&
        types.includes('inbox') &&
        !types.includes('junk')
      ) {
        const mark = localMailMarker(item);
        if (mark) inbox.set(item.id, mark);
      }
      const date = new Date(time).toISOString();
      messages.push({
        id: item.id,
        direction: outgoing ? 'sent' : 'inbound',
        from,
        to: to.filter((a) => !scope.own.has(a)),
        date,
        subject: item.subject,
        hasAttachments: item.hasAttachments,
        spamFlag: types.includes('junk'),
      });
    }
  }
  for (const message of messages)
    if (message.direction === 'inbound' && uncertain.has(message.from))
      message.addressConflict = true;
  const current = (await mailboxScopes(mail, ctx, accountId)).get(accountId);
  if (current?.key !== scope.key || !current.address)
    throw new CrmError('forbidden', 403);
  const account = { id: current.id, address: current.address };
  const key = 'office.mail.review.' + token(ctx.actorId, accountId, scope.key);
  collect?.(messages, inbox, scope.key);
  const preview = senderPreview(messages, account, key, skipped);
  if (!bindEvidence) return preview;
  // Equal aggregate counts do not imply equal source messages.
  return {
    ...preview,
    evidenceRevision: token(
      key,
      JSON.stringify(
        [...seen].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    ),
  };
}

// Both sources pass normalized UTC timestamps. Only aggregates and opaque
// sender IDs cross the preview boundary.
export function senderPreview(
  messages: readonly HistoryMessage[],
  account: { id: string; address: string },
  key: string,
  skipped: number,
  exceptions: readonly string[] = [],
): ReviewResult {
  const months = new Map<
    number,
    { period: string; incoming: number; sent: number }
  >();
  let sent = 0,
    first: string | null = null,
    last: string | null = null;
  for (const { date, direction } of messages) {
    const outgoing = direction === 'sent';
    const stamp = new Date(date);
    const month = stamp.getUTCFullYear() * 12 + stamp.getUTCMonth();
    const bucket = months.get(month) ?? {
      period: date.split('T')[0].slice(0, -3),
      incoming: 0,
      sent: 0,
    };
    bucket[outgoing ? 'sent' : 'incoming']++;
    months.set(month, bucket);
    if (!first || date < first) first = date;
    if (!last || date > last) last = date;
    if (outgoing) sent++;
  }
  const rows = reviewMailHistory(messages, exceptions).map((row) => ({
    ...row,
    id: token(key, row.address).slice(0, 32),
    candidates: row.candidates.length,
    exceptions: row.exceptions.length,
  }));
  rows.sort(
    (a, b) =>
      b.candidates - a.candidates ||
      b.count - a.count ||
      a.address.localeCompare(b.address),
  );
  // Aggregate empty intervals in constant space even for implausible dates.
  const periods = [];
  let previous: number | undefined;
  const label = (n: number) =>
    String(Math.floor(n / 12)).padStart(4, '0') +
    '-' +
    String(n - Math.floor(n / 12) * 12 + 1).padStart(2, '0');
  for (const [month, bucket] of [...months].sort(([a], [b]) => a - b)) {
    if (previous !== undefined && month > previous + 1) {
      periods.push({
        period:
          month === previous + 2
            ? label(previous + 1)
            : label(previous + 1) + ' – ' + label(month - 1),
        incoming: 0,
        sent: 0,
      });
    }
    periods.push(bucket);
    previous = month;
  }
  return {
    months: periods.reverse(),
    accountId: account.id,
    address: account.address,
    key,
    incoming: messages.length - sent,
    sent,
    skipped,
    first,
    last,
    rows,
  };
}
