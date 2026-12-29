import {
  questionSchema,
  runAnswer,
  validRunAnswer,
} from './office-b-question.js';
import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import { readOfficeBEvent } from './office-b-events.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';

const ref = officeRun.shape.runId;
const request = z.strictObject({
  id: ref,
  options: z.array(ref).max(100),
  form: questionSchema.optional(),
  stepId: ref.optional(),
  expiresAt: z.number().int().positive(),
  onInvalid: z.enum(['pause', 'end']),
});
const runState = z
  .strictObject({
    run: officeRun,
    revision: z.number().int().positive(),
    status: z.enum([
      'ready',
      'running',
      'waiting',
      'paused',
      'reconciling',
      'blocked',
      'completed',
      'failed',
      'ended',
    ]),
    totalSteps: z.number().int().positive(),
    // Older single-effect runs keep their original count-only ledger.
    stepIds: z
      .array(z.uuid())
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    sequenceDigest: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    receipts: z.array(ref),
    question: request.optional(),
    response: runAnswer.optional(),
    answer: z.strictObject({ questionId: ref, option: ref }).optional(),
    uncertainStep: z.boolean().optional(),
  })
  .refine((s) => !s.stepIds || s.stepIds.length === s.totalSteps);
type OfficeBQuestion = z.infer<typeof request>;
export type OfficeBRunState = z.infer<typeof runState>;
export type OfficeBRunGuard = {
  mandateId: string;
  rightsCurrent: boolean;
  approvalCurrent: boolean;
  dataCurrent: boolean;
  stopped: boolean;
};
export type OfficeBRunCommand =
  | { kind: 'begin' | 'pause' | 'resume' | 'cancel' | 'fail' | 'uncertain' }
  | { kind: 'ask'; question: OfficeBQuestion }
  | { kind: 'respond'; response: z.infer<typeof runAnswer> }
  | { kind: 'answer'; questionId: string; option: string }
  | { kind: 'receipt'; step: number; stepId?: string; receipt: string };

type RunKey = Pick<
  OfficeRun['binding'],
  'mandateId' | 'definitionId' | 'kind'
> & {
  event: OfficeRun['event'];
};
type Transition =
  | { status: 'changed'; state: OfficeBRunState }
  | { status: 'denied' | 'conflict' };

const stream = (key: RunKey) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        'office-b-run',
        key.mandateId,
        key.kind,
        key.definitionId,
        key.event.source,
        key.event.accountId,
        key.event.eventId,
      ]),
    )
    .digest('hex');
const keyOf = (run: OfficeRun) => ({ ...run.binding, event: run.event });

function canProceed(guard: OfficeBRunGuard, mandateId: string) {
  return (
    guard.mandateId === mandateId &&
    guard.rightsCurrent &&
    guard.approvalCurrent &&
    guard.dataCurrent &&
    !guard.stopped
  );
}

