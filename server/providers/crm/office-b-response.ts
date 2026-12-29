import { createHash } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { digest } from './c-profile.js';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import { readOfficeBEvent } from './office-b-events.js';
import { officeEffectIdentity } from './office-b-identity.js';
import { questionSchema, runAnswer } from './office-b-question.js';
import {
  isolatedOfficeStep,
  type OfficeEntry,
  type OfficeTestPort,
} from './office-b-runtime.js';
import type { OfficeBRunState } from './office-b-transitions.js';
import { recordEditorRevision } from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const ref = officeRun.shape.runId;
const text = z.string().trim().min(1).max(4000);
const address = z
  .email()
  .refine((value) => /\.(test|example|invalid)$/i.test(value));
const rule = z.strictObject({
  id: ref,
  label: z.string().trim().min(1).max(256),
  phrases: z.array(text).min(1).max(20),
  taskTitle: text,
  draftText: text,
});

export const officeResponsePlan = z.strictObject({
  scope: z.literal('synthetic'),
  // The trusted reader binds the evidence to the incoming message and case.
  message: z.strictObject({
    id: ref,
    version: ref,
    accountId: ref,
    threadId: ref,
    caseId: ref,
    companyId: ref,
    contactId: ref,
    address,
    subject: z.string().trim().min(1).max(500),
    text,
  }),
  policy: z.strictObject({
    definitionId: ref,
    definitionRevision: z.number().int().positive(),
    ruleRevision: ref,
    agentId: ref,
    agentRevision: ref,
    rules: z.array(rule).min(1).max(12),
    dueAt: z.iso.datetime({ offset: true }),
    zone: ref,
    questionTtlMs: z
      .number()
      .int()
      .min(1000)
      .max(24 * 60 * 60 * 1000),
  }),
});
type Plan = z.infer<typeof officeResponsePlan>;
type Rule = z.infer<typeof rule>;
type Question = z.infer<typeof questionSchema>;
type Answer = z.infer<typeof runAnswer>;

const stepId = 'classifyCustomerResponse';

export interface OfficeResponsePort extends OfficeTestPort {
  // A test adapter reads its pre-approved fixture on the same connection.
  readResponse(q: QueryAdapter, run: OfficeRun): Promise<unknown>;
}

