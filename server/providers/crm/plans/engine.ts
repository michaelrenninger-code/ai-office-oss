import { executeIdempotentMutation } from '@nocobase/app-server/router';
import { z } from 'zod';
import type {
  CreateMailPlanInput,
  MailPlanPreviewInput,
} from '../../../routes/schemas/plans.js';
import { deliveryResult } from '../mail-delivery.js';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import {
  createServiceToken,
  type ServiceToken,
} from '@nocobase/service-provider';
import type { MailService } from '@nocobase/app-plugin-mail/server';
import type { QueryAdapter, Row } from '@nocobase/db';
import { recipientStamp, type LinkedRecipient } from './mail-recipients.js';
import {
  draftHandoffStamp,
  matchesPlanDraft,
  planDraftCandidate,
  planDraftKey,
  unknownDraftReceipt,
} from './mail-draft-receipt.js';
import {
  assertReplyRecipients,
  readDraftSource,
  type BoundDraftSource,
  type DraftSourceCheck,
} from './mail-draft-source.js';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { readEntry } from '../ai-entries.js';
import type { Actor, ActorOrigin } from '../authorization.js';
import { bindGrants } from '../grant-snapshot.js';
import { convertLead } from '../conversion.js';
import { claimLead, releaseLead } from '../lead-pool.js';
import {
  afterCreate,
  afterUpdate,
  beforeUpdate,
  type FollowUpWorkers,
} from '../record-hooks.js';
import {
  asEntity,
  CrmError,
  definitions,
  object,
  toText,
  type Entity,
} from '../schema.js';
import type { CrmService } from '../service.js';
import type { TaskPreparer } from '../task-preparation.js';
import { resolveTitles, titleOf } from '../titles.js';
import { jsonValue } from '../values.js';

/**
 * Plans: changes an agent proposes, which the person who woke it confirms on
 * a decision card, carried out by the CRM as that person (migration step 2).
 *
 * @temporary(nocobase-official) The projects plugin has the same engine with
 * its own operations only. Replace this with the shared one once it lets an
 * application register its operations; keep the statuses, the routes'
 * shapes and the rows' fields as they are so the swap changes no client.
 * Checklist: rehearsal rolls back and names the refused step; execution is
 * one transaction as the decider; a record changed since the proposal makes
 * the plan stale; a pending plan expires after a day; the outcome is
 * delivered to the agent's conversation.
 */

type PlanOp =
  | 'record.create'
  | 'record.update'
  | 'lead.convert'
  | 'lead.claim'
  | 'lead.release'
  | 'comment.create'
  | 'task.recordOutcome'
  | 'approval.submit'
  | 'approval.withdraw'
  | 'approval.decide'
  | 'suggestion.decide'
  | 'mail.draft'
  | 'mail.send';

export interface PlanStepInput {
  op: PlanOp;
  // How a later step names the record this one creates; `$<position>`
  // names it too.
  ref?: string;
  params: Row;
}

interface PlanInput {
  title: string;
  summary?: string;
  steps: PlanStepInput[];
}

// Who proposed it: the agent and its run, and the conversation the outcome
// goes back to.
export interface PlanSource {
  agentId: string | null;
  agentName: string | null;
  runId: string | null;
  conversationId: string | null;
}

export const PLAN_STATUSES = [
  'pending',
  'executing',
  'executed',
  'failed',
  'stale',
  'voided',
  'expired',
  // A newer plan of the person's does what this one would (the same
  // suggestion or approval decided, the same fields changed, mail to the
  // same people): it waits no longer, so the two cannot both be carried out.
  'superseded',
] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

// What a step does to a record, as the rehearsal found it.
interface StepCheck {
  // An email's: the record it concerns, if any (its entity then only a
  // placeholder).
  entity: Entity;
  id: string | null;
  name: string;
  changes: { field: string; from: unknown; to: unknown }[];
  // The record's `updatedAt` when rehearsed: a later one at execution means
  // someone changed it since, and the plan is stale.
  updatedAt?: string | null;
  // An email a step sends, whole, as it goes out: from the person's own
  // mailbox, to whom, what it says.
  mail?: PlanMail;
}

interface PlanMail {
  // Optional only for reading historical previews. Execution requires it.
  senderStamp?: string;
  recipientStamp?: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  source?: DraftSourceCheck;
}

// What a plan works with besides the CRM: the AI's follow-ups a step
// decides or starts, and the Mail plugin it sends with (each absent
// without its plugin).
interface PlanWorkers extends FollowUpWorkers {
  tasks?: () => TaskPreparer | undefined;
  mail?: () => MailService | undefined;
  // Brings the person's mail into the timeline once a plan sent some.
  mailSent?: (userId: string) => Promise<unknown>;
}

// The mailbox an email goes from: the person's own, one that sends.
interface Sender {
  stamp: string;
  signature: string;
  accountId: string;
  identityId: string;
  address: string;
  displayName?: string;
  draftSource?: BoundDraftSource;
}

// What a step runs with: the mailbox each email goes from, found before the
// transaction opens (the Mail plugin reads outside it), and, carrying the
// plan out, the step's row, which an email's delivery is written to.
interface StepContext {
  requester: Actor;
  senders: Map<number, Sender>;
  approved?: PlanMail;
  row?: { planId: string; id: string };
}

export interface PlanStepView {
  id: string;
  position: number;
  op: PlanOp;
  ref: string | null;
  params: Row;
  check: StepCheck | null;
  status: 'pending' | 'done' | 'failed' | 'removed';
  result: Row | null;
}

export interface PlanView {
  id: string;
  title: string;
  summary: string | null;
  status: PlanStatus;
  revision: number;
  proposerUserId: string;
  agentId: string | null;
  agentName: string | null;
  runId: string | null;
  conversationId: string | null;
  deciderUserId: string | null;
  decidedAt: string | null;
  failure: Row | null;
  expiresAt: string;
  createdAt: string;
  steps: PlanStepView[];
  // The records the steps' values name (a task's company, its deal), by id,
  // titled as the record pages title them, as far as the reader may read
  // them; a value naming a record an earlier step creates ($1) is not here.
  titles: Record<string, string>;
}

// The outcome a decision sends back to the agent's conversation.
export interface PlanOutcome {
  plan: PlanView;
  decision: 'executed' | 'voided' | 'failed' | 'stale';
}

const DAY = 24 * 60 * 60 * 1000;
const MAX_STEPS = 50;

class Rehearsed extends Error {
  constructor(readonly checks: StepCheck[]) {
    super('rehearsed');
  }
}
class StepRefused extends Error {
  constructor(
    readonly position: number,
    readonly cause: unknown,
  ) {
    super('step refused');
  }
}

// A value read back from a JSON column.
const json = (value: unknown): Row | null => {
  const parsed = jsonValue(value);
  return parsed && typeof parsed === 'object' ? (parsed as Row) : null;
};
function publicStepReceipt(row: Row): Pick<PlanStepView, 'status' | 'result'> {
  const status = toText(row.status) as PlanStepView['status'];
  const result = json(row.result);
  if (
    row.op === 'mail.draft' &&
    ((status === 'done' &&
      (typeof result?.draftId !== 'string' || !result.draftId.trim())) ||
      (result && Object.hasOwn(result, 'draftHandoff')))
  )
    return { status: 'failed', result: { ...unknownDraftReceipt } };
  return { status, result };
}

const iso = (value: unknown): string | null =>
  value == null ? null : new Date(toText(value)).toISOString();

const replyAddress = z.email().max(320);

export class CrmPlans {
  // Tells the agent's conversation how a decision came out; set by the
  // provider when the Agents plugin is there.
  onDecided?: (outcome: PlanOutcome) => Promise<void>;

  constructor(
    private readonly service: CrmService,
    private readonly workers: PlanWorkers,
  ) {}

  // Rehearses the steps as the person, and keeps the plan when every one of
  // them would go through; otherwise names the step refused and why.
  async create(
    actor: Actor,
    input: PlanInput,
    source: PlanSource,
  ): Promise<PlanView> {
    if (!input.steps.length || input.steps.length > MAX_STEPS)
      throw new CrmError('invalidInput', 400, 'steps');
    // The same plan proposed again in its conversation (a model repeating
    // its command) is the one already waiting, not a second card.
    const same = await this.waitingTwin(actor, input, source);
    if (same) return same;
    const checks = await this.rehearse(actor, input.steps);
    const id = await this.service.database.transaction(({ query }) =>
      this.persistPlan(query, actor, input, source, checks),
    );
    return this.get(actor, id);
  }

