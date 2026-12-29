import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { MailService } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { crmActor, type Actor } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { mailAddress } from './mail-target.js';
import {
  acquisitionRead,
  readAcquisition,
  type AcquisitionReader,
} from './office-acquisition-review-reader.js';
import {
  acquisitionProposals,
  checkedAcquisitionFields,
  defaultAcquisitionFields,
  suppliedWebsite,
  type AcquisitionFieldRule,
} from './office-acquisition-review-proposals.js';
import {
  acquisitionSource,
  effectKey,
  loadAcquisitionDecision,
  loadAcquisitionDraft,
  saveAcquisitionDecision,
  saveAcquisitionDraft,
  type AcquisitionAuthorization,
  type AcquisitionDecision,
  type AcquisitionSource,
} from './office-acquisition-review-store.js';
import { storedCampaignTarget } from './office-campaign.js';
import { campaignFeedback, campaignReturn } from './office-return-campaign.js';
import {
  campaignAccount,
  campaignMail,
  campaignReplySource,
} from './office-return-mail.js';
import { campaignSuppression, returnDigest } from './office-return-store.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';

const reviewInput = acquisitionSource.extend({
  website: suppliedWebsite.optional(),
});
const confirmation = z.strictObject({
  reviewId: z.uuid(),
  confirmed: z.literal(true),
  response: campaignFeedback.optional(),
});
type Kind = z.output<typeof campaignFeedback>['kind'];
type Suppression = Awaited<ReturnType<typeof campaignSuppression>>;
type Mail = Pick<
  MailService,
  'getMessage' | 'listLabels' | 'updateMessageLabels'
>;
type Policy = {
  readerRevision: string;
  labels: Partial<Record<Exclude<Kind, 'ambiguous'>, string>>;
  fields?: readonly AcquisitionFieldRule[];
};
type Selection = Awaited<ReturnType<typeof storedCampaignTarget>>;
const reviewLifetime = 15 * 60 * 1000;

function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function testAddress(value: string) {
  return /^[^@]+@[^@]+\.(?:test|invalid)$/iu.test(value);
}

