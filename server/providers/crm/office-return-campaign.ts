import {
  isUniqueConstraintViolation,
  type ExpressionBuilder,
  type QueryAdapter,
} from '@nocobase/db';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { mailAddress } from './mail-target.js';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import { validDay, localInstants } from './office-fall-time.js';
import { returnKey } from './office-return.js';
import {
  campaignStages,
  type CampaignCompanyEvidence,
  type CampaignOutcomeReport,
  type CampaignStage,
  type CampaignStageProof,
} from './office-return-campaign-report.js';
import {
  campaignAccount,
  campaignMail,
  campaignReplySource,
  matchesCampaignOriginalProof,
} from './office-return-mail.js';
import {
  campaignAbsences,
  campaignRecipient,
  campaignSuppression,
  hasCampaignOriginalReceipt,
  markCampaignOriginalReceipt,
  markCampaignAbsence,
  persistCampaignSuppression,
  returnDigest,
  updateCampaignRecipient,
} from './office-return-store.js';
import { recipientStamp } from './plans/mail-recipients.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

const key = z.string().trim().min(1).max(255);
const targetSchema = z.strictObject({
  source: z.strictObject({
    office: key,
    account: key,
    campaign: key,
    project: z.uuid().optional(),
    company: key,
    site: key,
    contact: key,
    tracking: key,
    original: key,
  }),
  step: key,
  address: z.string().transform(mailAddress).pipe(z.string().min(1)),
  dueAt: z.iso.datetime(),
  // Supplied by the stored campaign policy, in 24-hour intervals.
  gapDays: z.number().int().min(1).max(366),
  zone: key,
  retry: z
    .strictObject({
      delayHours: z.number().int().min(1).max(168),
      expiresHours: z.number().int().min(2).max(720),
    })
    .refine((rule) => rule.expiresHours > rule.delayHours),
});
export type CampaignReturnTarget = z.input<typeof targetSchema>;

export const campaignFeedback = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('away'),
    returnOn: z.string().refine(validDay),
  }),
  z.strictObject({
    kind: z.enum([
      'personalReply',
      'optOut',
      'permanentFailure',
      'temporaryFailure',
      'employerChange',
      'ambiguous',
      'delivered',
      'interest',
      'inquiry',
    ]),
  }),
]);
const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('preview') }),
  z.strictObject({ type: z.literal('receipt') }),
  z.strictObject({
    type: z.literal('handoff'),
    approval: z.string().regex(/^[0-9a-f]{64}$/u),
  }),
  z.strictObject({
    type: z.literal('feedback'),
    messageId: key,
    response: campaignFeedback,
  }),
]);
export type CampaignReturnCommand = z.input<typeof commandSchema>;
export type CampaignReturnEvidence = NonNullable<
  Awaited<ReturnType<typeof campaignMail>>
>['replies'][number] & {
  kind?: z.output<typeof campaignFeedback>['kind'];
  verified?: boolean;
};

const receiptSchema = z.strictObject({
  actor: key,
  key,
  approval: key,
  target: key,
  original: key,
  at: z.number(),
  gap: z.number(),
});
const entrySchema = z.strictObject({
  feedback: z.array(
    z.strictObject({
      id: key,
      anchor: key,
      campaignEvent: key.optional(),
      sourceRevision: z
        .string()
        .regex(/^[a-f0-9]{64}$/u)
        .optional(),
      addressKey: key,
      relationship: key.optional(),
      returnAt: z.number().nullable().optional(),
      at: z.number(),
      response: campaignFeedback,
    }),
  ),
  receipts: z.array(receiptSchema),
});
// A legacy or envelope-only response can still stop outreach. Only a
// complete, authorized message can attest to the reviewed body.
async function replyRevision(
  query: QueryAdapter,
  accountId: string,
  id: string,
) {
  try {
    return (await campaignReplySource(query, accountId, id)).revision;
  } catch (error) {
    if (error instanceof CrmError && error.status === 409) return;
    throw error;
  }
}

const dayMs = 86_400_000;
const hourMs = 3_600_000;

function result(
  state: 'review' | 'blocked' | 'paused' | 'wait',
  reason: string,
  until?: number,
) {
  return {
    state,
    reason,
    ...(until === undefined ? {} : { until: new Date(until).toISOString() }),
  };
}