// The trusted orchestrator supplies a fresh guard. These commands record
// progress and receipts from the effect layer after it verifies ownership.
export function transitionOfficeBRun(
  state: OfficeBRunState,
  command: OfficeBRunCommand,
  guard: OfficeBRunGuard,
  now: number,
): Transition {
  const { status, question } = state;
  function change(
    next: OfficeBRunState['status'],
    openQuestion?: OfficeBQuestion,
    details: Partial<
      Pick<
        OfficeBRunState,
        'answer' | 'response' | 'receipts' | 'uncertainStep'
      >
    > = {},
  ): Transition {
    return {
      status: 'changed',
      state: {
        ...state,
        revision: state.revision + 1,
        status: next,
        question: openQuestion,
        ...details,
      },
    };
  }
  if (state.run.binding.mandateId !== guard.mandateId)
    return { status: 'denied' };
  const reconciling =
    status === 'reconciling' || (status === 'ended' && state.uncertainStep);
  if (
    status === 'completed' ||
    status === 'failed' ||
    (status === 'ended' && !reconciling)
  ) {
    return { status: 'conflict' };
  }
  if (command.kind === 'cancel' && status !== 'ended') return change('ended');
  if (reconciling) {
    // An uncertain effect can only progress with a receipt from an
    // authoritative reconciliation. A pause or stop never retries it.
    if (!canProceed(guard, state.run.binding.mandateId))
      return { status: 'denied' };
    if (command.kind !== 'receipt') return { status: 'conflict' };
  } else if (
    question &&
    (!canProceed(guard, state.run.binding.mandateId) ||
      now >= question.expiresAt)
  ) {
    return change(question.onInvalid === 'end' ? 'ended' : 'paused');
  } else if (!canProceed(guard, state.run.binding.mandateId)) {
    if (status === 'blocked') return { status: 'denied' };
    return change('blocked');
  }

  switch (command.kind) {
    case 'begin':
      if (status === 'ready') return change('running');
      break;
    case 'pause':
      if (status === 'ready' || status === 'running') return change('paused');
      break;
    case 'resume':
      if (status === 'paused' || status === 'blocked') return change('ready');
      break;
    case 'fail':
      if (status === 'running') return change('failed');
      break;
    case 'uncertain':
      if (status === 'running')
        return change('reconciling', undefined, { uncertainStep: true });
      break;
    case 'ask': {
      const proposed = request.safeParse(command.question);
      if (
        status === 'running' &&
        proposed.success &&
        (!state.stepIds ||
          (proposed.data.form &&
            proposed.data.stepId === state.stepIds[state.receipts.length])) &&
        new Set(proposed.data.options).size === proposed.data.options.length &&
        (proposed.data.form
          ? proposed.data.stepId &&
            proposed.data.form.revision === state.revision + 1 &&
            proposed.data.form.id === proposed.data.id &&
            (proposed.data.form.mode === 'open'
              ? proposed.data.options.length === 0
              : proposed.data.form.options.every((o) =>
                  proposed.data.options.includes(o.id),
                ))
          : proposed.data.options.length > 0) &&
        now < proposed.data.expiresAt
      ) {
        return change('waiting', proposed.data, {
          answer: undefined,
          response: undefined,
        });
      }
      break;
    }
    case 'respond': {
      if (status !== 'waiting' || !question?.form || !question.stepId)
        return { status: 'conflict' };
      const response = validRunAnswer(
        question.form,
        command.response,
        state.run,
        question.stepId,
      );
      if (!response) return { status: 'denied' };
      return change('running', undefined, { response });
    }
    case 'answer':
      if (question?.form) return { status: 'denied' };
      if (
        status === 'waiting' &&
        question?.id === command.questionId &&
        question.options.includes(command.option)
      ) {
        return change('running', undefined, {
          answer: { questionId: command.questionId, option: command.option },
        });
      }
      if (status === 'waiting' && question?.id === command.questionId) {
        return change(question.onInvalid === 'end' ? 'ended' : 'paused');
      }
      break;
    case 'receipt': {
      const receipt = ref.safeParse(command.receipt);
      if (
        (status === 'running' || reconciling) &&
        receipt.success &&
        command.step === state.receipts.length + 1 &&
        command.stepId === state.stepIds?.[state.receipts.length] &&
        command.step <= state.totalSteps &&
        !state.receipts.includes(receipt.data)
      ) {
        const receipts = [...state.receipts, receipt.data];
        const next =
          status === 'ended'
            ? 'ended'
            : receipts.length === state.totalSteps
              ? 'completed'
              : 'ready';
        return change(next, undefined, {
          receipts,
          response: undefined,
          answer: undefined,
          uncertainStep: undefined,
        });
      }
      break;
    }
  }
  return { status: 'conflict' };
}

export async function readOfficeBRun(query: QueryAdapter, key: RunKey) {
  const head = await ledgerHead(query, stream(key));
  return head?.kind === 'office-b-run' ? runState.parse(head.entry) : undefined;
}

// Call with the authorized binding and a captured event. Explicit subsequent
// continuation, including B-P2 checks, belongs to the orchestrator.
export async function openOfficeBRun(
  query: QueryAdapter,
  input: OfficeRun,
  totalSteps: number | readonly string[],
  guard: OfficeBRunGuard,
  sequenceDigest?: string,
) {
  const run = officeRun.parse(input);
  if (!canProceed(guard, run.binding.mandateId))
    return { status: 'denied' } as const;

  const key = keyOf(run);
  const existing = await readOfficeBRun(query, key);
  if (existing) return { status: 'conflict' } as const;
  if (!(await readOfficeBEvent(query, run.binding.mandateId, run.event))) {
    return { status: 'denied' } as const;
  }
  const state = runState.parse({
    run,
    ...(typeof totalSteps === 'number'
      ? { totalSteps }
      : { totalSteps: totalSteps.length, stepIds: totalSteps }),
    ...(sequenceDigest ? { sequenceDigest } : {}),
    revision: 1,
    status: 'ready',
    receipts: [],
  });
  return writeRun(query, state);
}

async function writeRun(
  query: QueryAdapter,
  state: OfficeBRunState,
): Promise<Transition> {
  try {
    await appendLedger(
      query,
      stream(keyOf(state.run)),
      state.revision,
      'office-b-run',
      state,
    );
  } catch (error) {
    if (isUniqueConstraintViolation(error)) return { status: 'conflict' };
    throw error;
  }
  return { status: 'changed', state };
}

// A stale question answer or a concurrent change cannot append a new revision.
export async function changeOfficeBRun(
  query: QueryAdapter,
  key: RunKey,
  expectedRevision: number,
  command: OfficeBRunCommand,
  guard: OfficeBRunGuard,
  now: number,
): Promise<Transition> {
  if (key.mandateId !== guard.mandateId) return { status: 'denied' };
  const state = await readOfficeBRun(query, key);
  if (state?.revision !== expectedRevision) return { status: 'conflict' };
  const result = transitionOfficeBRun(state, command, guard, now);
  if (result.status !== 'changed') return result;
  const stored = await writeRun(query, result.state);
  if (stored.status === 'changed' && !guard.rightsCurrent)
    return { status: 'denied' };
  return stored;
}