  // The Office test receipt joins creation of a pending proposal. Native
  // rehearsal still runs with the operator's ordinary CRM authorization.
  async prepareOfficeTaskProposal(
    actor: Actor,
    request: {
      title: string;
      companyId: string;
      contactId: string;
      address: string;
      dueAt: string;
    },
    source: PlanSource,
  ) {
    const guard = await bindGrants(this.service.database.query(), actor.id);
    const contact = await this.service.get(
      actor,
      'contacts',
      request.contactId,
    );
    if (
      contact.companyId !== request.companyId ||
      contact.email !== request.address
    )
      throw new CrmError('conflict', 409);
    const company = await this.service.get(
      actor,
      'companies',
      request.companyId,
    );
    const contactVersion = iso(contact.updatedAt);
    const companyVersion = iso(company.updatedAt);
    if (!contactVersion || !companyVersion)
      throw new CrmError('forbidden', 403);
    const input: PlanInput = {
      title: request.title,
      steps: [
        {
          op: 'record.create',
          params: {
            entity: 'tasks',
            followUp: false,
            values: {
              name: request.title,
              ownerId: actor.id,
              companyId: request.companyId,
              dueAt: request.dueAt,
            },
          },
        },
      ],
    };
    const checks = await this.rehearse(actor, input.steps);

    return {
      basis: { contactVersion, companyVersion },
      persist: async (q: QueryAdapter) => {
        await guard(q);
        const currentContact = await q
          .selectFrom('crmContacts')
          .select(['companyId', 'email', 'updatedAt'])
          .where('id', '=', request.contactId)
          .executeTakeFirst();
        const currentCompany = await q
          .selectFrom('crmCompanies')
          .select('updatedAt')
          .where('id', '=', request.companyId)
          .executeTakeFirst();
        if (
          currentContact?.companyId !== request.companyId ||
          currentContact.email !== request.address ||
          iso(currentContact.updatedAt) !== contactVersion ||
          iso(currentCompany?.updatedAt) !== companyVersion ||
          Date.parse(request.dueAt) <= Date.now()
        )
          throw new CrmError('conflict', 409);
        const id = await this.persistPlan(q, actor, input, source, checks);
        const row = await q
          .selectFrom('crmPlans')
          .select(['id', 'status', 'revision'])
          .where('id', '=', id)
          .where('proposerUserId', '=', actor.id)
          .executeTakeFirst();
        const step = await q
          .selectFrom('crmPlanRows')
          .select(['op', 'params', 'status'])
          .where('planId', '=', id)
          .where('position', '=', 1)
          .executeTakeFirst();
        if (
          row?.status !== 'pending' ||
          Number(row.revision) !== 1 ||
          step?.op !== 'record.create' ||
          step.status !== 'pending' ||
          !isDeepStrictEqual(json(step.params), input.steps[0].params)
        )
          throw new CrmError('conflict', 409);
        return id;
      },
    };
  }

  private async persistPlan(
    query: QueryAdapter,
    actor: Actor,
    input: PlanInput,
    source: PlanSource,
    checks: StepCheck[],
  ) {
    const now = new Date();
    const id = randomUUID();
    await query
      .insertInto('crmPlans')
      .values({
        id,
        title: input.title.trim().slice(0, 255),
        summary: input.summary?.trim() || null,
        status: 'pending',
        revision: 1,
        proposerUserId: actor.id,
        agentId: source.agentId,
        agentName: source.agentName,
        runId: source.runId,
        conversationId: source.conversationId,
        deciderUserId: null,
        decidedAt: null,
        failure: null,
        expiresAt: new Date(now.getTime() + DAY).toISOString(),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })
      .execute();
    for (const [index, step] of input.steps.entries()) {
      const check = checks[index];
      await query
        .insertInto('crmPlanRows')
        .values({
          id: randomUUID(),
          planId: id,
          position: index + 1,
          op: step.op,
          ref: step.ref ?? null,
          params: JSON.stringify(step.params),
          baseline: JSON.stringify(baselineOf(check)),
          check: JSON.stringify(check),
          status: 'pending',
          result: null,
          targets:
            step.params.nativeMailboxPlan === true
              ? mailboxPlanTarget(
                  toText(step.params.accountId),
                  toText(object(step.params.source).messageId),
                  toText(object(step.params.source).kind),
                )
              : check?.id
                ? `${check.entity}:${check.id}`
                : null,
        })
        .execute();
    }
    await this.supersede(query, actor, id, input.steps, now);
    return id;
  }

  async previewMailPlan(
    actor: Actor,
    input: z.infer<typeof MailPlanPreviewInput>,
  ) {
    const source = await this.draftSourceOf(actor, input.accountId, input);
    if (
      input.updatedAt !== undefined &&
      input.updatedAt !== source.original.updatedAt
    )
      throw new CrmError('conflict', 409, 'source');
    const { mail, context, account } = await this.sendingAccount(
      actor,
      input.accountId,
    );
    const identities = (await mail.listIdentities(context, account.id))
      .filter(
        (identity) => identity.accountId === account.id && identity.canSend,
      )
      .map(({ id, address }) => ({ id, address }));
    if (
      !identities.length ||
      (input.kind === 'reply' &&
        !source.replyRecipients.every(
          (value) => replyAddress.safeParse(value).success,
        ))
    )
      throw new CrmError('invalidInput', 400, 'to');
    return {
      stamp: source.check.stamp,
      subject: source.check.subject,
      replyRecipients: source.replyRecipients,
      identities,
      attachmentCount: source.original.attachmentCount,
      canForward: canQuoteOriginal(source),
      lastPlan: await this.lastMailboxPlan(actor, input),
    };
  }

  private async lastMailboxPlan(
    actor: Actor,
    input: z.infer<typeof MailPlanPreviewInput>,
  ) {
    const row = await this.service.database
      .query()
      .selectFrom('crmPlanRows')
      .innerJoin('crmPlans', 'crmPlans.id', 'crmPlanRows.planId')
      .select('crmPlans.id as id')
      .where('crmPlans.proposerUserId', '=', actor.id)
      .where(
        'crmPlanRows.targets',
        '=',
        mailboxPlanTarget(input.accountId, input.messageId, input.kind),
      )
      .orderBy('crmPlans.createdAt', 'desc')
      .orderBy('crmPlans.id', 'desc')
      .executeTakeFirst();
    return row ? await this.get(actor, toText(row.id)) : null;
  }

  async createMailPlan(
    actor: Actor,
    input: z.infer<typeof CreateMailPlanInput>,
    key: string | undefined,
    sessionId: string,
    verifySession: () => Promise<Actor>,
  ) {
    const db = this.service.database;
    let proposal: { input: PlanInput; checks: StepCheck[] } | undefined;
    const authorize = async () => {
      await verifySession();
      const source = await this.draftSourceOf(actor, input.accountId, input);
      const sender = await this.senderOf(actor, input);
      if (source.check.stamp !== input.stamp)
        throw new CrmError('conflict', 409, 'source');
      if (sender.address !== input.from)
        throw new CrmError('conflict', 409, 'identityId');
      const text =
        input.kind === 'forward'
          ? forwardedText(input.text, source)
          : input.text;
      if (text.length > 100000) throw new CrmError('invalidInput', 400, 'text');
      const step: PlanStepInput = {
        op: 'mail.draft',
        params: {
          nativeMailboxPlan: true,
          excludedOriginalAttachments: source.original.attachmentCount,
          accountId: input.accountId,
          identityId: input.identityId,
          to: input.to ?? source.replyRecipients,
          subject: input.subject,
          text,
          source: { kind: input.kind, messageId: input.messageId },
        },
      };
      const checks = await this.rehearse(actor, [step]);
      if (
        checks[0]?.mail?.source?.stamp !== source.check.stamp ||
        checks[0]?.mail?.senderStamp !== sender.stamp
      )
        throw new CrmError('conflict', 409);
      await verifySession();
      proposal = { input: { title: input.subject, steps: [step] }, checks };
    };
    const receipt = await executeIdempotentMutation<string>({
      key: key ?? '',
      // Reusing a receipt key cannot carry a proposal into another session.
      principal: actor.id,
      operation: 'crm.plans.createMailPlan',
      input: { ...input, sessionId },
      connection: db.connection(),
      authorize,
      authorizeReplay: async (id) => {
        await this.get(actor, id);
      },
      execute: async ({ query }) => {
        if (!proposal) throw new CrmError('forbidden', 403);
        return this.persistPlan(
          query,
          actor,
          proposal.input,
          { agentId: null, agentName: null, runId: null, conversationId: null },
          proposal.checks,
        );
      },
    });
    await verifySession();
    return {
      data: await this.get(actor, receipt.data),
      replayed: receipt.replayed,
    };
  }

