import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { compileFilter, conditions, outputFields } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { mailAddress } from './mail-target.js';
import { storedCampaignTarget } from './office-campaign.js';
import { ledgerHead } from './office-editor-store.js';
import {
  crmOriginalBinding,
  crmOriginalGrant,
} from './office-original-crm-grants.js';
import { mailInternetId } from './office-original-mail-evidence.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import { readProfile } from './office-profile.js';
import { originals } from './office-native-records.js';
import { campaignFeedback } from './office-return-campaign.js';
import {
  campaignAccount,
  campaignMail,
  campaignOriginal,
  matchesCampaignOriginalProof,
  campaignReplySource,
} from './office-return-mail.js';
import { campaignSuppression, returnDigest } from './office-return-store.js';
import { returnKey } from './office-return.js';
import { CrmError } from './schema.js';

const ids = z.object({
  accountId: z.uuid(),
  contactId: z.uuid(),
  campaignId: z.uuid(),
  projectId: z.uuid().optional(),
});
const signal = ids.extend({
  messageId: z.uuid(),
  kind: z.literal('ambiguous'),
  confirmed: z.literal(false),
});
const suppliedEvidence = ids.extend({ replies: z.array(signal).length(1) });
const decisionKind = z.enum([
  'inquiry',
  'interest',
  'personalReply',
  'optOut',
  'permanentFailure',
]);
const historySchema = z.object({
  feedback: z.array(
    z.object({
      id: z.uuid(),
      anchor: z.string(),
      campaignEvent: z.string().optional(),
      addressKey: z.string(),
      relationship: z.string().optional(),
      at: z.number().optional(),
      sourceRevision: z
        .string()
        .regex(/^[a-f0-9]{64}$/u)
        .optional(),
      response: campaignFeedback,
    }),
  ),
});

type Selection = Awaited<ReturnType<typeof storedCampaignTarget>>;
const recordsPage = {
  resource: { type: 'page', id: 'crm-record' },
  action: 'access',
} as const;

async function replyRevision(q: QueryAdapter, accountId: string, id: string) {
  return campaignReplySource(q, accountId, id).catch((error: unknown) => {
    if (!(error instanceof CrmError) || error.status !== 409) throw error;
  });
}

async function authorizedTarget(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  selection: Selection,
) {
  const { source, address } = selection.target;
  const contact = await conditions(actor, 'contacts', 'read');
  const change = await conditions(actor, 'contacts', 'update');
  const company = await conditions(actor, 'companies', 'read');
  const columns = ['id', 'companyId', 'email', 'employed', 'updatedAt'];
  if (
    !columns.every((key) => outputFields('contacts', contact).includes(key)) ||
    !outputFields('companies', company).includes('id')
  )
    return;
  const association = await q
    .selectFrom('crmContacts')
    .select(columns)
    .where('id', '=', source.contact)
    .where((eb) => compileFilter(eb, contact.scope))
    .where((eb) => compileFilter(eb, change.scope))
    .executeTakeFirst();
  if (
    !association ||
    association.companyId !== source.company ||
    mailAddress(association.email) !== address ||
    (association.employed !== true && association.employed !== 1)
  )
    return;
  const employer = await q
    .selectFrom('crmCompanies')
    .select('id')
    .where('id', '=', source.company)
    .where((eb) => compileFilter(eb, company.scope))
    .executeTakeFirst();
  if (employer) return association.updatedAt;
}

