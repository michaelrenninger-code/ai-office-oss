import { officeEffectIdentity } from './office-b-identity.js';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { supportedCurrency } from './office-beleg-extract.js';
import { officeRun } from './office-b-contract.js';
import {
  archivePath,
  chooseName,
  collisionPolicies,
} from './office-file-rule.js';
import { validScheduleZone } from './office-schedule.js';

const id = z.string().trim().min(1).max(256);
const instant = z.iso.datetime({ offset: true });
const zone = id.refine(validScheduleZone);
const positive = z.number().int().positive().max(1_000_000);
const fileRecipe = z.strictObject({
  folder: id,
  pattern: id,
  zone,
  dateSource: z.enum(['Eingang', 'Versand']),
  conflict: z.enum(collisionPolicies),
  access: z.array(z.enum(['Ziel schreiben', 'Anhang', 'Kundenzuordnung'])),
  storage: id,
  drive: id,
});
const mailFields = {
  messageId: id,
  threadId: id,
  sendOrderId: id,
  recipientIds: z.array(id).min(1).max(100),
};
const actionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('archive'),
    attachmentId: id,
    attachmentVersion: id,
    fileName: id,
    customer: id.optional(),
    receivedAt: instant.optional(),
    sentAt: instant.optional(),
    recipe: fileRecipe,
    existingNames: z.array(id).max(10_000),
  }),
  z.strictObject({
    kind: z.literal('order'),
    orderId: id,
    currency: id.refine(supportedCurrency),
    lines: z
      .array(
        z.strictObject({
          lineId: id,
          quantity: positive,
          unit: id,
          unitPriceMinor: z.number().int().nonnegative().max(1_000_000_000),
        }),
      )
      .min(1)
      .max(1_000),
    totalMinor: z.number().int().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal('recognize'),
    title: id,
    ownerId: id,
    dueAt: instant,
    zone,
  }),
  z.strictObject({ kind: z.literal('forward'), ...mailFields, purpose: id }),
  z.strictObject({
    kind: z.literal('reserve'),
    calendarId: id,
    startAt: instant,
    endAt: instant,
    zone,
  }),
  z.strictObject({ kind: z.literal('reply'), ...mailFields }),
]);
export type OfficeTargetAction = z.infer<typeof actionSchema>;

type ActionKind = OfficeTargetAction['kind'];
const effectNames = {
  archive: 'fileCopy',
  order: 'orderEntry',
  recognize: 'taskProposal',
  forward: 'forwarded',
  reserve: 'reserved',
  reply: 'replied',
} as const satisfies Record<ActionKind, string>;

// "allow" still requires a complete action, a scoped adapter and authorization.
export const officeTargetMatrix = {
  mail: {
    archive: 'attachment',
    order: 'verifiedPositions',
    recognize: 'allow',
    forward: 'approvedRecipients',
    reserve: 'timeWindow',
    reply: 'threadAndSendOrder',
  },
  sentMail: {
    archive: 'ownAttachment',
    order: 'verifiedOrderId',
    recognize: 'allow',
    forward: 'newPurpose',
    reserve: 'calendarRelation',
    reply: 'ownMessage',
  },
  file: {
    archive: 'documentAttachment',
    order: 'documentVersion',
    recognize: 'allow',
    forward: 'noMailOrder',
    reserve: 'explicitAppointment',
    reply: 'noThread',
  },
  record: {
    archive: 'fileReference',
    order: 'confirmedPositions',
    recognize: 'allow',
    forward: 'mailAndRecipients',
    reserve: 'targetCalendar',
    reply: 'openForeignMail',
  },
  time: {
    archive: 'fixedAttachment',
    order: 'verifiedOrder',
    recognize: 'definedSelection',
    forward: 'boundMail',
    reserve: 'explicitTimeWindow',
    reply: 'openForeignMail',
  },
  missingReply: {
    archive: 'relatedAttachment',
    order: 'silenceIsNotOrder',
    recognize: 'allow',
    forward: 'authorizedEscalation',
    reserve: 'separateAppointmentApproval',
    reply: 'verifiedThreadAndSendOrder',
  },
} as const;

type Source = keyof typeof officeTargetMatrix;
const sources = z.enum([
  'mail',
  'sentMail',
  'file',
  'record',
  'time',
  'missingReply',
]);
const prohibited = new Set<string>([
  'ownMessage',
  'noMailOrder',
  'noThread',
  'silenceIsNotOrder',
]);

const basisSchema = z.strictObject({ kind: id, referenceId: id });
const targetInput = z.strictObject({
  run: officeRun,
  sourceVersion: id,
  targetVersion: id,
  basis: basisSchema.optional(),
  action: actionSchema,
});
export type OfficeTargetInput = z.infer<typeof targetInput>;
type Basis = z.infer<typeof basisSchema>;