  // The person's other waiting plans that a new one conflicts with, marked
  // replaced by it (`failure.supersededBy`), wherever they were proposed.
  private async supersede(
    query: QueryAdapter,
    actor: Actor,
    id: string,
    steps: PlanStepInput[],
    now: Date,
  ): Promise<void> {
    const keys = new Set(steps.flatMap(conflictKeys));
    if (!keys.size) return;
    const waiting = await query
      .selectFrom('crmPlans')
      .select(['id'])
      .where('proposerUserId', '=', actor.id)
      .where('status', '=', 'pending')
      .where('id', '!=', id)
      .execute();
    for (const plan of waiting) {
      const rows = await query
        .selectFrom('crmPlanRows')
        .select(['op', 'params'])
        .where('planId', '=', plan.id)
        .execute();
      const conflicts = rows.some((row) =>
        conflictKeys({
          op: toText(row.op) as PlanOp,
          params: json(row.params) ?? {},
        }).some((key) => keys.has(key)),
      );
      if (!conflicts) continue;
      await query
        .updateTable('crmPlans')
        .set({
          status: 'superseded',
          failure: JSON.stringify({ code: 'superseded', supersededBy: id }),
          updatedAt: now.toISOString(),
        })
        .where('id', '=', plan.id)
        .where('status', '=', 'pending')
        .execute();
    }
  }

  private async waitingTwin(
    actor: Actor,
    input: PlanInput,
    source: PlanSource,
  ): Promise<PlanView | null> {
    if (!source.conversationId) return null;
    const rows = await this.service.database
      .query()
      .selectFrom('crmPlans')
      .select(['id'])
      .where('proposerUserId', '=', actor.id)
      .where('conversationId', '=', source.conversationId)
      .where('status', '=', 'pending')
      .where('title', '=', input.title.trim().slice(0, 255))
      .execute();
    const steps = JSON.stringify(
      input.steps.map((step) => [step.op, step.ref ?? null, step.params]),
    );
    for (const row of rows) {
      const plan = await this.load(toText(row.id), actor);
      if (
        JSON.stringify(
          plan.steps.map((step) => [step.op, step.ref, step.params]),
        ) === steps
      )
        return plan;
    }
    return null;
  }

  // Runs every step in a transaction that is always rolled back: what each
  // would do, or the first one refused.
  async rehearse(actor: Actor, steps: PlanStepInput[]): Promise<StepCheck[]> {
    try {
      const senders = await this.sendersOf(
        actor,
        steps.map((step, index) => ({ ...step, position: index + 1 })),
      );
      await this.service.mutate(
        { ...actor, via: 'assistant' },
        async (prepared, query) => {
          const refs = new Map<string, string>();
          const checks: StepCheck[] = [];
          for (const [index, step] of steps.entries())
            checks.push(
              await this.runStep(prepared, query, step, index + 1, refs, {
                requester: actor,
                senders,
              }).catch((error: unknown) => {
                throw new StepRefused(index + 1, error);
              }),
            );
          throw new Rehearsed(checks);
        },
      );
    } catch (error) {
      if (error instanceof Rehearsed) return error.checks;
      if (error instanceof StepRefused) throw refusal(error);
      throw error;
    }
    // mutate always throws above.
    throw new CrmError('invalidInput', 400, 'steps');
  }

  async get(
    actor: Actor,
    id: string,
    refreshDelivery = false,
    refreshDraft = refreshDelivery,
    verifyMailboxSession?: () => Promise<Actor>,
  ): Promise<PlanView> {
    const plan = await this.load(id);
    // A plan is its proposer's: the person the agent works for decides it.
    if (plan.proposerUserId !== actor.id) throw new CrmError('notFound', 404);
    const mailboxStep = mailboxPlanStep(plan);
    if (mailboxStep && verifyMailboxSession) {
      await verifyMailboxSession();
      await this.draftSourceOf(
        actor,
        toText(mailboxStep.params.accountId),
        mailboxStep.params.source,
      );
    }
    if (plan.status === 'executed') {
      if (refreshDelivery) await this.refreshDelivery(actor, plan);
      if (refreshDraft) await this.refreshDraftReceipts(actor, plan);
    }
    return (await this.named(actor, [plan]))[0];
  }

  // Explicit read only. Keep the original handoff receipt intact, even if
  // the sender lost access or the provider no longer retains the entry.
  private async refreshDelivery(actor: Actor, plan: PlanView): Promise<void> {
    const waiting = new Map<string, PlanStepView>();
    const service = this.workers.mail?.();
    for (const step of plan.steps) {
      const id = step.result?.submissionId;
      if (
        step.op !== 'mail.send' ||
        typeof id !== 'string' ||
        !id ||
        !['pending', 'submitting', 'queued', 'unknown'].includes(
          toText(step.result?.delivery),
        )
      )
        continue;
      const mail = step.check?.mail;
      step.result = {
        submissionId: id,
        delivery: 'unknown',
        code: 'mailFailed',
      };
      step.status = 'failed';
      if (!service || !mail?.senderStamp) continue;
      const sender = await this.senderOf(actor, step.params).catch(() => null);
      if (sender?.stamp !== mail.senderStamp) continue;
      waiting.set(JSON.stringify([sender.accountId, id]), step);
    }
    if (!service || !waiting.size) return;
    // Bound the lookback and share one walk across the plan. Subjects,
    // message bodies and recipient similarity never identify a submission.
    const context = { actorId: actor.id, locale: actor.locale };
    let offset = 0;
    for (let page = 0; page < 10 && waiting.size; page++) {
      const batch = await service
        .listSubmissionsPage(context, false, offset, false, 50)
        .catch(() => null);
      if (!batch?.items.length) break;
      for (const item of batch.items) {
        const key = JSON.stringify([item.accountId, item.id]);
        const step = waiting.get(key);
        if (!step?.check?.mail) continue;
        waiting.delete(key);
        const delivery = deliveryResult(step.check.mail, item);
        const failed = ['unknown', 'failed', 'cancelled'].includes(
          delivery.delivery,
        );
        step.status = failed ? 'failed' : 'done';
        step.result = {
          submissionId: item.id,
          ...delivery,
          ...(failed ? { code: 'mailFailed' } : {}),
        };
      }
      offset += batch.items.length;
      if (offset >= batch.total) break;
    }
  }

  // Read through the existing explicit refresh. The stored result remains a
  // record of the interrupted handoff; automatic reads never reconcile it.
  private async refreshDraftReceipts(
    actor: Actor,
    plan: PlanView,
  ): Promise<void> {
    if (
      plan.deciderUserId !== actor.id ||
      actor.via ||
      actor.origin ||
      actor.scope.identity.keyScope
    )
      return;
    const steps = plan.steps.filter(
      (step) =>
        step.op === 'mail.draft' &&
        step.status === 'failed' &&
        step.result?.delivery === 'unknown',
    );
    const service = steps.length ? this.workers.mail?.() : undefined;
    if (!service) return;
    const query = this.service.database.query();
    const records = await query
      .selectFrom('crmPlanRows')
      .select(['id', 'result'])
      .where('planId', '=', plan.id)
      .where(
        'id',
        'in',
        steps.map(({ id }) => id),
      )
      .where('status', '=', 'failed')
      .where('op', '=', 'mail.draft')
      .execute();
    const proofs = new Map(
      records.map(({ id, result }) => [id, json(result)?.draftHandoff]),
    );
    const context = { actorId: actor.id, locale: actor.locale };
    for (const step of steps) {
      const approved = step.check?.mail;
      const proof = json(proofs.get(step.id));
      if (
        !approved?.senderStamp ||
        !approved.recipientStamp ||
        !proof ||
        typeof proof.stamp !== 'string' ||
        typeof proof.accountId !== 'string' ||
        !proof.accountId ||
        typeof proof.identityId !== 'string' ||
        !proof.identityId
      )
        continue;
      const original = baselineOf(step.check ?? undefined);
      if (step.check?.id && !original) continue;
      const linked: LinkedRecipient | undefined =
        original?.entity === 'contacts' || original?.entity === 'leads'
          ? { entity: original.entity, id: original.id }
          : undefined;
      const key = planDraftKey({ planId: plan.id, id: step.id });
      if (draftHandoffStamp(actor.id, key, approved, original) !== proof.stamp)
        continue;
      const eligible = async () => {
        if (await this.staleStep(actor, [step])) return;
        const sender = await this.senderOf(actor, proof);
        if (
          sender.stamp !== approved.senderStamp ||
          (await recipientStamp(
            this.service,
            actor,
            query,
            approved,
            linked,
          )) !== approved.recipientStamp
        )
          return;
        const source = approved.source
          ? await this.draftSourceOf(actor, sender.accountId, approved.source)
          : undefined;
        if (!isDeepStrictEqual(source?.check, approved.source)) return;
        return { sender, source };
      };
      try {
        const binding = await eligible();
        if (!binding) continue;
        const { sender, source } = binding;
        const id = await planDraftCandidate(query, sender.accountId, key);
        if (!id) continue;
        const candidate = { ...sender, id, key };
        const current = await service.getMessage(context, sender.accountId, id);
        if (!matchesPlanDraft(current, candidate, approved, source)) continue;
        const latest = await service.getMessage(context, sender.accountId, id);
        if (
          !matchesPlanDraft(latest, candidate, approved, source) ||
          latest.updatedAt !== current.updatedAt ||
          !(await eligible())
        )
          continue;
        step.status = 'done';
        step.result = { draftId: id, draftRevision: latest.draftRevision };
      } catch {
        // Lack of readable, still-current evidence leaves the draft unresolved.
      }
    }
  }