// A server-side harness for a person operating on a synthetic, owned Mail
// account in isolation. Nothing dispatches the reader or applies a label
// until the caller explicitly reviews and confirms a stored selection.
export function isolatedAcquisitionReview(
  crm: CrmService,
  operator: Actor,
  mail: Mail,
  reader: AcquisitionReader,
  policy: Policy,
) {
  const identity = operator.scope.identity;
  if (
    !operator.id ||
    operator.origin ||
    operator.via ||
    operator.transaction ||
    operator.quiet ||
    operator.decisions ||
    operator.after ||
    operator.capabilities ||
    operator.users ||
    identity.keyScope ||
    identity.principal.type !== 'user' ||
    identity.principal.id !== operator.id ||
    process.env.APP_SAMPLE_DATA === 'true'
  )
    deny();
  const allowedLabels = z
    .partialRecord(
      z.enum([
        'personalReply',
        'optOut',
        'permanentFailure',
        'temporaryFailure',
        'employerChange',
        'delivered',
        'interest',
        'inquiry',
        'away',
      ]),
      z.uuid(),
    )
    .parse(policy.labels);
  const revision = z
    .string()
    .trim()
    .min(1)
    .max(128)
    .parse(policy.readerRevision);
  const fields = checkedAcquisitionFields(
    policy.fields ?? defaultAcquisitionFields,
  );
  const config = returnDigest(
    revision,
    Object.entries(allowedLabels).sort(),
    fields,
  );
  const db = crm.database;
  const context = { actorId: operator.id, locale: operator.locale };

  async function checkMailAccess() {
    const grant = returnDigest(await grantSnapshot(db.query(), operator.id));
    // A review can outlive a permission assignment. Resolve native role
    // grants per operation and keep this actor local to its own call.
    const actor = crmActor(crm.authz, operator);
    if (!(await actor.scope.can(MAIL_ACCESS.workspace))) deny();
    if (grant !== (await grantAt(db.query()))) conflict();
    return { actor, grant };
  }
  async function grantAt(query: QueryAdapter) {
    return returnDigest(await grantSnapshot(query, operator.id));
  }
  async function selectionOf(source: AcquisitionSource) {
    const selection = await storedCampaignTarget(
      db.query(),
      operator.id,
      source.campaignId,
      source.contactId,
    );
    if (selection.target.source.account !== source.accountId) conflict();
    return selection;
  }

  async function snapshot(
    query: QueryAdapter,
    user: Actor,
    source: AcquisitionSource,
    selection: Selection,
    lock: boolean,
  ) {
    const { target } = selection;
    if ((await selection.guard(query, lock)) !== 'active') conflict();
    const account = await campaignAccount(query, operator.id, source.accountId);
    if (
      account.providerType !== 'synthetic' ||
      account.providerName !== 'synthetic' ||
      account.authorizationSubject ||
      !testAddress(toText(account.address)) ||
      !testAddress(target.address)
    )
      deny();
    await crm.get(user, 'contacts', source.contactId, query, 'update');
    const contact = await crm.get(user, 'contacts', source.contactId, query);
    const company = await crm.get(
      user,
      'companies',
      target.source.company,
      query,
    );
    if (
      contact.companyId !== target.source.company ||
      mailAddress(contact.email) !== target.address ||
      (contact.employed !== true && contact.employed !== 1)
    )
      conflict();
    const evidence = await campaignMail(
      query,
      operator.id,
      source.accountId,
      target.source.original,
      target.address,
      Date.now(),
      [source.messageId],
    );
    const match = evidence?.replies.find(({ id }) => id === source.messageId);
    if (!match?.exact || !match.fromContact) conflict();
    const body = await campaignReplySource(
      query,
      source.accountId,
      source.messageId,
    );
    const recipients = body.recipients;
    if (
      recipients?.to.length !== 1 ||
      recipients.to[0] !== mailAddress(account.address) ||
      recipients.cc.length ||
      recipients.bcc.length
    )
      conflict();
    const basis = returnDigest(
      selection.revision,
      account,
      contact,
      company,
      match,
      body.revision,
    );
    const stopped = await campaignSuppression(
      query,
      source.contactId,
      target.address,
    );
    return { basis, body: body.row, stopped };
  }
  async function authorizedSnapshot(
    query: QueryAdapter,
    user: Actor,
    source: AcquisitionSource,
    selection: Selection,
    authorization: AcquisitionAuthorization,
    allowedSuppression?: Suppression,
    lock = false,
  ) {
    if (
      authorization.config !== config ||
      authorization.grant !== (await grantAt(query))
    )
      conflict();
    const current = await snapshot(query, user, source, selection, lock);
    if (
      current.basis !== authorization.basis ||
      (current.stopped && current.stopped !== allowedSuppression)
    )
      conflict();
    return current;
  }
  async function nativeMessage(
    source: AcquisitionSource,
    body: { text?: unknown; subject?: unknown; providerMessageId?: unknown },
  ) {
    const message = await mail.getMessage(
      context,
      source.accountId,
      source.messageId,
    );
    if (
      !message ||
      message.accountId !== source.accountId ||
      message.id !== source.messageId ||
      message.draft ||
      message.contentStatus !== 'complete' ||
      message.text !== body.text ||
      message.subject !== body.subject ||
      message.providerMessageId !== body.providerMessageId
    )
      conflict();
    return message;
  }
  async function checkLabel(label?: string) {
    if (
      label &&
      !(await mail.listLabels(context)).some(({ id }) => id === label)
    )
      throw new CrmError('notFound', 404);
  }

  async function review(raw: z.input<typeof reviewInput>) {
    const { website, ...source } = reviewInput.parse(raw);
    const { actor, grant } = await checkMailAccess();
    const selection = await selectionOf(source);
    const before = await snapshot(db.query(), actor, source, selection, false);
    if (before.stopped)
      return { state: 'blocked' as const, reason: before.stopped };
    const authorization = { basis: before.basis, grant, config };
    const message = await nativeMessage(source, before.body);
    const input = acquisitionRead(message.subject, message.text ?? '');
    await authorizedSnapshot(
      db.query(),
      actor,
      source,
      selection,
      authorization,
    );
    const answer = await readAcquisition(input, campaignFeedback, reader);
    const reviewId = randomUUID();
    const kind = answer.response.kind;
    await checkLabel(kind === 'ambiguous' ? undefined : allowedLabels[kind]);
    return crm.mutate(actor, async (user, query) => {
      await authorizedSnapshot(
        query,
        user,
        source,
        selection,
        authorization,
        undefined,
        true,
      );
      const proposals =
        kind === 'optOut' || kind === 'employerChange'
          ? []
          : await acquisitionProposals(
              crm,
              user,
              query,
              {
                contacts: source.contactId,
                companies: selection.target.source.company,
              },
              {
                id: source.messageId,
                text: input.lines.map(({ text }) => text).join('\n'),
                receivedAt: toText(before.body.receivedAt),
              },
              website,
              fields,
            );
      const expiresAt = Date.now() + reviewLifetime;
      await saveAcquisitionDraft(query, actor.id, reviewId, {
        source,
        authorization,
        answer,
        expiresAt,
      });
      return {
        state:
          kind === 'ambiguous'
            ? ('clarification' as const)
            : ('confirmation' as const),
        reviewId,
        answer,
        evidence: input.lines.filter(({ line }) =>
          answer.evidenceLines.includes(line),
        ),
        proposals,
      };
    });
  }

  async function confirm(raw: z.input<typeof confirmation>) {
    const { reviewId, response: reviewedResponse } = confirmation.parse(raw);
    const { actor, grant } = await checkMailAccess();
    const { source, authorization, answer, expiresAt } =
      await loadAcquisitionDraft(db.query(), actor.id, reviewId);
    if (
      grant !== authorization.grant ||
      authorization.config !== config ||
      Date.now() >= expiresAt
    )
      conflict();
    const response = reviewedResponse ?? answer.response;
    if (response.kind === 'ambiguous') {
      const selection = await selectionOf(source);
      await authorizedSnapshot(
        db.query(),
        actor,
        source,
        selection,
        authorization,
      );
      return { state: 'clarification' as const, reviewId };
    }
    if (
      answer.response.kind !== 'ambiguous' &&
      !isDeepStrictEqual(response, answer.response)
    )
      conflict();
    const selection = await selectionOf(source);
    const stream = effectKey(actor.id, source);
    const label = allowedLabels[response.kind];
    const finalAnswer = { response, evidenceLines: answer.evidenceLines };
    const checkDecision = (decision: AcquisitionDecision) => {
      if (
        !isDeepStrictEqual(decision.answer, finalAnswer) ||
        decision.label !== label
      )
        conflict();
    };
    const before = await loadAcquisitionDecision(db.query(), stream);
    if (before) checkDecision(before.value);
    const suppression =
      response.kind === 'optOut' || response.kind === 'permanentFailure'
        ? response.kind
        : undefined;
    const current = await authorizedSnapshot(
      db.query(),
      actor,
      source,
      selection,
      authorization,
      before ? suppression : undefined,
    );
    await nativeMessage(source, current.body);
    await checkLabel(label);
    const recorded = await campaignReturn(
      crm,
      actor,
      selection.target,
      { type: 'feedback', messageId: source.messageId, response },
      undefined,
      {
        guard: (query) => selection.guard(query, true),
        reviewedFeedback: async (query, user, evidence) => {
          if (
            !evidence.exact ||
            !evidence.fromContact ||
            evidence.id !== source.messageId
          )
            conflict();
          const decision = await loadAcquisitionDecision(query, stream);
          if (decision) checkDecision(decision.value);
          await authorizedSnapshot(
            query,
            user,
            source,
            selection,
            authorization,
            decision ? suppression : undefined,
          );
          if (!decision) {
            await saveAcquisitionDecision(query, stream, 1, {
              answer: finalAnswer,
              label,
              status: label ? 'feedbackRecorded' : 'completed',
            });
          }
        },
      },
    );
    if (recorded.state !== 'recorded') conflict();
    if (!label)
      return {
        state: 'recorded' as const,
        kind: response.kind,
        replayed: recorded.replayed,
      };

    const already = await authorizedSnapshot(
      db.query(),
      actor,
      source,
      selection,
      authorization,
      suppression,
    );
    const existing = await nativeMessage(source, already.body);
    const claim = await crm.mutate(actor, async (user, query) => {
      await authorizedSnapshot(
        query,
        user,
        source,
        selection,
        authorization,
        suppression,
        true,
      );
      const decision = await loadAcquisitionDecision(query, stream);
      if (!decision) conflict();
      checkDecision(decision.value);
      if (decision.value.status === 'completed') return 'completed';
      if (existing.labelIds.includes(label)) return 'observed';
      if (decision.value.status === 'labelAttempted') return 'pending';
      await saveAcquisitionDecision(query, stream, decision.revision + 1, {
        ...decision.value,
        status: 'labelAttempted',
      });
      return 'claimed';
    });
    if (claim === 'pending') {
      // A prior call may have crashed at the native write boundary. A missing
      // label cannot distinguish that from an operator removing it later.
      return { state: 'labelPending' as const, kind: response.kind };
    }
    if (claim === 'claimed') {
      await authorizedSnapshot(
        db.query(),
        actor,
        source,
        selection,
        authorization,
        suppression,
      );
      await mail.updateMessageLabels(context, {
        accountId: source.accountId,
        messageId: source.messageId,
        addLabelIds: [label],
      });
    }
    const after = await authorizedSnapshot(
      db.query(),
      actor,
      source,
      selection,
      authorization,
      suppression,
    );
    const readback = await nativeMessage(source, after.body);
    if (!readback.labelIds.includes(label))
      return { state: 'labelPending' as const, kind: response.kind };
    if (claim !== 'completed') {
      await crm.mutate(actor, async (user, query) => {
        await authorizedSnapshot(
          query,
          user,
          source,
          selection,
          authorization,
          suppression,
          true,
        );
        const decision = await loadAcquisitionDecision(query, stream);
        if (!decision) conflict();
        checkDecision(decision.value);
        if (decision.value.status !== 'completed')
          await saveAcquisitionDecision(query, stream, decision.revision + 1, {
            ...decision.value,
            status: 'completed',
          });
      });
    }
    return {
      state: 'recorded' as const,
      kind: response.kind,
      replayed: recorded.replayed,
      label: {
        accountId: source.accountId,
        messageId: source.messageId,
        id: label,
      },
    };
  }

  return { review, confirm };
}