function unique(values: string[]) {
  return new Set(values).size === values.length;
}

function expected(action: OfficeTargetAction, existingNames?: string[]) {
  switch (action.kind) {
    case 'archive': {
      const proposed = archivePath(
        action.recipe,
        action.fileName,
        action.customer ?? '',
        action,
      );
      if (!proposed) return;
      const chosen = chooseName(
        proposed.name,
        existingNames ?? action.existingNames,
        action.recipe.conflict,
      );
      if (chosen.status !== 'ready') return;
      return {
        effect: effectNames.archive,
        attachmentId: action.attachmentId,
        attachmentVersion: action.attachmentVersion,
        path: proposed.folder + '/' + chosen.name,
      };
    }
    case 'order': {
      const sum = action.lines.reduce(
        (total, line) => total + line.quantity * line.unitPriceMinor,
        0,
      );
      if (
        !unique(action.lines.map((line) => line.lineId)) ||
        sum !== action.totalMinor
      )
        return;
      return { effect: effectNames.order, ...action };
    }
    case 'recognize':
      return { effect: effectNames.recognize, ...action };
    case 'forward':
    case 'reply':
      if (!unique(action.recipientIds)) return;
      return { effect: effectNames[action.kind], ...action };
    case 'reserve':
      if (Date.parse(action.startAt) >= Date.parse(action.endAt)) return;
      return { effect: effectNames.reserve, ...action };
  }
}

type Expectation = NonNullable<ReturnType<typeof expected>>;
export type OfficeTargetPlan = OfficeTargetInput & {
  source: Source;
  effectKey: string;
  expected: Expectation;
};

function blocked(reason: string) {
  return { status: 'blocked', reason } as const;
}

export function prepareOfficeTarget(input: OfficeTargetInput) {
  const parsed = targetInput.safeParse(input);
  if (!parsed.success) return blocked('invalidTargetInput');
  const data = parsed.data;
  const { run, action, basis } = data;
  const source = sources.safeParse(run.event.source);
  if (!source.success || run.effect.actionId !== action.kind)
    return blocked('sourceOrActionMismatch');
  const condition = officeTargetMatrix[source.data][action.kind];
  if (prohibited.has(condition)) return blocked(condition);
  if (condition !== 'allow' && basis?.kind !== condition)
    return blocked(condition);
  const outcome = expected(action);
  if (!outcome) return blocked('invalidActionDetails');
  if (action.kind === 'reserve' && action.calendarId !== run.effect.targetId)
    return blocked('calendarMismatch');

  const effectKey = officeEffectIdentity(run);
  const plan: OfficeTargetPlan = {
    ...data,
    source: source.data,
    effectKey,
    expected: outcome,
  };
  return { status: 'ready', plan } as const;
}

export type OfficeTargetReceipt = {
  effectKey: string;
  mandateId: string;
  targetId: string;
  targetVersion: string;
  resultId: string;
  resultVersion: string;
  observed: Expectation;
};

export type OfficeTargetRead =
  | { status: 'accepted'; receipt: OfficeTargetReceipt }
  | { status: 'notAccepted'; final: true }
  | { status: 'unknown' };

type ContactState =
  | 'ready'
  | 'blocked'
  | 'replied'
  | 'bounced'
  | 'away'
  | 'notDue'
  | 'stale'
  | 'uncertain';

export type OfficeTargetCurrent =
  | { status: 'blocked' }
  | {
      status: 'ready';
      sourceVersion: string;
      targetVersion: string;
      basis?: Basis;
      existingNames?: string[];
      taskState?: 'open' | 'completed';
      calendarState?: 'available' | 'busy';
      sendOrderAuthorized?: boolean;
      contactState?: ContactState;
      replyState?: 'missing' | 'received' | 'uncertain';
    };

export interface OfficeTargetAdapter {
  scope: 'synthetic';
  deduplication: 'atomicPersistent' | 'none';
  /** Resolve the exact source, account, profile and target in the bound mandate. */
  check(plan: OfficeTargetPlan): Promise<OfficeTargetCurrent>;
  /** Read the actual stored result. Report final absence only if late acceptance is impossible. */
  read(plan: OfficeTargetPlan): Promise<OfficeTargetRead>;
  /**
   * Submit under the same effect key across retries and restarts. Serialize
   * duplicates and conditional writes, including calendar conflicts and file
   * name collisions. Recheck bound versions and action preconditions at write.
   * The returned transport response is never a receipt.
   */
  submit(plan: OfficeTargetPlan): Promise<void>;
}

export type OfficeTargetResult =
  | ReturnType<typeof blocked>
  | { status: 'accepted'; receipt: OfficeTargetReceipt }
  | { status: 'notAccepted'; repeatable: boolean }
  | { status: 'uncertain'; reason: string };

function uncertain(reason: string) {
  return { status: 'uncertain', reason } as const;
}