function returnInstant(day: string, zone: string) {
  const returns = localInstants(day, '00:00', zone);
  return returns.length === 1 ? Date.parse(returns[0]) : null;
}

async function currentRelationship(
  service: CrmService,
  actor: Actor,
  query: QueryAdapter,
  target: z.output<typeof targetSchema>,
) {
  const relation = await service.get(
    actor,
    'contacts',
    target.source.contact,
    query,
  );
  if (
    !['companyId', 'email', 'employed'].every((key) =>
      Object.hasOwn(relation, key),
    )
  )
    throw new CrmError('forbidden', 403);
  return (
    relation.companyId === target.source.company &&
    mailAddress(relation.email) === target.address &&
    (relation.employed === true || relation.employed === 1)
  );
}

const party = z.object({ address: z.string().transform(mailAddress) });
const envelope = z.object({
  to: z.array(party),
  cc: z.array(party),
  bcc: z.array(party),
});
const normalizedMessageId = (value: unknown) =>
  toText(value)
    .trim()
    .replace(/^<([^<>]+)>$/u, '$1');

function campaignAccounts(query: QueryAdapter, actor: string) {
  return query
    .selectFrom('mailAccounts')
    .where('userId', '=', actor)
    .where('status', '=', 'active');
}

async function lockCampaignMailAccounts(
  query: QueryAdapter,
  actor: string,
  account: string,
  handoff: boolean,
) {
  // Native sync writes lock their account. Take the owned locks in a stable
  // order before checking parallel mail, including the selected account.
  const accounts = handoff
    ? (
        await campaignAccounts(query, actor)
          .select('id')
          .orderBy('id')
          .execute()
      ).map(({ id }) => toText(id))
    : [account];
  if (!accounts.includes(account)) throw new CrmError('notFound', 404);
  for (const id of accounts)
    await query
      .updateTable('mailAccounts')
      .set({ id })
      .where('id', '=', id)
      .where('userId', '=', actor)
      .where('status', '=', 'active')
      .execute();
}

