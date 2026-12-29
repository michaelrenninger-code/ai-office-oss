import { isDeepStrictEqual } from 'node:util';
import type { MailService } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import {
  assertRecipientMandate,
  recipientSelection,
  selectRecipients,
} from './office-recipient-selection.js';
import {
  beginRecipientPreview,
  finishRecipientPreview,
  recipientExclusions,
  saveRecipientExclusions,
} from './office-recipient-operation.js';
import { returnDigest } from './office-return-store.js';
import type { CrmPlans, PlanStepInput, PlanView } from './plans/engine.js';
import { CrmError, industries, toText } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

const recordId = z.uuid();
const stamp = z.string().regex(/^[a-f0-9]{64}$/u);
const sender = z.strictObject({ accountId: recordId, identityId: recordId });
const reasons = z.enum([
  'mailDemometal',
  'mailFormer',
  'noMailbox',
  'blocked',
  'changed',
  'ambiguous',
  'unverified',
]);
type Reason = z.infer<typeof reasons>;

export const recipientDraftRequest = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('options') }),
  z.strictObject({
    type: z.literal('preview'),
    requestId: recordId,
    selection: recipientSelection,
    sender,
    subject: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/^[^\r\n]+$/u),
    text: z.string().trim().min(1).max(100000),
  }),
  z.strictObject({ type: z.literal('review'), planId: recordId }),
  z.strictObject({
    type: z.literal('confirm'),
    planId: recordId,
    approval: stamp,
    confirmed: z.literal(true),
  }),
]);
export type RecipientDraftRequest = z.input<typeof recipientDraftRequest>;

const skipped = z.strictObject({
  id: recordId,
  reason: reasons,
});
const shown = z.strictObject({
  id: recordId,
  name: z.string(),
  address: z.string(),
  version: stamp,
});
const prepared = z.strictObject({
  type: z.literal('review'),
  planId: recordId.nullable(),
  approval: stamp.nullable(),
  from: z.string(),
  subject: z.string(),
  text: z.string(),
  eligible: z.array(shown),
  skipped: z.array(skipped),
});
const receipt = z.strictObject({
  type: z.literal('receipt'),
  planId: recordId,
  status: z.string(),
  drafts: z.array(z.strictObject({ id: recordId, draftId: z.string() })),
  skipped: z.array(skipped),
});
export const recipientDraftResponse = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('options'),
    industries: z.array(z.string()),
    senders: z.array(
      sender.extend({ address: z.string(), mailbox: z.string() }),
    ),
  }),
  prepared,
  receipt,
]);
export type RecipientDraftResponse = z.infer<typeof recipientDraftResponse>;
type Review = z.infer<typeof prepared>;
type Skipped = z.infer<typeof skipped>;
type StepCheck = NonNullable<PlanView['steps'][number]['check']>;

const personalSource = {
  agentId: null,
  agentName: null,
  runId: null,
  conversationId: null,
};

function reasonOf(error: CrmError): Reason {
  const code =
    error.code === 'planStepRefused' ? error.detail?.split(':')[0] : error.code;
  switch (code) {
    case 'mailDemometal':
    case 'mailFormer':
    case 'noMailbox':
      return code;
    case 'forbidden':
    case 'notFound':
      return 'blocked';
    case 'invalidInput':
    case 'conflict':
      return 'changed';
    default:
      throw error;
  }
}

async function rehearse(plans: CrmPlans, actor: Actor, step: PlanStepInput) {
  try {
    const [check] = await plans.rehearse(actor, [step]);
    if (!check?.mail?.recipientStamp) throw new CrmError('conflict', 409);
    return { check } as const;
  } catch (error) {
    if (!(error instanceof CrmError)) throw error;
    return { reason: reasonOf(error) } as const;
  }
}

function reviewOf(
  plan: PlanView | null,
  available: StepCheck[],
  excluded: Skipped[],
  content?: { subject: string; text: string },
): Review {
  const mail = available[0]?.mail;
  return {
    type: 'review',
    planId: plan?.id ?? null,
    approval:
      plan && available.length
        ? returnDigest(
            plan.id,
            plan.revision,
            available.map(({ id, mail }) => [
              id,
              mail?.recipientStamp,
              mail?.senderStamp,
            ]),
            excluded,
          )
        : null,
    from: mail?.from ?? '',
    subject: mail?.subject ?? content?.subject ?? '',
    text: mail?.text ?? content?.text ?? '',
    eligible: available.map((check) => ({
      id: toText(check.id),
      name: check.name,
      address: check.mail?.to[0] ?? '',
      version: check.mail?.recipientStamp ?? '',
    })),
    skipped: excluded,
  };
}