  // The reader's plans, those waiting first; a record's when `target` names
  // it (`leads:<id>`).
  async list(
    actor: Actor,
    options: {
      status?: PlanStatus;
      target?: string;
      conversationId?: string;
      page: number;
      pageSize: number;
    },
  ): Promise<{ data: PlanView[]; total: number }> {
    // A read writes nothing (a demo site refuses every write): a pending
    // plan past its time is listed as expired, and stored so once someone
    // decides on a plan (decidable).
    const now = new Date().toISOString();
    let select = this.service.database
      .query()
      .selectFrom('crmPlans')
      .select(['id'])
      .where('proposerUserId', '=', actor.id);
    if (options.status === 'pending')
      select = select
        .where('status', '=', 'pending')
        .where('expiresAt', '>=', now);
    else if (options.status === 'expired')
      select = select.where((eb) =>
        eb.or([
          eb('status', '=', 'expired'),
          eb.and([eb('status', '=', 'pending'), eb('expiresAt', '<', now)]),
        ]),
      );
    else if (options.status)
      select = select.where('status', '=', options.status);
    if (options.conversationId)
      select = select.where('conversationId', '=', options.conversationId);
    if (options.target) {
      const planIds = (
        await this.service.database
          .query()
          .selectFrom('crmPlanRows')
          .select('planId')
          .where('targets', '=', options.target)
          .execute()
      ).map((row) => toText(row.planId));
      select = planIds.length
        ? select.where('id', 'in', [...new Set(planIds)])
        : select.where('id', '=', '');
    }
    const ids = await select
      .orderBy('createdAt', 'desc')
      .execute()
      .then((rows) => rows.map((row) => toText(row.id)));
    // Mailbox plans are reopened through the live source in the personal mailbox.
    const plans = (await Promise.all(ids.map((id) => this.load(id)))).filter(
      (plan) => !mailboxPlanStep(plan),
    );
    // Waiting ones first, then the newest.
    plans.sort(
      (a, b) =>
        Number(b.status === 'pending') - Number(a.status === 'pending') ||
        b.createdAt.localeCompare(a.createdAt),
    );
    const start = (options.page - 1) * options.pageSize;
    return {
      data: await this.named(
        actor,
        plans.slice(start, start + options.pageSize),
      ),
      total: plans.length,
    };
  }

  // Carries the plan out as the person deciding, every step kept in one
  // transaction: one refused rolls them all back. A record changed since the
  // plan was made leaves it stale, carried out by no one.
  async execute(
    actor: Actor,
    id: string,
    input: { revision: number; skip?: number[] },
    verifySession?: () => Promise<Actor>,
  ): Promise<PlanView> {
    const plan = await this.decidable(actor, id, input.revision);
    if (mailboxPlanStep(plan)) {
      if (!verifySession) throw new CrmError('forbidden', 403);
      await verifySession();
    }
    const skipped = new Set(input.skip ?? []);
    const steps = plan.steps.filter((step) => !skipped.has(step.position));
    if (!steps.length) throw new CrmError('invalidInput', 400, 'skip');
    const claimed = await this.service.database
      .query()
      .updateTable('crmPlans')
      .set({ status: 'executing', updatedAt: new Date().toISOString() })
      .where('id', '=', id)
      .where('status', '=', 'pending')
      .where('revision', '=', plan.revision)
      .execute();
    if (Number(claimed.updatedCount ?? 0) !== 1)
      throw new CrmError('conflict', 409);
    const stale = await this.staleStep(actor, steps);
    if (stale) return this.close(actor, plan, 'stale', stale);
    // The mailboxes the emails go from, still the person's and sending.
    let senders: Map<number, Sender>;
    try {
      senders = await this.sendersOf(actor, steps);
      for (const step of steps) {
        const sender = senders.get(step.position);
        if (sender && sender.stamp !== step.check?.mail?.senderStamp)
          throw new StepRefused(
            step.position,
            new CrmError('noMailbox', 409, 'identityId'),
          );
      }
    } catch (error) {
      if (!(error instanceof StepRefused)) {
        await this.reopen(id);
        throw error;
      }
      return this.close(actor, plan, 'failed', failureOf(error));
    }
    const origin: ActorOrigin = {
      kind: 'plan',
      planId: plan.id,
      agentId: plan.agentId,
      agentName: plan.agentName,
      runId: plan.runId,
    };
    try {
      await this.service.mutate(
        { ...actor, via: 'assistant', origin },
        async (prepared, query) => {
          const refs = new Map<string, string>();
          for (const step of plan.steps) {
            if (skipped.has(step.position)) {
              await query
                .updateTable('crmPlanRows')
                .set({ status: 'removed' })
                .where('id', '=', step.id)
                .execute();
              continue;
            }
            const done = await this.runStep(
              prepared,
              query,
              { op: step.op, ref: step.ref ?? undefined, params: step.params },
              step.position,
              refs,
              {
                requester: actor,
                senders,
                approved: step.check?.mail,
                row: { planId: plan.id, id: step.id },
              },
            ).catch((error: unknown) => {
              throw new StepRefused(step.position, error);
            });
            await query
              .updateTable('crmPlanRows')
              .set({
                status: step.op === 'mail.draft' ? 'failed' : 'done',
                result: JSON.stringify(
                  step.op === 'mail.draft'
                    ? unknownDraftReceipt
                    : { entity: done.entity, id: done.id },
                ),
              })
              .where('id', '=', step.id)
              .execute();
          }
          const now = new Date().toISOString();
          await query
            .updateTable('crmPlans')
            .set({
              status: 'executed',
              deciderUserId: actor.id,
              decidedAt: now,
              updatedAt: now,
            })
            .where('id', '=', id)
            .execute();
        },
      );
    } catch (error) {
      if (!(error instanceof StepRefused)) {
        await this.reopen(id);
        throw error;
      }
      return this.close(actor, plan, 'failed', failureOf(error));
    }
    const executed = await this.load(id, actor);
    await this.tell({ plan: executed, decision: 'executed' });
    return executed;
  }

  // The person changes what a waiting step writes before deciding (a value
  // on the card): the values of a record it creates or updates. The whole
  // plan is rehearsed again with them, so a value the step would be refused
  // for is refused now, naming the step, and the plan keeps its revision;
  // otherwise every step's check is the new rehearsal's and the revision
  // moves on, so a card still showing the old plan cannot carry it out.
  async revise(
    actor: Actor,
    id: string,
    input: { revision: number; position: number; values: Row },
  ): Promise<PlanView> {
    const plan = await this.decidable(actor, id, input.revision);
    const target = plan.steps.find((step) => step.position === input.position);
    if (
      !target ||
      (target.op !== 'record.create' &&
        target.op !== 'record.update' &&
        target.op !== 'lead.release')
    )
      throw new CrmError('invalidInput', 400, 'position');
    // A release's reason is the one thing of it the person may reword; a
    // record's values, any of them.
    const params =
      target.op === 'lead.release'
        ? {
            ...target.params,
            reason: toText(input.values.reason ?? target.params.reason),
          }
        : {
            ...target.params,
            values: { ...object(target.params.values), ...input.values },
          };
    const steps: PlanStepInput[] = plan.steps.map((step) => ({
      op: step.op,
      ...(step.ref ? { ref: step.ref } : {}),
      params: step.position === input.position ? params : step.params,
    }));
    const checks = await this.rehearse(actor, steps);
    for (const [index, step] of plan.steps.entries()) {
      if (
        checks[index]?.mail &&
        !isDeepStrictEqual(checks[index]?.mail, step.check?.mail)
      )
        throw new CrmError('conflict', 409);
    }
    const now = new Date().toISOString();
    await this.service.database.transaction(async ({ query }) => {
      const moved = await query
        .updateTable('crmPlans')
        .set({ revision: plan.revision + 1, updatedAt: now })
        .where('id', '=', id)
        .where('status', '=', 'pending')
        .where('revision', '=', plan.revision)
        .execute();
      if (Number(moved.updatedCount ?? 0) !== 1)
        throw new CrmError('conflict', 409);
      for (const [index, step] of plan.steps.entries()) {
        const check = checks[index];
        await query
          .updateTable('crmPlanRows')
          .set({
            ...(step.position === input.position
              ? { params: JSON.stringify(params) }
              : {}),
            baseline: JSON.stringify(baselineOf(check)),
            check: JSON.stringify(check),
            targets: check?.id ? `${check.entity}:${check.id}` : null,
          })
          .where('id', '=', step.id)
          .execute();
      }
    });
    return this.get(actor, id);
  }