async function relationshipMail(
  query: QueryAdapter,
  actor: string,
  address: string,
  originalAt: number,
  replySince: number,
  now: number,
  handled: ReadonlySet<string>,
) {
  const accounts = campaignAccounts(query, actor);
  const own = new Map<string, Set<string>>();
  for (const row of await accounts.select(['id', 'address']).execute())
    own.set(toText(row.id), new Set([mailAddress(row.address)]));
  const mailboxes = (eb: ExpressionBuilder) =>
    eb
      .selectFrom('mailAccounts')
      .select('id')
      .where('userId', '=', actor)
      .where('status', '=', 'active');
  const identities = await query
    .selectFrom('mailIdentities')
    .select(['accountId', 'address'])
    .where((eb) => eb('accountId', 'in', mailboxes(eb)))
    .execute();
  for (const row of identities)
    own.get(toText(row.accountId))?.add(mailAddress(row.address));

  const messages = query
    .selectFrom('mailMessages')
    .where((eb) => eb('accountId', 'in', mailboxes(eb)))
    .where('draft', '=', false);
  const lower = new Date(originalAt).toISOString();
  const upper = new Date(now).toISOString();
  const incomingLower = new Date(replySince).toISOString();
  const incoming = await messages
    .select([
      'id',
      'accountId',
      'sender',
      'recipients',
      'inReplyTo',
      'references',
      'receivedAt',
      'createdAt',
    ])
    .where((eb) =>
      eb.or([
        eb('receivedAt', '>=', incomingLower),
        eb('createdAt', '>=', incomingLower),
      ]),
    )
    .where('receivedAt', 'is not', null)
    .where('createdAt', '<=', upper)
    .execute();
  const candidates = incoming.flatMap((mail) => {
    const id = toText(mail.id);
    if (
      handled.has(id) ||
      party.safeParse(jsonValue(mail.sender)).data?.address !== address
    )
      return [];
    const recipients = envelope.safeParse(jsonValue(mail.recipients)).data?.to;
    const references = jsonValue(mail.references);
    const parent =
      normalizedMessageId(mail.inReplyTo) ||
      (Array.isArray(references) && normalizedMessageId(references.at(-1)));
    if (!parent || !recipients?.length) return [];
    const sentAt = Date.parse(toText(mail.receivedAt));
    const localAt = Date.parse(toText(mail.createdAt));
    const at =
      Number.isFinite(sentAt) && sentAt >= replySince && sentAt <= now
        ? sentAt
        : Math.min(now, Math.max(replySince, localAt || replySince));
    return [{ id, account: toText(mail.accountId), parent, recipients, at }];
  });
  const absences = await campaignAbsences(
    query,
    address,
    candidates.map(({ id }) => id),
  );
  const outstanding = new Map<string, typeof candidates>();
  const reference = (account: string, parent: string) =>
    JSON.stringify([account, parent]);
  for (const candidate of candidates) {
    if (absences.has(candidate.id)) continue;
    const key = reference(candidate.account, candidate.parent);
    const group = outstanding.get(key) ?? [];
    group.push(candidate);
    outstanding.set(key, group);
  }

  const sent = messages
    .select([
      'id',
      'accountId',
      'internetMessageId',
      'sender',
      'recipients',
      'sentAt',
    ])
    .where('sentAt', '<=', upper);
  const recent = await sent.where('sentAt', '>=', lower).execute();
  let unclassified = false;
  let latest = originalAt;
  async function inspect(mail: (typeof recent)[number]) {
    const sender = party.safeParse(jsonValue(mail.sender)).data?.address;
    const recipients = envelope.safeParse(jsonValue(mail.recipients)).data;
    if (!sender || !recipients) return;
    if (
      ![...recipients.to, ...recipients.cc, ...recipients.bcc].some(
        (recipient) => recipient.address === address,
      )
    )
      return;
    const direct =
      recipients.to.length === 1 &&
      recipients.to[0].address === address &&
      !recipients.cc.length &&
      !recipients.bcc.length;
    const sentAt = Date.parse(toText(mail.sentAt));
    if (!Number.isFinite(sentAt)) return;
    const account = toText(mail.accountId);
    const theirMailbox = own.get(account);
    if (!theirMailbox) return;
    const anchor = normalizedMessageId(mail.internetMessageId);
    if (
      !theirMailbox.has(sender) &&
      !(
        direct &&
        (await matchesCampaignOriginalProof(
          query,
          actor,
          account,
          toText(mail.id),
          { sender, address, anchor, sentAt },
        ))
      )
    )
      return;
    latest = Math.max(latest, sentAt);
    if (!direct) return;
    const replies = outstanding.get(reference(account, anchor));
    if (
      replies?.some(
        ({ at, recipients }) =>
          at >= sentAt &&
          recipients.some(
            ({ address }) => address === sender || theirMailbox.has(address),
          ),
      )
    )
      unclassified = true;
  }
  for (const mail of recent) await inspect(mail);
  // A local response can refer to an older exact outgoing message. Match
  // account and Message-ID independently, even if IDs repeat across accounts.
  const parents = [
    ...new Set(
      candidates
        .filter(({ id }) => !absences.has(id))
        .flatMap(({ parent }) => [parent, '<' + parent + '>']),
    ),
  ];
  for (
    let offset = 0;
    !unclassified && offset < parents.length;
    offset += 400
  ) {
    const earlier = await sent
      .where('sentAt', '<', lower)
      .where('internetMessageId', 'in', parents.slice(offset, offset + 400))
      .execute();
    for (const mail of earlier) await inspect(mail);
  }
  return { latest, unclassified };
}

function campaignWriteConflict(error: unknown): boolean {
  if (isUniqueConstraintViolation(error)) return true;
  if (!(error instanceof Error)) return false;
  return (
    ('code' in error &&
      [
        '40001',
        '40P01',
        'SQLITE_BUSY',
        'SQLITE_BUSY_SNAPSHOT',
        'ER_LOCK_DEADLOCK',
      ].includes(String(error.code))) ||
    isUniqueConstraintViolation(error.cause)
  );
}