export async function readCampaignDecisions(
  ctx: OriginalContext,
  mail: OriginalCandidate,
  register?: (verify: () => Promise<boolean>) => void,
): Promise<OriginalCandidate | undefined> {
  const { db, actor, profileId, check, context } = ctx;
  const identity = actor.scope.identity;
  if (
    check !== 'akquise-ruecklauf' ||
    mail.kind !== 'mail' ||
    mail.mail?.attachmentId ||
    actor.origin ||
    actor.via ||
    actor.transaction ||
    identity.keyScope ||
    identity.principal?.type !== 'user' ||
    identity.principal.id !== actor.id ||
    process.env.APP_SAMPLE_DATA === 'true'
  )
    return;
  const value = suppliedEvidence.safeParse(mail.fields).data;
  if (!value) return;
  const { accountId, contactId, campaignId, projectId } = value;
  const [selected] = value.replies;
  if (
    projectId !== ctx.projectId ||
    selected.projectId !== projectId ||
    selected.accountId !== accountId ||
    selected.contactId !== contactId ||
    selected.campaignId !== campaignId ||
    mail.mail?.accountId !== accountId ||
    mail.mail.messageId !== selected.messageId ||
    (context?.entity === 'contacts' && context.id !== contactId) ||
    (ctx.mail &&
      (ctx.mail.accountId !== accountId ||
        ctx.mail.messageId !== selected.messageId))
  )
    return;
  const q = db.query();
  try {
    const grants = await grantSnapshot(q, actor.id);
    const binding = await crmOriginalBinding(q, actor.id, profileId);
    if (!binding) return;
    const { scope } = binding;
    const profile = await readProfile(db, actor, profileId);
    const allowedMail = await crmOriginalGrant(
      q,
      actor.id,
      profileId,
      'Mailtext',
    );
    if (
      !allowedMail ||
      !profile.revision ||
      !profile.canReadTables ||
      !(await actor.scope.can(MAIL_ACCESS.workspace)) ||
      !(await actor.scope.can(recordsPage))
    )
      return;
    const selection = await storedCampaignTarget(
      q,
      actor.id,
      campaignId,
      contactId,
      { actor, profileId, projectId, service: ctx.service },
    );
    const { source, address } = selection.target;
    const state = await selection.guard(q, false);
    if (
      source.account !== accountId ||
      state === 'invalid' ||
      (context?.entity === 'companies' && context.id !== source.company)
    )
      return;
    const original = (
      await originals(q, actor, { mandate: scope, profileId }, 'contacts', [
        contactId,
      ])
    ).get(contactId);
    if (!original || original.companyId !== source.company) return;
    const contactRevision = await authorizedTarget(q, actor, selection);
    if (!contactRevision) return;
    const account = await campaignAccount(q, actor.id, accountId);
    const parent = await campaignOriginal(
      q,
      actor.id,
      accountId,
      source.original,
      address,
      Date.now(),
    );
    if (
      !parent ||
      !(await matchesCampaignOriginalProof(
        q,
        actor.id,
        accountId,
        source.original,
        parent.identity,
      ))
    )
      return;
    const stream = returnDigest('office-campaign-return', contactId);
    const head = await ledgerHead(q, stream);
    const history = historySchema.safeParse(
      head?.entry ?? { feedback: [] },
    ).data;
    if (
      !history ||
      (head && head.kind !== 'feedback' && head.kind !== 'handoff')
    )
      return;
    const campaignEvent = returnDigest(returnKey(source));
    const anchor = returnDigest(accountId, source.original, address);
    const relationship = returnDigest(source.company, contactId, address);
    const decisions = new Map<
      string,
      {
        kind: z.infer<typeof decisionKind>;
        revision?: string;
        at?: number;
      }
    >();
    for (const decision of history.feedback) {
      if (
        decision.campaignEvent !== campaignEvent ||
        decision.anchor !== anchor ||
        decision.addressKey !== returnDigest(address) ||
        decision.relationship !== relationship
      )
        continue;
      const kind = decisionKind.safeParse(decision.response.kind).data;
      if (!kind) continue;
      const value = {
        kind,
        revision: decision.sourceRevision,
        at: decision.at,
      };
      const prior = decisions.get(decision.id);
      if (prior && returnDigest(prior) !== returnDigest(value)) return;
      decisions.set(decision.id, value);
    }
    const ids = [...new Set([selected.messageId, ...decisions.keys()])];
    if (ids.length > 100) return;
    const evidence = await campaignMail(
      q,
      actor.id,
      accountId,
      source.original,
      address,
      Date.now(),
      ids,
    );
    if (!evidence || evidence.sentAt !== parent.identity.sentAt) return;
    const replies = [];
    const versions: [string, number, string][] = [];
    const unique = new Map<
      string,
      { id: string; kind: string; digest: string }
    >();
    let selectedInternetId: string | undefined;
    const seen = new Set<string>();
    const ordered = evidence.replies.sort(
      (a, b) => a.at - b.at || a.id.localeCompare(b.id),
    );
    for (const reply of ordered) {
      const current = reply.id === selected.messageId;
      const decision = decisions.get(reply.id);
      if (
        !reply.exact ||
        (!reply.fromContact &&
          (current || decision?.kind !== 'permanentFailure'))
      )
        continue;
      const message = await replyRevision(q, accountId, reply.id);
      const envelope = message?.recipients;
      if (
        !message ||
        !envelope ||
        envelope.to.length !== 1 ||
        envelope.to[0] !== mailAddress(account.address) ||
        envelope.cc.length ||
        envelope.bcc.length ||
        mailInternetId(message.row.inReplyTo) !== parent.identity.anchor
      )
        continue;
      // Historic decisions without a pinned message version remain visible as
      // unresolved. Independent opt-outs and failure suppressions still hold.
      const kind =
        decision?.revision === message.revision && decision.at === reply.at
          ? decision.kind
          : 'ambiguous';
      const digest = returnDigest(
        message.row.subject,
        message.row.text,
        message.row.sender,
        message.row.recipients,
      );
      const internetId = mailInternetId(message.row.internetMessageId);
      const providerId =
        typeof message.row.providerMessageId === 'string'
          ? message.row.providerMessageId.trim()
          : '';
      if (!internetId && !providerId) continue;
      const physicalKey = internetId
        ? `rfc:${internetId}`
        : `provider:${providerId}`;
      if (current) {
        if (!internetId) return;
        selectedInternetId = internetId;
      }
      seen.add(reply.id);
      versions.push([reply.id, reply.at, message.revision]);
      const prior = unique.get(physicalKey);
      if (prior) {
        if (
          prior.digest !== digest ||
          prior.kind !== kind ||
          kind === 'ambiguous' ||
          current ||
          prior.id === selected.messageId
        )
          return;
        continue;
      }
      unique.set(physicalKey, { id: reply.id, kind, digest });
      replies.push({
        accountId,
        contactId,
        campaignId,
        messageId: reply.id,
        kind,
        confirmed: kind !== 'ambiguous',
      });
    }
    if (!selectedInternetId || ids.some((id) => !seen.has(id))) return;
    const selectedAnchor = selectedInternetId;
    const suppression = await campaignSuppression(q, contactId, address);
    const verify = async () => {
      try {
        for (const [id, , revision] of versions) {
          if ((await replyRevision(q, accountId, id))?.revision !== revision)
            return false;
        }
        const copies = await q
          .selectFrom('mailMessages')
          .select('id')
          .where('accountId', '=', accountId)
          .where('draft', '=', false)
          .where('internetMessageId', 'in', [
            selectedAnchor,
            `<${selectedAnchor}>`,
          ])
          .limit(2)
          .execute();
        if (copies.length !== 1 || copies[0].id !== selected.messageId)
          return false;
        const fresh = await readProfile(db, actor, profileId);
        if (
          !fresh.canReadTables ||
          fresh.revision !== profile.revision ||
          fresh.role !== profile.role ||
          !(await actor.scope.can(MAIL_ACCESS.workspace)) ||
          !(await actor.scope.can(recordsPage))
        )
          return false;
        const currentParent = await campaignOriginal(
          q,
          actor.id,
          accountId,
          source.original,
          address,
          Date.now(),
        );
        const currentContact = (
          await originals(q, actor, { mandate: scope, profileId }, 'contacts', [
            contactId,
          ])
        ).get(contactId);
        return (
          currentContact?.companyId === source.company &&
          currentContact.version === original.version &&
          returnDigest(contactRevision) ===
            returnDigest(await authorizedTarget(q, actor, selection)) &&
          returnDigest(currentParent?.original) ===
            returnDigest(parent.original) &&
          returnDigest([...(currentParent?.own ?? [])].sort()) ===
            returnDigest([...parent.own].sort()) &&
          returnDigest(account) ===
            returnDigest(await campaignAccount(q, actor.id, accountId)) &&
          state === (await selection.guard(q, false)) &&
          (await matchesCampaignOriginalProof(
            q,
            actor.id,
            accountId,
            source.original,
            parent.identity,
          )) &&
          returnDigest(head) === returnDigest(await ledgerHead(q, stream)) &&
          suppression === (await campaignSuppression(q, contactId, address)) &&
          allowedMail ===
            (await crmOriginalGrant(q, actor.id, profileId, 'Mailtext')) &&
          grants === (await grantSnapshot(q, actor.id)) &&
          binding.stamp ===
            (await crmOriginalBinding(q, actor.id, profileId))?.stamp
        );
      } catch (error) {
        if (campaignReadUnavailable(error)) return false;
        throw error;
      }
    };
    if (!(await verify())) return;
    register?.(verify);
    return {
      ...mail,
      context: { entity: 'companies', id: source.company },
      refs: [
        ...new Set([
          ...mail.refs,
          ...replies.map(({ messageId }) => messageId),
        ]),
      ],
      version: returnDigest(
        mail.version,
        binding.stamp,
        profile.revision,
        allowedMail,
        selection.revision,
        state,
        contactRevision,
        suppression,
        head?.revision,
        replies,
        versions,
      ),
      fields: {
        accountId,
        contactId,
        campaignId,
        replies,
        ...(suppression && { suppressed: suppression }),
        ...(state === 'stopped' && { campaignStopped: true }),
      },
    };
  } catch (error) {
    if (campaignReadUnavailable(error)) return;
    throw error;
  }
}

function campaignReadUnavailable(error: unknown) {
  return error instanceof CrmError && [403, 404, 409].includes(error.status);
}