  async void(
    actor: Actor,
    id: string,
    revision: number,
    verifySession?: () => Promise<Actor>,
  ): Promise<PlanView> {
    const plan = await this.decidable(actor, id, revision);
    const step = mailboxPlanStep(plan);
    if (step) {
      if (!verifySession) throw new CrmError('forbidden', 403);
      await verifySession();
      await this.draftSourceOf(
        actor,
        toText(step.params.accountId),
        step.params.source,
      );
    }
    return this.close(actor, plan, 'voided', null);
  }

  // Pending plans a day old expire; stored before every decision.
  async expireDue(): Promise<number> {
    const now = new Date().toISOString();
    const result = await this.service.database
      .query()
      .updateTable('crmPlans')
      .set({ status: 'expired', updatedAt: now })
      .where('status', '=', 'pending')
      .where('expiresAt', '<', now)
      .execute();
    return Number(result.updatedCount ?? 0);
  }

  private async decidable(
    actor: Actor,
    id: string,
    revision: number,
  ): Promise<PlanView> {
    await this.expireDue();
    const plan = await this.get(actor, id);
    if (plan.status !== 'pending')
      throw new CrmError(
        plan.status === 'expired' ? 'planExpired' : 'planDecided',
        409,
      );
    if (plan.revision !== revision) throw new CrmError('conflict', 409);
    return plan;
  }

  // Ends a plan that did not run (voided, stale, failed) and tells the
  // conversation.
  private async close(
    actor: Actor,
    plan: PlanView,
    status: 'voided' | 'stale' | 'failed',
    failure: Row | null,
  ): Promise<PlanView> {
    const now = new Date().toISOString();
    await this.service.database
      .query()
      .updateTable('crmPlans')
      .set({
        status,
        deciderUserId: actor.id,
        decidedAt: now,
        failure: failure ? JSON.stringify(failure) : null,
        updatedAt: now,
      })
      .where('id', '=', plan.id)
      .execute();
    const closed = await this.load(plan.id, actor);
    await this.tell({ plan: closed, decision: status });
    return closed;
  }

  private async reopen(id: string): Promise<void> {
    await this.service.database
      .query()
      .updateTable('crmPlans')
      .set({ status: 'pending', updatedAt: new Date().toISOString() })
      .where('id', '=', id)
      .where('status', '=', 'executing')
      .execute();
  }

  private async tell(outcome: PlanOutcome): Promise<void> {
    await this.onDecided?.(outcome).catch(() => undefined);
  }

  // The first step whose record changed since the plan was made.
  private async staleStep(
    actor: Actor,
    steps: PlanStepView[],
  ): Promise<Row | null> {
    for (const step of steps) {
      const baseline = step.check ? baselineOf(step.check) : null;
      if (!baseline?.updatedAt) continue;
      const current = await this.service
        .get(actor, baseline.entity, baseline.id)
        .catch(() => null);
      if (!current || iso(current.updatedAt) !== baseline.updatedAt)
        return { position: step.position, code: 'stale' };
    }
    return null;
  }