// The manual campaign caller supplies the target from its approved, stored
// campaign selection. The command carries no authority to define a campaign.
// This stops at a local continuation receipt. It never schedules or sends mail.
export async function campaignReturn(
  service: CrmService,
  actor: Actor,
  rawTarget: CampaignReturnTarget,
  rawCommand: CampaignReturnCommand,
  now = () => Date.now(),
  selection?: {
    guard(query: QueryAdapter): Promise<'active' | 'stopped' | 'invalid'>;
    earliestOutreach?(query: QueryAdapter): Promise<number>;
    feedbackRevision?: string;
    readOriginal?: {
      id: string;
      receive(value: {
        id: string;
        revision: string;
        text: string;
        truncated: boolean;
      }): void;
    };
    onEvidence?: (evidence: CampaignReturnEvidence[]) => void;
    reviewedFeedback?: (
      query: QueryAdapter,
      actor: Actor,
      evidence: CampaignReturnEvidence,
      replayed: boolean,
    ) => Promise<void>;
  },
) {
  const target = targetSchema.parse(rawTarget);
  const command = commandSchema.parse(rawCommand);
  if (
    actor.origin ||
    actor.via ||
    actor.transaction ||
    (target.source.project && !selection) ||
    process.env.APP_SAMPLE_DATA === 'true'
  )
    throw new CrmError('forbidden', 403);
  const grants = await bindGrants(service.database.query(), actor.id);
  if (!(await actor.scope.can(MAIL_ACCESS.workspace)))
    throw new CrmError('forbidden', 403);

  const historicStop =
    command.type === 'feedback' &&
    ['optOut', 'permanentFailure'].includes(command.response.kind);
  const execute = () =>
    service.mutate(actor, async (prepared, query) => {
      await grants(query);
      const { source, address } = target;
      const stream = returnDigest('office-campaign-return', source.contact);
      const targetVersion = returnDigest(returnKey(source), target);
      const businessKey = returnDigest(
        source.office,
        source.campaign,
        source.company,
        source.site,
        source.contact,
        target.step,
      );
      if (command.type === 'receipt') {
        if ((await selection?.guard(query)) === 'invalid')
          throw new CrmError('conflict', 409);
        await service.get(prepared, 'contacts', source.contact, query);
        await service.get(prepared, 'companies', source.company, query);
        await campaignAccount(query, actor.id, source.account);
        const head = await ledgerHead(query, stream);
        const history = entrySchema.parse(
          head?.entry ?? { feedback: [], receipts: [] },
        );
        const saved = history.receipts.find(
          (row) =>
            row.actor === actor.id &&
            row.key === businessKey &&
            row.target === targetVersion,
        );
        await grants(query);
        return saved
          ? {
              state: 'prepared' as const,
              receipt: saved.approval,
              receiptAt: new Date(saved.at).toISOString(),
              replayed: true,
            }
          : result('review', 'noReceipt');
      }
      const campaignState = await selection?.guard(query);
      if (campaignState === 'invalid') throw new CrmError('conflict', 409);
      if (campaignState === 'stopped' && command.type === 'handoff')
        return result('blocked', 'campaignStopped');
      // Use the CRM record's native update scope for this business decision.
      await service.get(prepared, 'contacts', source.contact, query, 'update');
      await service.get(prepared, 'companies', source.company, query);
      if (command.type !== 'preview') {
        await lockCampaignMailAccounts(
          query,
          actor.id,
          source.account,
          command.type === 'handoff',
        );
        // All campaigns, accounts and operators share one lock per contact.
        await query
          .updateTable('crmContacts')
          .set({ id: source.contact })
          .where('id', '=', source.contact)
          .execute();
      }
      const at = now();
      if (!Number.isFinite(at)) throw new CrmError('invalidInput', 400);
      await campaignAccount(query, actor.id, source.account);
      const recipientState = (await campaignRecipient(
        query,
        address,
        command.type !== 'preview',
      )) ?? { revision: 0 };
      const suppression =
        command.type === 'feedback'
          ? undefined
          : await campaignSuppression(query, source.contact, address);
      if (suppression && command.type === 'handoff')
        return result('blocked', suppression);
      const relation = await currentRelationship(
        service,
        prepared,
        query,
        target,
      );
      // A pinned original may still prove a stop after a change of employer
      // or address. It can never authorize continued outreach.
      if (
        !relation &&
        !(selection && (command.type === 'preview' || historicStop))
      )
        return suppression
          ? result('blocked', suppression)
          : result('review', 'relationshipChanged');

      const mail = await campaignMail(
        query,
        actor.id,
        source.account,
        source.original,
        address,
        at,
        undefined,
        !!selection && (command.type === 'preview' || historicStop),
      );
      if (!mail)
        return suppression
          ? result('blocked', suppression)
          : result(
              'review',
              relation ? 'originalUnclear' : 'relationshipChanged',
            );
      const head = await ledgerHead(query, stream);
      const data = entrySchema.parse(
        head?.entry ?? { feedback: [], receipts: [] },
      );
      const append = (kind: 'feedback' | 'handoff') =>
        appendLedger(query, stream, (head?.revision ?? 0) + 1, kind, data);

      const anchor = returnDigest(source.account, source.original, address);
      const addressKey = returnDigest(address);
      const relationship = returnDigest(
        source.company,
        source.contact,
        address,
      );
      const feedback = data.feedback.filter((item) => item.anchor === anchor);
      let changedProof = false;
      if (command.type !== 'feedback') {
        const reviewed = new Map(feedback.map((item) => [item.id, item]));
        const evidence: CampaignReturnEvidence[] = [];
        for (const reply of mail.replies) {
          const saved = reviewed.get(reply.id);
          const changed =
            saved?.sourceRevision &&
            (!reply.exact ||
              !reply.fromContact ||
              saved.sourceRevision !==
                (await replyRevision(query, source.account, reply.id)));
          if (changed) changedProof = true;
          evidence.push({
            ...reply,
            ...(saved?.sourceRevision &&
            !changed &&
            saved.campaignEvent === returnDigest(returnKey(source))
              ? { verified: true }
              : {}),
            kind: changed ? undefined : saved?.response.kind,
          });
        }
        selection?.onEvidence?.(evidence);
      }
      if (!relation && command.type === 'preview')
        return suppression
          ? result('blocked', suppression)
          : result('review', 'relationshipChanged');
      if (campaignState === 'stopped' && command.type === 'preview')
        return result('blocked', 'campaignStopped');
      if (
        command.type === 'preview' &&
        selection?.readOriginal &&
        !mail.historical
      ) {
        const { id } = selection.readOriginal;
        if (
          !mail.replies.some(
            (item) => item.id === id && item.exact && item.fromContact,
          )
        )
          throw new CrmError('conflict', 409);
        const { row, revision } = await campaignReplySource(
          query,
          source.account,
          id,
        );
        const text = toText(row.text);
        selection.readOriginal.receive({
          id,
          revision,
          text: text.slice(0, 8000),
          truncated: text.length > 8000,
        });
      }
      if (command.type === 'feedback') {
        const { kind } = command.response;
        const prior = feedback.find((item) => item.id === command.messageId);
        const replayed =
          !!prior && isDeepStrictEqual(prior.response, command.response);
        const reply = mail.replies.find(
          (item) => item.id === command.messageId,
        );
        const sourceRevision =
          reply?.exact && reply.fromContact
            ? await replyRevision(query, source.account, reply.id)
            : undefined;
        if (
          selection?.feedbackRevision &&
          sourceRevision !== selection.feedbackRevision
        )
          throw new CrmError('conflict', 409);
        const renew =
          !!prior &&
          replayed &&
          !!sourceRevision &&
          prior.sourceRevision !== sourceRevision;
        if (replayed && !renew && !selection?.reviewedFeedback)
          return { state: 'recorded' as const, kind, replayed: true };
        // A clarification can replace an unresolved decision once there is
        // exact evidence for the newly confirmed classification.
        if (
          prior &&
          !replayed &&
          prior.response.kind !== 'ambiguous' &&
          kind !== 'optOut' &&
          !(
            kind === 'permanentFailure' &&
            prior.response.kind === 'temporaryFailure'
          )
        )
          throw new CrmError('conflict', 409);
        const failure =
          kind === 'temporaryFailure' ||
          kind === 'permanentFailure' ||
          kind === 'delivered';
        if (
          !reply ||
          (!reply.exact && kind !== 'ambiguous') ||
          (!reply.fromContact && !failure)
        )
          throw new CrmError('conflict', 409);
        if (selection?.reviewedFeedback) {
          await selection.reviewedFeedback(query, prepared, reply, replayed);
        }
        if (replayed && prior) {
          if (renew) {
            // Confirmation changed, not the action. Keep the prior ledger
            // revision and avoid a second suppression, absence or counter.
            prior.sourceRevision = sourceRevision;
            prior.at = reply.at;
            await grants(query);
            await append('feedback');
          }
          return { state: 'recorded' as const, kind, replayed: true };
        }
        if (kind === 'optOut' || kind === 'permanentFailure')
          await persistCampaignSuppression(
            query,
            kind,
            source.contact,
            address,
            new Date(at).toISOString(),
          );
        if (command.response.kind === 'away') {
          const returns = localInstants(
            command.response.returnOn,
            '00:00',
            target.zone,
          );
          if (returns.length !== 1) throw new CrmError('invalidInput', 400);
          recipientState.awayUntil = Math.max(
            recipientState.awayUntil ?? 0,
            Date.parse(returns[0]),
          );
          await markCampaignAbsence(
            query,
            address,
            reply.id,
            new Date(at).toISOString(),
          );
        }
        if (prior)
          data.feedback = data.feedback.filter((item) => item !== prior);
        data.feedback.push({
          id: reply.id,
          sourceRevision,
          anchor,
          campaignEvent: returnDigest(returnKey(source)),
          addressKey,
          relationship,
          ...(command.response.kind === 'away'
            ? {
                returnAt: returnInstant(command.response.returnOn, target.zone),
              }
            : {}),
          at: reply.at,
          response: command.response,
        });
        await grants(query);
        await append('feedback');
        await updateCampaignRecipient(query, address, recipientState, at);
        return { state: 'recorded' as const, kind, replayed: false };
      }

      if (suppression) return result('blocked', suppression);
      if (mail.historical) return result('review', 'originalUnclear');
      if (changedProof) return result('review', 'unclassifiedReply');
      let recipient: string;
      try {
        recipient = await recipientStamp(
          service,
          prepared,
          query,
          { to: [address], cc: [] },
          { entity: 'contacts', id: source.contact },
        );
      } catch (error) {
        if (
          error instanceof CrmError &&
          ['mailDemometal', 'mailFormer'].includes(error.code)
        )
          return result('blocked', error.code);
        throw error;
      }

      const relationshipFeedback = data.feedback.filter((item) =>
        item.relationship === undefined
          ? item.addressKey === addressKey
          : item.relationship === relationship,
      );
      if (
        relationshipFeedback.some(
          ({ response }) => response.kind === 'employerChange',
        )
      )
        return result('review', 'employerChange');
      if (
        relationshipFeedback.some(({ response }) =>
          ['personalReply', 'interest', 'inquiry'].includes(response.kind),
        )
      )
        return result('paused', 'personalReply');
      const absences = await campaignAbsences(
        query,
        address,
        mail.replies.map(({ id }) => id),
      );
      if (
        relationshipFeedback.some(
          ({ response }) => response.kind === 'ambiguous',
        ) ||
        mail.replies.some(
          ({ id }) =>
            !absences.has(id) &&
            !relationshipFeedback.some((item) => item.id === id),
        )
      )
        return result('review', 'unclassifiedReply');
      // A newer original does not clear an unreviewed response to an
      // earlier original in a parallel campaign for this recipient.
      const replySince =
        (await selection?.earliestOutreach?.(query)) ?? mail.sentAt;
      const activity = await relationshipMail(
        query,
        actor.id,
        address,
        mail.sentAt,
        replySince,
        at,
        new Set([
          ...mail.replies.map(({ id }) => id),
          ...relationshipFeedback.map(({ id }) => id),
        ]),
      );
      if (activity.unclassified) return result('review', 'unclassifiedReply');

      const receipt = data.receipts.find((item) => item.key === businessKey);
      if (receipt) {
        if (
          receipt.actor === actor.id &&
          receipt.target === targetVersion &&
          (command.type === 'preview' || receipt.approval === command.approval)
        )
          return {
            state: 'prepared' as const,
            receipt: receipt.approval,
            replayed: true,
          };
        return result('blocked', 'stepAlreadyPrepared');
      }

      const latestOutreach = Math.max(mail.latestOutreachAt, activity.latest);
      let due = Math.max(
        Date.parse(target.dueAt),
        latestOutreach + target.gapDays * dayMs,
        recipientState.awayUntil ?? 0,
      );
      if (recipientState.last)
        due = Math.max(
          due,
          recipientState.last.at +
            Math.max(recipientState.last.gap, target.gapDays) * dayMs,
        );
      for (const previous of data.receipts)
        due = Math.max(
          due,
          previous.at + Math.max(previous.gap, target.gapDays) * dayMs,
        );
      for (const { response, returnAt } of relationshipFeedback) {
        if (response.kind !== 'away') continue;
        // A parallel campaign uses the instant established with the proof.
        // Entries written before returnAt retain their original fallback.
        const returns =
          returnAt === undefined
            ? returnInstant(response.returnOn, target.zone)
            : returnAt;
        if (returns === null) return result('review', 'returnDateUnclear');
        due = Math.max(due, returns);
      }
      const temporary = feedback.filter(
        ({ response }) => response.kind === 'temporaryFailure',
      );
      const originalPrepared =
        data.receipts.some((item) => item.original === source.original) ||
        (await hasCampaignOriginalReceipt(query, source.original));
      if (temporary.length) {
        if (originalPrepared) return result('blocked', 'retryExhausted');
        const first = Math.min(...temporary.map((reply) => reply.at));
        const latest = Math.max(...temporary.map((reply) => reply.at));
        if (
          feedback.some(
            ({ response, at }) => response.kind === 'delivered' && at >= latest,
          )
        )
          return result('blocked', 'retryAlreadyDelivered');
        due = Math.max(due, latest + target.retry.delayHours * hourMs);
        const expires = first + target.retry.expiresHours * hourMs;
        if (Math.max(at, due) >= expires)
          return result('blocked', 'retryExpired');
      }
      if (originalPrepared) return result('blocked', 'stepAlreadyPrepared');
      if (at < due) return result('wait', 'dueOrContactGap', due);

      const approval = returnDigest(
        actor.id,
        targetVersion,
        recipient,
        head?.revision ?? 0,
        recipientState.revision,
        mail.sentAt,
        latestOutreach,
        feedback,
        due,
      );
      if (command.type === 'preview')
        return { state: 'ready' as const, approval };
      if (command.approval !== approval) throw new CrmError('conflict', 409);
      data.receipts.push({
        actor: actor.id,
        key: businessKey,
        approval,
        target: targetVersion,
        original: source.original,
        at,
        gap: target.gapDays,
      });
      await grants(query);
      await append('handoff');
      recipientState.last = { at, gap: target.gapDays };
      await updateCampaignRecipient(query, address, recipientState, at);
      await markCampaignOriginalReceipt(
        query,
        source.original,
        new Date(at).toISOString(),
      );
      return {
        state: 'prepared' as const,
        receipt: approval,
        replayed: false,
      };
    });
  try {
    return await execute();
  } catch (error) {
    if (!campaignWriteConflict(error)) throw error;
    if (historicStop) {
      // A shared recipient's first concurrent write can win the insert.
      // Re-read the proof and grants in a fresh transaction before stopping.
      try {
        return await execute();
      } catch (retryError) {
        if (!campaignWriteConflict(retryError)) throw retryError;
      }
    }
    throw new CrmError('conflict', 409);
  }
}