const hash = (parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export function officeResponseApprovalId(run: OfficeRun, value: unknown) {
  return hash([
    'office-b-response',
    officeEffectIdentity(run),
    officeResponsePlan.parse(value),
  ]);
}

const outputNames = {
  classification: 'office-b-test-classification',
  taskProposal: 'office-b-test-task-proposal',
  draft: 'office-b-test-personal-draft',
} as const;

const evidence = z.strictObject({
  messageId: ref,
  messageVersion: ref,
  accountId: ref,
  threadId: ref,
  caseId: ref,
  companyId: ref,
  contactId: ref,
});
const output = {
  classification: z.strictObject({
    id: ref,
    ruleId: ref,
    label: text,
    method: z.enum(['rule', 'person']),
    answerId: z.uuid().optional(),
    definitionId: ref,
    definitionRevision: z.number().int().positive(),
    ruleRevision: ref,
    agentId: ref,
    agentRevision: ref,
    evidence,
  }),
  taskProposal: z.strictObject({
    id: ref,
    ownerId: ref,
    caseId: ref,
    title: text,
    dueAt: z.iso.datetime({ offset: true }),
    zone: ref,
    status: z.literal('proposal'),
  }),
  draft: z.strictObject({
    id: ref,
    ownerId: ref,
    accountId: ref,
    threadId: ref,
    inReplyTo: ref,
    recipient: address,
    subject: z.string().max(510),
    text,
    delivery: z.literal('localDraft'),
  }),
};

export type CompletedOfficeResponse = {
  status: 'completed';
  receipt: string;
} & {
  [K in keyof typeof output]: z.infer<(typeof output)[K]>;
};
type Result =
  | { status: 'ready' | 'running' | 'expired' }
  | { status: 'waiting'; stepId: string; question: Question }
  | CompletedOfficeResponse;

function conflict(): never {
  throw new CrmError('conflict', 409);
}

function deny(): never {
  throw new CrmError('forbidden', 403);
}

const assignment = z.object({ companyId: ref, contactId: ref });

async function verifiedPlan(
  q: QueryAdapter,
  run: OfficeRun,
  port: OfficeResponsePort,
) {
  const { binding, event, effect } = run;
  const source = await readOfficeBEvent(q, binding.mandateId, event);
  if (!source || source.origin !== 'synthetic' || source.source !== 'mail')
    deny();
  const plan = officeResponsePlan.safeParse(
    await port.readResponse(q, run),
  ).data;
  if (!plan) deny();
  const { message, policy } = plan;
  if (
    message.id !== source.messageId ||
    message.accountId !== source.accountId ||
    message.caseId !== effect.caseId ||
    policy.definitionId !== binding.definitionId ||
    policy.definitionRevision !== binding.revision ||
    new Set(policy.rules.map((r) => r.id)).size !== policy.rules.length
  )
    deny();
  try {
    new Intl.DateTimeFormat('en', { timeZone: policy.zone });
  } catch {
    deny();
  }

  const decision = await q
    .selectFrom('officeMessageTargets')
    .select('selection')
    .where('id', '=', digest(binding.actorId, event.accountId, event.eventId))
    .where('ownerId', '=', binding.actorId)
    .where('profileId', '=', binding.profileId)
    .where('accountId', '=', event.accountId)
    .where('messageId', '=', event.eventId)
    .executeTakeFirst();
  const selected = assignment.safeParse(jsonValue(decision?.selection)).data;
  if (
    selected?.companyId !== message.companyId ||
    selected.contactId !== message.contactId
  )
    deny();
  return plan;
}

function classify(plan: Plan) {
  const normalize = (value: string) =>
    value
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/gu, ' ')
      .trim()
      .replace(/[.!?]+$/u, '');
  const response = normalize(plan.message.text);
  if (!response) return;
  const matches = plan.policy.rules.filter(({ phrases }) =>
    phrases.some((phrase) => normalize(phrase) === response),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function artifactId(key: string, name: keyof typeof outputNames) {
  return hash([outputNames[name], key]);
}

function resultReceipt(key: string) {
  return hash(['office-b-test-response-receipt', key]);
}

async function readArtifact<K extends keyof typeof output>(
  q: QueryAdapter,
  key: string,
  name: K,
): Promise<z.infer<(typeof output)[K]>> {
  const id = artifactId(key, name);
  const head = await ledgerHead(q, id);
  const parsed = output[name].safeParse(head?.entry);
  if (
    head?.kind !== outputNames[name] ||
    head.revision !== 1 ||
    !parsed.success ||
    parsed.data.id !== id
  )
    conflict();
  return parsed.data as z.infer<(typeof output)[K]>;
}

async function readCompleted(
  q: QueryAdapter,
  key: string,
  receipt: string,
): Promise<CompletedOfficeResponse> {
  if (receipt !== resultReceipt(key)) conflict();
  return {
    status: 'completed',
    receipt,
    classification: await readArtifact(q, key, 'classification'),
    taskProposal: await readArtifact(q, key, 'taskProposal'),
    draft: await readArtifact(q, key, 'draft'),
  };
}

async function apply(
  q: QueryAdapter,
  key: string,
  run: OfficeRun,
  plan: Plan,
  selected: Rule,
  at: number,
  answer?: Answer,
) {
  const { message, policy } = plan;
  const { actorId: ownerId } = run.binding;
  if (Date.parse(policy.dueAt) <= at) deny();
  const records = {
    classification: output.classification.parse({
      id: artifactId(key, 'classification'),
      ruleId: selected.id,
      label: selected.label,
      method: answer ? 'person' : 'rule',
      ...(answer && { answerId: answer.answerId }),
      definitionId: policy.definitionId,
      definitionRevision: policy.definitionRevision,
      ruleRevision: policy.ruleRevision,
      agentId: policy.agentId,
      agentRevision: policy.agentRevision,
      evidence: {
        messageId: message.id,
        messageVersion: message.version,
        accountId: message.accountId,
        threadId: message.threadId,
        caseId: message.caseId,
        companyId: message.companyId,
        contactId: message.contactId,
      },
    }),
    taskProposal: output.taskProposal.parse({
      id: artifactId(key, 'taskProposal'),
      ownerId,
      caseId: message.caseId,
      title: selected.taskTitle,
      dueAt: policy.dueAt,
      zone: policy.zone,
      status: 'proposal',
    }),
    draft: output.draft.parse({
      id: artifactId(key, 'draft'),
      ownerId,
      accountId: message.accountId,
      threadId: message.threadId,
      inReplyTo: message.id,
      recipient: message.address,
      subject: 'Re: ' + message.subject,
      text: selected.draftText,
      delivery: 'localDraft',
    }),
  };

  for (const name of Object.keys(outputNames) as (keyof typeof outputNames)[]) {
    const record = records[name];
    await recordEditorRevision(q, record.id, 1, outputNames[name], record);
  }
  const receipt = resultReceipt(key);
  await readCompleted(q, key, receipt);
  return receipt;
}

// Only wired to a trusted isolated fixture. It has no provider or send path.
export function isolatedOfficeResponse(
  db: DatabaseManager,
  actor: Actor,
  input: OfficeRun,
  port: OfficeResponsePort,
  origin: OfficeEntry,
) {
  const run = officeRun.parse(input);
  const effectKey = officeEffectIdentity(run);
  const approvedPlans = new WeakMap<QueryAdapter, Plan>();
  async function approved(
    q: QueryAdapter,
    currentRun: OfficeRun,
    request?: string,
  ) {
    const plan = await verifiedPlan(q, currentRun, port);
    if (!request || request !== officeResponseApprovalId(currentRun, plan))
      deny();
    return plan;
  }

  const step = isolatedOfficeStep(
    db,
    actor,
    run,
    {
      now: () => port.now(),
      current: async (q, currentRun) => {
        const grant = await port.current(q, currentRun);
        if (!grant?.approved) return undefined;
        const plan = await approved(q, currentRun, grant.approvedRequestId);
        if (
          origin.via === 'chat' &&
          origin.conversationId !== plan.message.threadId
        )
          deny();
        approvedPlans.set(q, plan);
        return grant;
      },
    },
    origin,
  );

  function readPlan(q: QueryAdapter) {
    const plan = approvedPlans.get(q);
    if (!plan) deny();
    return plan;
  }

  async function readResult(
    q: QueryAdapter,
    state: OfficeBRunState | undefined,
  ): Promise<Result> {
    if (!state) return { status: 'ready' };
    if (state.status === 'waiting' && state.question?.form) {
      if (port.now() >= state.question.expiresAt) return { status: 'expired' };
      return { status: 'waiting', stepId, question: state.question.form };
    }
    if (state.status === 'completed' && state.receipts[0])
      return readCompleted(q, effectKey, state.receipts[0]);
    if (state.status === 'running') return { status: 'running' };
    return conflict();
  }

  const inspect = () => step.readLocal(readResult);

  return {
    inspect,
    // Only person-bound entries can open a reviewed native handoff. The
    // callback shares the original run, assignment and effect grant checks.
    withCompletedResponse: <T>(
      work: (q: QueryAdapter, result: CompletedOfficeResponse) => Promise<T>,
    ) => {
      if (origin.via === 'event') deny();
      return step.readLocal(async (q, state) => {
        const result = await readResult(q, state);
        if (result.status !== 'completed') conflict();
        return work(q, result);
      });
    },
    async start(): Promise<Result> {
      const preview = await step.readLocal(async (q, state) => ({
        result: await readResult(q, state),
        request: officeResponseApprovalId(run, readPlan(q)),
      }));
      if (
        preview.result.status !== 'ready' &&
        preview.result.status !== 'running'
      )
        return preview.result;
      let lease;
      try {
        lease = await step.reserve(preview.request);
      } catch (error) {
        if (error instanceof CrmError && error.status === 409) return inspect();
        throw error;
      }
      if (!lease) return inspect();
      const classification = await step.readLocal(async (q) =>
        classify(readPlan(q)),
      );
      if (classification) {
        await step.local(lease, async (q, key) => {
          const plan = readPlan(q);
          const selected = classify(plan);
          if (!selected || selected.id !== classification.id) conflict();
          return apply(q, key, run, plan, selected, port.now());
        });
      } else {
        await step.askLocal(lease, async (q, state) => {
          const plan = readPlan(q);
          if (classify(plan)) conflict();
          const id = hash([effectKey, stepId, state.revision]);
          const form = questionSchema.parse({
            id,
            revision: state.revision + 1,
            mode: 'selection',
            min: 1,
            max: 1,
            optionalText: true,
            prompt: 'Wie ist diese Kundenantwort einzuordnen?',
            reason:
              'Die freigegebene Regel ergibt keine eindeutige Einstufung.',
            options: plan.policy.rules.map((r) => ({
              id: r.id,
              label: r.label,
              consequence: r.taskTitle,
            })),
          });
          return {
            kind: 'ask',
            question: {
              id,
              stepId,
              form,
              options: plan.policy.rules.map((r) => r.id),
              expiresAt: port.now() + plan.policy.questionTtlMs,
              onInvalid: 'end',
            },
          };
        });
      }
      return inspect();
    },
    async answer(raw: unknown) {
      // Only a person acting in an allowed UI or chat can submit the decision.
      if (origin.via === 'event') deny();
      const answer = runAnswer.safeParse(raw).data;
      if (!answer) deny();
      await step.respondLocal(answer, async (q, key, state) => {
        const plan = readPlan(q);
        const accepted = state.response;
        if (!accepted) conflict();
        const selected = plan.policy.rules.find(
          (r) => r.id === accepted.optionIds[0],
        );
        if (!selected) deny();
        return apply(q, key, run, plan, selected, port.now(), accepted);
      });
      return inspect();
    },
  };
}