  // The plan as stored; with the reader, the names its steps refer to.
  private async load(id: string, actor?: Actor): Promise<PlanView> {
    const query = this.service.database.query();
    const plan = await query
      .selectFrom('crmPlans')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!plan) throw new CrmError('notFound', 404);
    const rows = await query
      .selectFrom('crmPlanRows')
      .selectAll()
      .where('planId', '=', id)
      .orderBy('position', 'asc')
      .execute();
    const view: PlanView = {
      id: toText(plan.id),
      title: toText(plan.title),
      summary: plan.summary == null ? null : toText(plan.summary),
      // Expired once its time has passed, whether or not stored so yet.
      status:
        toText(plan.status) === 'pending' &&
        (iso(plan.expiresAt) ?? '') < new Date().toISOString()
          ? 'expired'
          : (toText(plan.status) as PlanStatus),
      revision: Number(plan.revision),
      proposerUserId: toText(plan.proposerUserId),
      agentId: plan.agentId == null ? null : toText(plan.agentId),
      agentName: plan.agentName == null ? null : toText(plan.agentName),
      runId: plan.runId == null ? null : toText(plan.runId),
      conversationId:
        plan.conversationId == null ? null : toText(plan.conversationId),
      deciderUserId:
        plan.deciderUserId == null ? null : toText(plan.deciderUserId),
      decidedAt: iso(plan.decidedAt),
      failure: json(plan.failure),
      expiresAt: iso(plan.expiresAt) ?? '',
      createdAt: iso(plan.createdAt) ?? '',
      steps: rows.map((row) => ({
        id: toText(row.id),
        position: Number(row.position),
        op: toText(row.op) as PlanOp,
        ref: row.ref == null ? null : toText(row.ref),
        params: json(row.params) ?? {},
        check: json(row.check) as StepCheck | null,
        ...publicStepReceipt(row),
      })),
      titles: {},
    };
    return actor ? (await this.named(actor, [view]))[0] : view;
  }

  // The plans with the titles of the records their steps' values name
  // (relation fields, old and new), resolved in one round for them all as
  // the reader may read them, so the card links each by its name.
  private async named(actor: Actor, plans: PlanView[]): Promise<PlanView[]> {
    const named = new Map<PlanView, Set<string>>();
    const extra: Partial<Record<Entity, string[]>> = {};
    for (const plan of plans) {
      const ids = new Set<string>();
      for (const step of plan.steps) {
        const fields = definitions[step.check?.entity as Entity]?.fields ?? [];
        for (const change of step.check?.changes ?? []) {
          const relation = fields.find((f) => f.key === change.field)?.relation;
          if (!relation || relation === 'users') continue;
          for (const value of [change.from, change.to].flat()) {
            const id = typeof value === 'string' ? value : '';
            if (!id || id.startsWith('$')) continue;
            ids.add(id);
            (extra[relation] ??= []).push(id);
          }
        }
      }
      named.set(plan, ids);
    }
    const { titles } = Object.keys(extra).length
      ? await resolveTitles(this.service, actor, {}, extra)
      : { titles: {} as Record<string, string> };
    return plans.map((plan) => ({
      ...plan,
      titles: Object.fromEntries(
        [...(named.get(plan) ?? [])]
          .filter((id) => id in titles)
          .map((id) => [id, titles[id]]),
      ),
    }));
  }

  // The mailbox each email of the steps goes from, as the person: the one
  // the step names, else the only unambiguous choice. Read before the
  // transaction opens, the Mail plugin reading with connections of its own.
  private async sendersOf(
    actor: Actor,
    steps: { op: PlanOp; params: Row; position: number }[],
  ): Promise<Map<number, Sender>> {
    const senders = new Map<number, Sender>();
    for (const step of steps) {
      if (step.op !== 'mail.send' && step.op !== 'mail.draft') continue;
      try {
        const sender = await this.senderOf(actor, step.params);
        if (step.op === 'mail.draft' && step.params.source !== undefined) {
          if (
            !toText(step.params.accountId ?? '').trim() ||
            !toText(step.params.identityId ?? '').trim()
          )
            throw new CrmError('invalidInput', 400, 'source');
          sender.draftSource = await this.draftSourceOf(
            actor,
            sender.accountId,
            step.params.source,
          );
        }
        senders.set(step.position, sender);
      } catch (error) {
        throw new StepRefused(step.position, error);
      }
    }
    return senders;
  }

  private async sendingAccount(actor: Actor, wanted: string) {
    const mail = this.workers.mail?.();
    if (!mail) throw new CrmError('noMailbox', 409);
    const context = { actorId: actor.id, locale: actor.locale };
    const [accounts, providers] = await Promise.all([
      mail.listAccounts(context),
      mail.listProviders(),
    ]);
    // As the mail pages offer them (client mail.tsx, sendable).
    const sending = accounts.filter(
      (account) =>
        account.status === 'active' &&
        account.provider.type !== 'office-gmail' &&
        providers.some(
          (provider) =>
            provider.type === account.provider.type &&
            provider.name === account.provider.name &&
            provider.capabilities.send === true,
        ),
    );
    const account = wanted
      ? sending.find((item) => item.id === wanted)
      : sending.length === 1
        ? sending[0]
        : undefined;
    if (!account)
      throw new CrmError('noMailbox', 409, wanted ? 'accountId' : undefined);
    return { mail, context, account };
  }

  private async senderOf(actor: Actor, params: Row): Promise<Sender> {
    const { mail, context, account } = await this.sendingAccount(
      actor,
      toText(params.accountId ?? '').trim(),
    );
    const [identities, signatures] = await Promise.all([
      mail.listIdentities(context, account.id),
      mail.listSignatures(context, account.id),
    ]);
    const available = identities.filter(
      (item) => item.canSend && item.accountId === account.id,
    );
    const alias = toText(params.identityId ?? '').trim();
    const matches = alias
      ? available.filter((item) => item.id === alias)
      : available;
    const identity = matches.length === 1 ? matches[0] : undefined;
    if (!identity) throw new CrmError('noMailbox', 409, 'identityId');
    const defaults = signatures.filter(
      (item) => item.accountId === account.id && item.isDefault,
    );
    if (
      defaults.length > 1 ||
      (defaults[0]?.html && !defaults[0]?.text?.trim())
    )
      throw new CrmError('noMailbox', 409, 'signatureId');
    const signature = defaults[0];
    const stamp = createHash('sha256')
      .update(
        JSON.stringify([
          actor.id,
          account.id,
          account.provider.type,
          account.provider.name,
          identity.id,
          identity.address,
          identity.displayName,
          signature?.id,
          signature?.updatedAt,
          signature?.text,
          signature?.html,
        ]),
      )
      .digest('hex');
    return {
      stamp,
      signature: signature?.text ?? '',
      accountId: account.id,
      identityId: identity.id,
      address: identity.address,
      displayName: identity.displayName,
    };
  }

  private async draftSourceOf(actor: Actor, accountId: string, input: unknown) {
    const service = this.workers.mail?.();
    if (!service || !(await actor.scope.can(MAIL_ACCESS.workspace)))
      throw new CrmError('forbidden', 403);
    return readDraftSource(
      service,
      { actorId: actor.id, locale: actor.locale },
      accountId,
      input,
    );
  }

  private async handoffDraft(
    actor: Actor,
    sender: Sender,
    mail: PlanMail,
    row: { planId: string; id: string },
    original: ReturnType<typeof baselineOf>,
    linked?: LinkedRecipient,
  ): Promise<void> {
    let result: Row;
    let attempted = false;
    let proof:
      { stamp: string; accountId: string; identityId: string } | undefined;
    let status: PlanStepView['status'] = 'failed';
    try {
      const service = this.workers.mail?.();
      if (!service) throw new CrmError('noMailbox', 409);
      const current = await this.senderOf(actor, {
        accountId: sender.accountId,
        identityId: sender.identityId,
      });
      if (current.stamp !== sender.stamp) throw new CrmError('noMailbox', 409);
      const query = this.service.database.query();
      if (
        (await recipientStamp(this.service, actor, query, mail, linked)) !==
        mail.recipientStamp
      )
        throw new CrmError('conflict', 409);
      const source = mail.source
        ? await this.draftSourceOf(actor, sender.accountId, mail.source)
        : undefined;
      if (!isDeepStrictEqual(source?.check, mail.source))
        throw new CrmError('conflict', 409, 'source');
      const key = planDraftKey(row);
      const binding = {
        stamp: draftHandoffStamp(actor.id, key, mail, original),
        accountId: sender.accountId,
        identityId: sender.identityId,
      };
      // An injected Mail adapter can save drafts without exposing native
      // storage. Only the native store provides the evidence for readback.
      if (
        typeof service.getMessage === 'function' &&
        (await this.service.database.builder().hasCollection('mailMessages'))
      ) {
        await this.service.database.transaction(
          async ({ query: transaction }) => {
            // A pre-existing native draft is not evidence that this handoff ran.
            if (await planDraftCandidate(transaction, sender.accountId, key))
              throw new CrmError('conflict', 409);
            const recorded = await transaction
              .updateTable('crmPlanRows')
              .set({
                result: JSON.stringify({
                  ...unknownDraftReceipt,
                  draftHandoff: binding,
                }),
              })
              .where('planId', '=', row.planId)
              .where('id', '=', row.id)
              .where('status', '=', 'failed')
              .where('op', '=', 'mail.draft')
              .execute();
            if (Number(recorded.updatedCount ?? 0) !== 1)
              throw new CrmError('conflict', 409);
          },
        );
        proof = binding;
      }
      attempted = true;
      const saved = await service.saveDraft(
        { actorId: actor.id, locale: actor.locale },
        {
          accountId: sender.accountId,
          identityId: sender.identityId,
          signatureId: null,
          to: mail.to.map((address) => ({ address })),
          cc: mail.cc.map((address) => ({ address })),
          subject: mail.subject,
          text: mail.text,
          draftKey: key,
          idempotencyKey: key,
          draftRevision: 1,
          ...(mail.source?.kind === 'reply'
            ? { inReplyToMessageId: mail.source.messageId }
            : {}),
          ...(mail.source?.kind === 'forward'
            ? { forwardOfMessageId: mail.source.messageId }
            : {}),
        },
      );
      if (
        !saved.draft ||
        saved.accountId !== sender.accountId ||
        saved.draftConflict ||
        !saved.id ||
        (source &&
          !matchesPlanDraft(
            saved,
            { ...sender, id: saved.id, key },
            mail,
            source,
          ))
      )
        throw new CrmError('mailFailed', 502);
      status = 'done';
      result = { draftId: saved.id, draftRevision: saved.draftRevision };
    } catch (error) {
      result = attempted
        ? { ...unknownDraftReceipt, ...(proof ? { draftHandoff: proof } : {}) }
        : { code: error instanceof CrmError ? error.code : 'mailFailed' };
    }
    await this.service.database
      .query()
      .updateTable('crmPlanRows')
      .set({ status, result: JSON.stringify(result) })
      .where('planId', '=', row.planId)
      .where('id', '=', row.id)
      .execute();
  }

  // Sends a confirmed plan's email once its changes are committed, as the
  // person, and writes how that went on its step: sent (or queued by the
  // provider), or failed, the rest of the plan standing either way.
  private async handoffMail(
    actor: Actor,
    sender: Sender,
    mail: PlanMail,
    row: { planId: string; id: string },
    linked?: LinkedRecipient,
  ): Promise<void> {
    let result: Row;
    let awaitingResponse = false;
    let status: PlanStepView['status'] = 'done';
    try {
      const service = this.workers.mail?.();
      if (!service) throw new CrmError('noMailbox', 409);
      // Recheck the exact alias after commit, even if a different account
      // or default identity became available during the transaction.
      const current = await this.senderOf(actor, {
        accountId: sender.accountId,
        identityId: sender.identityId,
      });
      if (current.stamp !== sender.stamp) throw new CrmError('noMailbox', 409);
      const context = { actorId: actor.id, locale: actor.locale };
      const input = {
        accountId: sender.accountId,
        identityId: sender.identityId,
        // The approved plain text already includes the signature.
        signatureId: null,
        to: mail.to.map((address) => ({ address })),
        cc: mail.cc.map((address) => ({ address })),
        subject: mail.subject,
        text: mail.text,
      };
      const currentRecipients = await recipientStamp(
        this.service,
        actor,
        this.service.database.query(),
        mail,
        linked,
      );
      if (currentRecipients !== mail.recipientStamp)
        throw new CrmError('conflict', 409);
      const key = `crm-plan:${row.planId}:${row.id}`;
      awaitingResponse = true;
      const submission = await service.sendMessage(context, {
        ...input,
        idempotencyKey: key,
      });
      if (!submission.id || submission.accountId !== sender.accountId)
        throw new CrmError('mailFailed', 502);
      const delivery = deliveryResult(mail, submission);
      awaitingResponse = false;
      result = { submissionId: submission.id, ...delivery };
      if (['unknown', 'failed', 'cancelled'].includes(delivery.delivery)) {
        status = 'failed';
        result.code = 'mailFailed';
      } else await this.workers.mailSent?.(actor.id).catch(() => undefined);
    } catch (error) {
      status = 'failed';
      result = {
        code: error instanceof CrmError ? error.code : 'mailFailed',
        ...(awaitingResponse ? { delivery: 'unknown' } : {}),
      };
    }
    await this.service.database
      .query()
      .updateTable('crmPlanRows')
      .set({ status, result: JSON.stringify(result) })
      .where('id', '=', row.id)
      .execute();
  }

  // One step, inside the transaction `query` belongs to, as `actor`; what
  // it does to its record. What the change starts besides (a follow-up, a
  // notification, an email) waits for the commit through the prepared
  // actor.
  private async runStep(
    actor: Actor,
    query: QueryAdapter,
    step: PlanStepInput,
    position: number,
    refs: Map<string, string>,
    context: StepContext,
  ): Promise<StepCheck> {
    const params = resolveRefs(step.params, refs);
    const remember = (id: string) => {
      refs.set(`$${toText(position)}`, id);
      if (step.ref)
        refs.set(step.ref.startsWith('$') ? step.ref : `$${step.ref}`, id);
    };
    const after = (callback: () => Promise<void> | void) =>
      actor.after?.(async () => {
        await callback();
      });
    switch (step.op) {
      case 'record.create': {
        const entity = asEntity(toText(params.entity));
        const values = object(params.values);
        const record = await this.service.save(
          actor,
          entity,
          values,
          undefined,
          query,
        );
        remember(record.id);
        after(() =>
          afterCreate(
            this.service,
            this.workers,
            actor,
            entity,
            record,
            params.followUp !== false,
          ),
        );
        return {
          entity,
          id: null,
          name: toText(record.name),
          changes: Object.entries(values).map(([field, to]) => ({
            field,
            from: null,
            to,
          })),
        };
      }
      case 'record.update': {
        const entity = asEntity(toText(params.entity));
        const id = toText(params.id);
        const values = object(params.values);
        const before = await this.service.get(
          actor,
          entity,
          id,
          query,
          'update',
        );
        const hooked = await beforeUpdate(
          this.service,
          actor,
          entity,
          id,
          query,
        );
        const record = await this.service.save(
          actor,
          entity,
          values,
          id,
          query,
        );
        after(() =>
          afterUpdate(this.service, actor, entity, id, hooked, record),
        );
        return checkOf(entity, before, values);
      }
      case 'lead.convert': {
        const id = toText(params.leadId);
        const before = await this.service.get(actor, 'leads', id, query);
        const lead = await convertLead(
          this.service,
          actor,
          id,
          object(params.conversion),
          query,
        );
        if (lead.convertedOpportunityId && params.followUp !== false)
          after(() =>
            this.service.opportunityOpened?.(
              actor,
              toText(lead.convertedOpportunityId),
            ),
          );
        return checkOf('leads', before, { status: 'converted' });
      }
      // The lead pool (lead-pool.ts): the person takes a lead nobody owns,
      // or gives one back with the reason the next owner reads.
      case 'lead.claim': {
        const id = toText(params.leadId);
        const before = await this.service.get(actor, 'leads', id, query);
        await claimLead(this.service, actor, id, query);
        return checkOf('leads', before, { ownerId: actor.id });
      }
      case 'lead.release': {
        const id = toText(params.leadId);
        const before = await this.service.get(actor, 'leads', id, query);
        await releaseLead(this.service, actor, id, params.reason, query);
        const check = checkOf('leads', before, { ownerId: null });
        check.changes.push({
          field: 'reason',
          from: null,
          to: toText(params.reason).trim(),
        });
        return check;
      }
      case 'comment.create': {
        const entity = asEntity(toText(params.entity));
        const id = toText(params.id);
        const record = await this.service.get(actor, entity, id, query);
        await this.service.addCommentIn(
          actor,
          query,
          entity,
          id,
          params.text,
          params.mentions,
        );
        return {
          entity,
          id,
          name: toText(record.name),
          changes: [{ field: 'comment', from: null, to: params.text }],
        };
      }
      case 'task.recordOutcome': {
        const id = toText(params.taskId);
        const before = await this.service.get(
          actor,
          'tasks',
          id,
          query,
          'update',
        );
        if (before.status !== 'open') throw new CrmError('taskChanged', 409);
        const values: Row = {
          status: 'completed',
          ...(toText(params.outcome ?? '').trim()
            ? { result: toText(params.outcome).trim() }
            : {}),
        };
        const record = await this.service.save(
          actor,
          'tasks',
          values,
          id,
          query,
        );
        if (params.followUp !== false)
          after(() => this.service.taskCompleted?.(actor, record));
        return checkOf('tasks', before, values);
      }
      case 'approval.submit':
      case 'approval.withdraw': {
        const id = toText(params.approvalId);
        const before = await this.service.get(actor, 'approvals', id, query);
        const record = await this.service.approvalAction(
          actor,
          id,
          step.op === 'approval.submit' ? 'submit' : 'withdraw',
          toText(params.comment ?? ''),
          query,
        );
        return checkOf('approvals', before, { status: record.status });
      }
      // The approver's decision, with the comment the applicant reads; the
      // CRM checks they are its approver, as on the approval's page.
      case 'approval.decide': {
        const id = toText(params.approvalId);
        const decision = toText(params.decision);
        if (decision !== 'approve' && decision !== 'reject')
          throw new CrmError('invalidInput', 400, 'decision');
        const comment = toText(params.comment ?? '').trim();
        const before = await this.service.get(actor, 'approvals', id, query);
        const record = await this.service.approvalAction(
          actor,
          id,
          decision,
          comment,
          query,
        );
        const check = checkOf('approvals', before, { status: record.status });
        if (comment)
          check.changes.push({ field: 'comment', from: null, to: comment });
        return check;
      }
      // A follow-up's or a task preparation's card decided as its own
      // buttons would: accepting takes what the card proposes as it stands.
      case 'suggestion.decide': {
        const entity = toText(params.entity);
        if (!['leads', 'opportunities', 'tasks'].includes(entity))
          throw new CrmError('invalidInput', 400, 'entity');
        const id = toText(params.recordId);
        const decision = params.decision === 'dismiss' ? 'dismiss' : 'accept';
        const before = await this.service.get(
          actor,
          entity as Entity,
          id,
          query,
        );
        const entry = await pendingSuggestion(
          query,
          entity,
          id,
          toText(params.entryId ?? ''),
        );
        const settings = await this.service.settings(query);
        let taskId: unknown;
        if (entity === 'tasks') {
          const preparer = this.workers.tasks?.();
          if (!preparer) throw new CrmError('aiDisabled', 409);
          await preparer.decideIn(actor, query, settings, {
            taskId: id,
            entryId: entry.id,
            decision,
          });
        } else if (entity === 'leads') {
          const evaluator = this.workers.leads();
          if (!evaluator) throw new CrmError('aiDisabled', 409);
          const verdict = object(entry.ai.result);
          taskId = (
            await evaluator.decideIn(actor, query, settings, {
              leadId: id,
              entryId: entry.id,
              decision,
              // The web findings, all ticked as on the card.
              fields: entry.ai.enrichedAt ? [] : fieldsOf(verdict.enrich),
            })
          ).ai.taskId;
        } else {
          const evaluator = this.workers.opportunities();
          if (!evaluator) throw new CrmError('aiDisabled', 409);
          const verdict = object(entry.ai.result);
          taskId = (
            await evaluator.decideIn(actor, query, settings, {
              opportunityId: id,
              entryId: entry.id,
              decision,
              // The card's own: every update and finding ticked, every
              // approval kept with its default approver, every contact.
              fields: [
                ...fieldsOf(verdict.updates),
                ...(entry.ai.enrichedAt ? [] : fieldsOf(verdict.enrich)),
              ],
              approvals: Array.isArray(verdict.approvals)
                ? verdict.approvals.map((_, index) => ({ index }))
                : [],
            })
          ).ai.taskId;
        }
        const after = await this.service.get(
          actor,
          entity as Entity,
          id,
          query,
        );
        const fields = new Set(
          definitions[entity as Entity].fields.map((field) => field.key),
        );
        const check = checkOf(
          entity as Entity,
          before,
          Object.fromEntries(
            Object.entries(after).filter(([field]) => fields.has(field)),
          ),
        );
        const task = taskId
          ? await this.service
              .get(actor, 'tasks', toText(taskId), query)
              .catch(() => null)
          : null;
        check.changes = [
          {
            field: 'suggestion',
            from: null,
            to: toText(object(entry.ai.result).summary ?? ''),
          },
          ...check.changes,
          ...(task
            ? [{ field: 'nextTask', from: null, to: toText(task.name) }]
            : []),
        ];
        return check;
      }
      // An email from the person's own mailbox, sent once the plan is
      // carried out and committed; the record it concerns, if named, must
      // be one they read.
      case 'mail.draft':
      case 'mail.send': {
        const sender = context.senders.get(position);
        if (!sender) throw new CrmError('noMailbox', 409);
        const mail: PlanMail = {
          senderStamp: sender.stamp,
          from: sender.address,
          to: addressesOf(params.to),
          cc: addressesOf(params.cc),
          subject: toText(params.subject ?? '').trim(),
          text: toText(params.text ?? '').trim(),
          ...(sender.draftSource ? { source: sender.draftSource.check } : {}),
        };
        if (sender.draftSource)
          assertReplyRecipients(sender.draftSource, mail.to);
        if (!mail.to.length) throw new CrmError('required', 400, 'to');
        if (!mail.subject) throw new CrmError('required', 400, 'subject');
        if (!mail.text) throw new CrmError('required', 400, 'text');
        if (/[\r\n]/u.test(mail.subject))
          throw new CrmError('invalidInput', 400, 'subject');
        if (params.recordId !== undefined && !params.entity)
          throw new CrmError('invalidInput', 400, 'entity');
        if (params.entity && !toText(params.recordId ?? '').trim())
          throw new CrmError('invalidInput', 400, 'recordId');
        if (sender.signature) mail.text += '\n\n' + sender.signature;
        const entity = params.entity ? asEntity(toText(params.entity)) : null;
        const record =
          entity && params.recordId
            ? await this.service.get(
                actor,
                entity,
                toText(params.recordId),
                query,
              )
            : null;
        const linked: LinkedRecipient | undefined =
          (entity === 'contacts' || entity === 'leads') && record
            ? { entity, id: toText(record.id) }
            : undefined;
        mail.recipientStamp = await recipientStamp(
          this.service,
          actor,
          query,
          mail,
          linked,
          context.requester,
        );
        const row = context.row;
        if (row && !isDeepStrictEqual(context.approved, mail))
          throw new CrmError('conflict', 409);
        const check: StepCheck = {
          entity: entity ?? 'contacts',
          id: record ? toText(record.id) : null,
          name: record ? toText(record.name) : '',
          updatedAt: record ? iso(record.updatedAt) : null,
          changes: [],
          mail,
        };
        if (row)
          after(() =>
            step.op === 'mail.draft'
              ? this.handoffDraft(
                  context.requester,
                  sender,
                  mail,
                  row,
                  baselineOf(check),
                  linked,
                )
              : this.handoffMail(context.requester, sender, mail, row, linked),
          );
        return check;
      }
    }
  }
}