async function senderOptions(mail: MailService, actor: Actor) {
  const context = { actorId: actor.id, locale: actor.locale };
  const [accounts, providers] = await Promise.all([
    mail.listAccounts(context),
    mail.listProviders(),
  ]);
  const options = [];
  for (const account of accounts) {
    if (
      account.userId !== actor.id ||
      account.status !== 'active' ||
      account.provider.type === 'office-gmail' ||
      !providers.some(
        ({ name, type, capabilities }) =>
          name === account.provider.name &&
          type === account.provider.type &&
          capabilities.send === true,
      )
    )
      continue;
    const identities = await mail.listIdentities(context, account.id);
    for (const identity of identities)
      if (identity.canSend && identity.accountId === account.id)
        options.push({
          accountId: account.id,
          identityId: identity.id,
          address: identity.address,
          mailbox: account.address,
        });
  }
  return options;
}

async function preview(
  service: CrmService,
  plans: CrmPlans,
  actor: Actor,
  command: Extract<z.output<typeof recipientDraftRequest>, { type: 'preview' }>,
  operationId: string,
) {
  const targets = await selectRecipients(service, actor, command.selection);
  const addresses = new Map<string, number>();
  for (const { address } of targets)
    addresses.set(address, (addresses.get(address) ?? 0) + 1);
  const available: StepCheck[] = [];
  const excluded: Skipped[] = [];
  const steps: PlanStepInput[] = [];
  for (const {
    id,
    address,
    companyId,
    companyUpdatedAt,
    updatedAt,
  } of targets) {
    if (addresses.get(address) !== 1) {
      excluded.push({ id, reason: 'ambiguous' });
      continue;
    }
    const step: PlanStepInput = {
      op: 'mail.draft',
      params: {
        officeRecipientDraft: operationId,
        recipientMandateId: command.selection.mandateId ?? null,
        ...command.sender,
        entity: 'contacts',
        recordId: id,
        to: [address],
        subject: command.subject,
        text: command.text,
      },
    };
    const result = await rehearse(plans, actor, step);
    if (result.reason) excluded.push({ id, reason: result.reason });
    else {
      const company = await service.get(actor, 'companies', companyId);
      if (
        Date.parse(updatedAt) !== Date.parse(result.check.updatedAt ?? '') ||
        companyUpdatedAt !== toText(company.updatedAt)
      )
        throw new CrmError('conflict', 409);
      if (command.selection.mandateId) {
        const present = await service.database
          .query()
          .selectFrom('officeAcqPeople')
          .select('id')
          .where('contactId', '=', id)
          .where('companyId', '=', companyId)
          .where('mandateId', '=', command.selection.mandateId)
          .executeTakeFirst();
        if (!present) throw new CrmError('conflict', 409);
      }
      available.push(result.check);
      step.params.recipientVersion = result.check.mail?.recipientStamp;
      step.params.senderVersion = result.check.mail?.senderStamp;
      steps.push(step);
    }
  }
  const plan = steps.length
    ? await plans.create(
        actor,
        { title: command.subject, steps },
        personalSource,
      )
    : null;
  if (
    plan &&
    !plan.steps.every(({ check }, i) => isDeepStrictEqual(check, available[i]))
  ) {
    await plans.void(actor, plan.id, plan.revision);
    throw new CrmError('conflict', 409);
  }
  // Approval covers the frozen plan only. Already excluded records never
  // become targets in a later review, even if somebody unblocks them.
  return { ...reviewOf(plan, available, [], command), skipped: excluded };
}

function resultOf(
  plan: PlanView,
  excluded: Skipped[] = [],
): z.infer<typeof receipt> {
  const skipped = [...excluded];
  const drafts = [];
  for (const step of plan.steps) {
    const id = toText(step.params.recordId);
    if (step.status === 'done' && typeof step.result?.draftId === 'string') {
      drafts.push({ id, draftId: step.result.draftId });
    } else if (
      (step.status === 'failed' || step.status === 'removed') &&
      !skipped.some((item) => item.id === id)
    ) {
      const code = step.result?.code;
      skipped.push({
        id,
        reason:
          step.status === 'removed'
            ? 'changed'
            : code === 'noMailbox'
              ? code
              : 'unverified',
      });
    } else if (
      plan.failure?.position === step.position &&
      !skipped.some((item) => item.id === id)
    ) {
      const known = reasons.safeParse(plan.failure.code);
      skipped.push({ id, reason: known.success ? known.data : 'changed' });
    }
  }
  return {
    type: 'receipt',
    planId: plan.id,
    status: plan.status,
    drafts,
    skipped,
  };
}