function validReceipt(plan: OfficeTargetPlan, receipt: OfficeTargetReceipt) {
  return (
    receipt?.effectKey === plan.effectKey &&
    receipt.mandateId === plan.run.binding.mandateId &&
    receipt.targetId === plan.run.effect.targetId &&
    receipt.targetVersion === plan.targetVersion &&
    id.safeParse(receipt.resultId).success &&
    id.safeParse(receipt.resultVersion).success &&
    isDeepStrictEqual(receipt.observed, plan.expected)
  );
}

function verifiedPlan(plan: OfficeTargetPlan) {
  const { run, sourceVersion, targetVersion, basis, action } = plan;
  const rebuilt = prepareOfficeTarget({
    run,
    sourceVersion,
    targetVersion,
    basis,
    action,
  });
  if (
    rebuilt.status === 'ready' &&
    rebuilt.plan.source === plan.source &&
    rebuilt.plan.effectKey === plan.effectKey &&
    isDeepStrictEqual(rebuilt.plan.expected, plan.expected)
  )
    return rebuilt.plan;
}

// The coordinator authorizes readback separately when recovering an older lease.
export async function inspectOfficeTarget(
  proposal: OfficeTargetPlan,
  target?: OfficeTargetAdapter,
): Promise<OfficeTargetResult> {
  const plan = verifiedPlan(proposal);
  return plan ? readTarget(plan, target) : blocked('invalidTargetPlan');
}

async function readTarget(
  plan: OfficeTargetPlan,
  target?: OfficeTargetAdapter,
): Promise<OfficeTargetResult> {
  if (target?.scope !== 'synthetic') return blocked('targetUnavailable');
  try {
    const observation = await target.read(structuredClone(plan));
    if (observation.status === 'accepted')
      return validReceipt(plan, observation.receipt)
        ? { status: 'accepted', receipt: structuredClone(observation.receipt) }
        : uncertain('conflictingReceipt');
    if (observation.status === 'notAccepted' && observation.final === true)
      return {
        status: 'notAccepted',
        repeatable: target.deduplication === 'atomicPersistent',
      };
  } catch {
    return uncertain('readbackUnavailable');
  }
  return uncertain('acceptanceUnknown');
}

function actionBlock(plan: OfficeTargetPlan, current: OfficeTargetCurrent) {
  if (current.status !== 'ready') return 'targetAccess';
  if (
    current.sourceVersion !== plan.sourceVersion ||
    current.targetVersion !== plan.targetVersion ||
    !isDeepStrictEqual(current.basis, plan.basis)
  )
    return 'bindingChanged';
  if (plan.source === 'missingReply') {
    if (current.contactState !== 'ready') return 'contactIneligible';
    if (current.replyState !== 'missing') return 'replyNotMissing';
  }
  switch (plan.action.kind) {
    case 'archive':
      if (
        !current.existingNames ||
        !isDeepStrictEqual(
          expected(plan.action, current.existingNames),
          plan.expected,
        )
      )
        return 'fileConflict';
      return;
    case 'recognize':
      return current.taskState === 'open' ? undefined : 'taskNotOpen';
    case 'reserve':
      return current.calendarState === 'available'
        ? undefined
        : 'calendarConflict';
    case 'forward':
    case 'reply':
      if (!current.sendOrderAuthorized) return 'sendOrderUnavailable';
      return current.contactState === 'ready' ? undefined : 'contactIneligible';
    case 'order':
      return;
  }
}

export async function applyOfficeTarget(
  proposal: OfficeTargetPlan,
  target: OfficeTargetAdapter | undefined,
  authorize: () => Promise<boolean>,
): Promise<OfficeTargetResult> {
  const plan = verifiedPlan(proposal);
  if (!plan) return blocked('invalidTargetPlan');
  if (target?.scope !== 'synthetic') return blocked('targetUnavailable');
  try {
    if (!(await authorize())) return blocked('authorization');
    const before = await readTarget(plan, target);
    if (!(await authorize())) return blocked('authorization');
    if (before.status !== 'notAccepted') return before;
    if (!before.repeatable) return blocked('deduplicationUnavailable');
    const reason = actionBlock(plan, await target.check(structuredClone(plan)));
    if (reason) return blocked(reason);
    if (!(await authorize())) return blocked('authorization');
  } catch {
    return blocked('preconditionsUnavailable');
  }

  try {
    await target.submit(structuredClone(plan));
  } catch {
    // The target may have committed before the transport failed.
  }
  // A submitted effect can already exist. If the lease or grant changed,
  // retain uncertainty until an authorized caller can reconcile the receipt.
  try {
    if (await authorize()) {
      const observed = await readTarget(plan, target);
      if (await authorize()) return observed;
    }
  } catch {
    return uncertain('readbackAuthorization');
  }
  return uncertain('readbackAuthorization');
}