const replyStages = ['personalReply', 'interest', 'inquiry'] as const;
type ReplyStage = (typeof replyStages)[number];
const isReplyStage = (value: string): value is ReplyStage =>
  replyStages.some((stage) => stage === value);

// The caller resolves the actor's approved campaign selection server-side.
// Never expose this as a route that accepts targets from the browser.
export async function readCampaignOutcomes(
  service: CrmService,
  actor: Actor,
  scope: { office: string; campaign: string; project?: string },
  approvedTargets: readonly CampaignReturnTarget[],
  now = () => Date.now(),
  guard?: (query: QueryAdapter) => Promise<void>,
): Promise<CampaignOutcomeReport> {
  if (
    actor.origin ||
    actor.via ||
    actor.transaction ||
    process.env.APP_SAMPLE_DATA === 'true'
  )
    throw new CrmError('forbidden', 403);
  const grants = await bindGrants(service.database.query(), actor.id);
  if (!(await actor.scope.can(MAIL_ACCESS.workspace)))
    throw new CrmError('forbidden', 403);
  const targets = new Map<string, z.output<typeof targetSchema>>();
  for (const raw of approvedTargets) {
    const target = targetSchema.parse(raw);
    if (
      target.source.office !== scope.office ||
      target.source.campaign !== scope.campaign ||
      target.source.project !== scope.project ||
      (scope.project !== undefined && !guard)
    )
      throw new CrmError('forbidden', 403);
    targets.set(returnKey(target.source), target);
  }

  return service.mutate(actor, async (reader, query) => {
    await grants(query);
    await guard?.(query);
    const at = now();
    if (!Number.isFinite(at)) throw new CrmError('invalidInput', 400);
    const stages = new Map<
      CampaignStage,
      Map<string, CampaignCompanyEvidence>
    >();
    function add(
      stage: CampaignStage,
      company: { id: string; name: string },
      proof: CampaignStageProof,
    ) {
      let companies = stages.get(stage);
      if (!companies) {
        companies = new Map();
        stages.set(stage, companies);
      }
      const evidence = companies.get(company.id) ?? { ...company, proofs: [] };
      if (
        !evidence.proofs.some(({ reference }) => reference === proof.reference)
      )
        evidence.proofs.push(proof);
      companies.set(company.id, evidence);
    }

    for (const [sourceKey, target] of targets) {
      const { source, address } = target;
      try {
        if (!(await currentRelationship(service, reader, query, target)))
          continue;
        const company = {
          id: source.company,
          name: toText(
            (await service.get(reader, 'companies', source.company, query))
              .name,
          ),
        };
        if (!company.name) continue;

        const stream = returnDigest('office-campaign-return', source.contact);
        const head = await ledgerHead(query, stream);
        const { feedback } = entrySchema.parse(
          head?.entry ?? { feedback: [], receipts: [] },
        );
        const marker = returnDigest(sourceKey);
        const replies = feedback.filter(
          (entry) =>
            entry.campaignEvent === marker &&
            entry.anchor ===
              returnDigest(source.account, source.original, address) &&
            isReplyStage(entry.response.kind),
        );
        const mail = await campaignMail(
          query,
          reader.id,
          source.account,
          source.original,
          address,
          at,
          replies.map(({ id }) => id),
        );
        if (!mail) continue;

        if (mail.providerMessageId) {
          const accepted = await query
            .selectFrom('mailSubmissions')
            .select(['id', 'updatedAt'])
            .where('accountId', '=', source.account)
            .where('providerMessageId', '=', mail.providerMessageId)
            .where('status', '=', 'accepted')
            .limit(2)
            .execute();
          const submittedAt = Date.parse(toText(accepted[0]?.updatedAt));
          if (accepted.length === 1 && submittedAt <= at)
            add('accepted', company, {
              source: 'mailSubmission',
              reference: toText(accepted[0].id),
              at: new Date(submittedAt).toISOString(),
            });
        }
        for (const entry of replies) {
          const proof = mail.replies.find(
            ({ id, exact, fromContact }) =>
              id === entry.id && exact && fromContact,
          );
          if (
            proof &&
            isReplyStage(entry.response.kind) &&
            (!entry.sourceRevision ||
              entry.sourceRevision ===
                (await replyRevision(query, source.account, proof.id)))
          )
            add(entry.response.kind, company, {
              source: 'reviewedReply',
              reference: proof.id,
              at: new Date(proof.at).toISOString(),
            });
        }
      } catch (error) {
        if (!(error instanceof CrmError && [403, 404].includes(error.status)))
          throw error;
      }
    }
    await guard?.(query);
    await grants(query);
    return {
      stages: campaignStages.map((stage) => ({
        stage,
        source:
          stage === 'accepted'
            ? 'mailSubmission'
            : isReplyStage(stage)
              ? 'reviewedReply'
              : null,
        companies: [...(stages.get(stage)?.values() ?? [])],
      })),
    };
  });
}