function mailboxPlanStep(plan: PlanView) {
  return plan.steps.find((step) => step.params.nativeMailboxPlan === true);
}

function mailboxPlanTarget(accountId: string, messageId: string, kind: string) {
  return (
    'mailDraft:' +
    createHash('sha256')
      .update(JSON.stringify([accountId, messageId, kind]))
      .digest('hex')
  );
}

function canQuoteOriginal(source: BoundDraftSource) {
  return Boolean(source.original.text?.trim() || !source.original.html?.trim());
}

function forwardedText(comment: string, source: BoundDraftSource) {
  if (!canQuoteOriginal(source))
    throw new CrmError('invalidInput', 400, 'source');
  const original = source.original.text?.trim();
  return original
    ? comment +
        '\n\n' +
        original
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n')
    : comment;
}

// The waiting suggestion a step decides: the one it names, else the
// record's newest.
async function pendingSuggestion(
  query: QueryAdapter,
  entity: string,
  recordId: string,
  entryId: string,
) {
  let select = query
    .selectFrom('crmHistory')
    .selectAll()
    .where('entity', '=', entity)
    .where('recordId', '=', recordId)
    .where('action', '=', 'ai');
  select = entryId
    ? select.where('id', '=', entryId)
    : select.where('aiStatus', '=', 'pending');
  const row = await select.orderBy('createdAt', 'desc').executeTakeFirst();
  if (!row) throw new CrmError('evaluationDecided', 409);
  const entry = readEntry<Row>(row);
  if (entry.status !== 'pending' || !entry.ai.result)
    throw new CrmError('evaluationDecided', 409);
  return entry;
}