export async function officeRecipientDraft(
  service: CrmService,
  plans: CrmPlans,
  mail: MailService,
  actor: Actor,
  command: z.output<typeof recipientDraftRequest>,
  verifySession: () => Promise<Actor>,
): Promise<RecipientDraftResponse> {
  if (
    actor.via ||
    actor.origin ||
    actor.transaction ||
    actor.scope.identity.keyScope ||
    process.env.APP_SAMPLE_DATA === 'true' ||
    !(await actor.scope.can(MAIL_ACCESS.workspace))
  )
    throw new CrmError('forbidden', 403);
  if (command.type === 'options')
    return {
      type: 'options',
      industries,
      senders: await senderOptions(mail, actor),
    };
  const query = service.database.query();
  let plan: PlanView;
  let initialExclusions: Skipped[] = [];
  if (command.type === 'preview') {
    const { mandateId } = command.selection;
    if (mandateId) await assertRecipientMandate(service, actor, mandateId);
    await verifySession();
    const claim = await beginRecipientPreview(
      query,
      actor.id,
      command.requestId,
      command,
    );
    if (claim.fresh) {
      const senders = await senderOptions(mail, actor);
      if (
        !senders.some(
          ({ accountId, identityId }) =>
            accountId === command.sender.accountId &&
            identityId === command.sender.identityId,
        )
      )
        throw new CrmError('noMailbox', 409);
      const review = await preview(service, plans, actor, command, claim.id);
      await finishRecipientPreview(
        query,
        claim.id,
        claim.operation,
        review.planId,
        review.skipped,
      );
      return review;
    }
    const prior = claim.operation;
    initialExclusions = z.array(skipped).parse(prior.excluded);
    if (prior.completed && !prior.planId)
      return { ...reviewOf(null, [], [], command), skipped: initialExclusions };
    // A native plan can commit just before its preview receipt. Recover
    // only this person's own plan carrying the exact opaque operation ID.
    let planId = prior.planId;
    if (!planId) {
      const candidates = await query
        .selectFrom('crmPlans')
        .innerJoin('crmPlanRows', 'crmPlanRows.planId', 'crmPlans.id')
        .select(['crmPlans.id as id', 'crmPlanRows.params as params'])
        .where('crmPlans.proposerUserId', '=', actor.id)
        .where('crmPlans.createdAt', '>=', prior.startedAt)
        .where('crmPlanRows.position', '=', 1)
        .where('crmPlanRows.op', '=', 'mail.draft')
        .where('crmPlans.title', '=', command.subject)
        .execute();
      const correlated = candidates.filter(({ params }) => {
        const value = jsonValue(params);
        return (
          value != null &&
          typeof value === 'object' &&
          'officeRecipientDraft' in value &&
          value.officeRecipientDraft === claim.id
        );
      });
      if (correlated.length !== 1) throw new CrmError('conflict', 409);
      planId = toText(correlated[0].id);
    }
    plan = await plans.get(actor, planId);
    if (
      !plan.steps.every(
        ({ params }) => params.officeRecipientDraft === claim.id,
      )
    )
      throw new CrmError('notFound', 404);
  } else {
    plan = await plans.get(actor, command.planId);
  }
  const selected = plan.steps[0]?.params;
  if (
    !selected ||
    !plan.steps.every(
      ({ op, params, check }) =>
        op === 'mail.draft' &&
        !!check?.mail?.recipientStamp &&
        params.recipientVersion === check.mail.recipientStamp &&
        params.senderVersion === check.mail.senderStamp &&
        typeof params.officeRecipientDraft === 'string' &&
        params.officeRecipientDraft === selected.officeRecipientDraft &&
        params.accountId === selected.accountId &&
        params.identityId === selected.identityId &&
        params.recipientMandateId === selected.recipientMandateId,
    )
  )
    throw new CrmError('notFound', 404);
  if (typeof selected.recipientMandateId === 'string')
    await assertRecipientMandate(service, actor, selected.recipientMandateId);
  if (plan.status !== 'pending') {
    if (plan.status === 'executed')
      plan = await plans.get(actor, plan.id, false, true);
    const previous = z
      .array(skipped)
      .safeParse(await recipientExclusions(query, plan.id));
    return resultOf(plan, previous.success ? previous.data : []);
  }

  const available: StepCheck[] = [];
  const excluded: Skipped[] = [];
  const skip: number[] = [];
  for (const step of plan.steps) {
    const { check, reason } = await rehearse(plans, actor, {
      op: step.op,
      params: step.params,
    });
    if (check && isDeepStrictEqual(check, step.check)) available.push(check);
    else {
      skip.push(step.position);
      excluded.push({
        id: toText(step.params.recordId),
        reason: reason ?? 'changed',
      });
    }
  }
  const review = reviewOf(plan, available, excluded);
  if (
    command.type !== 'confirm' ||
    !review.approval ||
    review.approval !== command.approval
  )
    return { ...review, skipped: [...initialExclusions, ...excluded] };

  await verifySession();
  const outcome = await plans.execute(
    actor,
    plan.id,
    { revision: plan.revision, skip },
    verifySession,
  );
  if (outcome.status === 'executed')
    await saveRecipientExclusions(query, plan.id, excluded);
  return resultOf(outcome, excluded);
}