// The fields a card's list proposes (`{ field }` each).
function fieldsOf(items: unknown): string[] {
  return Array.isArray(items)
    ? items.map((item) => toText(object(item).field)).filter(Boolean)
    : [];
}

// Addresses as a step gives them: a list, or one string split at commas.
function addressesOf(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : toText(value ?? '').split(/[,;]/u);
  return items
    .map((item) =>
      typeof item === 'object' && item
        ? toText(object(item).address ?? '')
        : toText(item),
    )
    .map((item) => item.trim())
    .filter(Boolean);
}

// What a step decides or changes that another plan's step must not do as
// well: a field of a record, a suggestion, an approval's state, mail to an
// address. A record a step creates conflicts with nothing, nor does a
// comment; a value naming a record the plan creates (`$1`) is left out.
function conflictKeys(step: Pick<PlanStepInput, 'op' | 'params'>): string[] {
  const p = step.params;
  const known = (...parts: unknown[]): string | null => {
    const texts = parts.map((part) => toText(part ?? ''));
    return texts.some((text) => !text || text.startsWith('$'))
      ? null
      : texts.join(':');
  };
  const keys: (string | null)[] = [];
  switch (step.op) {
    case 'record.update':
      for (const field of Object.keys(object(p.values)))
        keys.push(known(p.entity, p.id, field));
      break;
    case 'task.recordOutcome':
      keys.push(known('tasks', p.taskId, 'status'));
      break;
    case 'lead.convert':
      keys.push(known('leads', p.leadId, 'status'));
      break;
    case 'lead.claim':
    case 'lead.release':
      keys.push(known('leads', p.leadId, 'ownerId'));
      break;
    case 'approval.submit':
    case 'approval.withdraw':
    case 'approval.decide':
      keys.push(known('approvals', p.approvalId, 'status'));
      break;
    case 'suggestion.decide':
      keys.push(known('suggestion', p.entity, p.recordId));
      break;
    case 'mail.draft':
    case 'mail.send':
      if (p.nativeMailboxPlan === true) {
        const { kind, messageId } = object(p.source);
        keys.push(known('mailDraftSource', p.accountId, messageId, kind));
        break;
      }
      for (const address of [...addressesOf(p.to), ...addressesOf(p.cc)])
        keys.push(known('mail', address.toLowerCase()));
      break;
    default:
      break;
  }
  return keys.filter((key): key is string => Boolean(key));
}

// A later step names a record an earlier one created by `$<position>` or
// its ref, wherever an id goes.
function resolveRefs(value: Row, refs: Map<string, string>): Row {
  const walk = (item: unknown): unknown => {
    if (typeof item === 'string' && refs.has(item)) return refs.get(item);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object')
      return Object.fromEntries(
        Object.entries(item).map(([key, inner]) => [key, walk(inner)]),
      );
    return item;
  };
  return walk(value) as Row;
}

// What a change does to an existing record: each field that differs.
function checkOf(entity: Entity, before: Row, values: Row): StepCheck {
  return {
    entity,
    id: toText(before.id),
    // A lead by its title, as everywhere else ("Name / Company"); the other
    // records' titles need their company looked up, so their own name.
    name: entity === 'leads' ? titleOf(entity, before) : toText(before.name),
    changes: Object.entries(values)
      .filter(
        ([field, to]) =>
          JSON.stringify(before[field] ?? null) !== JSON.stringify(to ?? null),
      )
      .map(([field, to]) => ({ field, from: before[field] ?? null, to })),
    updatedAt: iso(before.updatedAt),
  };
}

function baselineOf(
  check: StepCheck | undefined,
): { entity: Entity; id: string; updatedAt: string } | null {
  return check?.id && check.updatedAt
    ? { entity: check.entity, id: check.id, updatedAt: check.updatedAt }
    : null;
}

function failureOf(error: StepRefused): Row {
  const cause = error.cause;
  return cause instanceof CrmError
    ? {
        position: error.position,
        code: cause.code,
        ...(cause.field ? { field: cause.field } : {}),
        ...(cause.detail ? { detail: cause.detail } : {}),
      }
    : { position: error.position, code: 'serverError' };
}

// A refused step, as the agent reads it: which step, and the CRM's reason.
function refusal(error: StepRefused): unknown {
  const cause = error.cause;
  if (!(cause instanceof CrmError)) return cause;
  return new CrmError(
    'planStepRefused',
    400,
    `steps.${toText(error.position)}`,
    `${cause.code}${cause.field ? `: ${cause.field}` : ''}`,
  );
}

export const crmPlansToken: ServiceToken<CrmPlans> =
  createServiceToken<CrmPlans>('crm/plans');
