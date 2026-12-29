import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requireCapability, conditions, type Actor } from './authorization.js';
import { fenceFlow } from './office-editor-ledger.js';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits } from './office-grants.js';
import { activationCurrent } from './office-modul-activation.js';
import { offerFacts } from './office-offer.js';
import { evaluateTrial, trialInput } from './office-trials.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

const signal = z.strictObject({
  profileId: z.uuid(),
  flowId: z.uuid(),
  revision: z.int().positive(),
  sequence: z.int().positive(),
  eventId: z.uuid(),
  offer: offerFacts,
});
const receipt = z.object({
  signal,
  taskId: z.string().optional(),
  status: z.enum(['review', 'ignored', 'created']),
  reason: z.string(),
});
function conflict(): never {
  throw new CrmError('conflict', 409);
}
// The isolated runner supplies a scoped synthetic document, never a public task payload.
export async function processOfferSample(
  service: CrmService,
  actor: Actor,
  raw: unknown,
) {
  if (
    actor.origin ||
    actor.via ||
    process.env.NODE_ENV !== 'test' ||
    process.env.OFFICE_ISOLATED_OFFERS !== '1'
  )
    throw new CrmError('forbidden', 403);
  const input = signal.parse(raw);
  const { flowId, profileId, revision, sequence, offer } = input;
  return service.mutate(actor, async (user, q) => {
    await requireCapability(user, 'manage', 'settings');
    await conditions(user, 'tasks', 'read');
    await conditions(user, 'tasks', 'create');
    await fenceFlow(q, user.id, 'profile:' + profileId);
    await fenceFlow(q, user.id, flowId);
    const state = await q
      .selectFrom('officeFlowStates')
      .select(['state', 'sequence', 'revision'])
      .where('ownerId', '=', user.id)
      .where('flowId', '=', flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (
      state?.state !== 'active' ||
      Number(state.sequence) !== sequence ||
      Number(state.revision) !== revision
    )
      conflict();
    const row = await q
      .selectFrom('officeFlowVersions')
      .select('definition')
      .where('ownerId', '=', user.id)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision)
      .executeTakeFirst();
    if (!row) conflict();
    const d = flowDefinition.parse(jsonValue(row.definition));
    if (
      d.profileId !== profileId ||
      d.sourceSettings?.offerMinimumCents === undefined ||
      !d.outputSettings ||
      d.steps?.length ||
      d.recipe ||
      d.ruleIds?.length ||
      d.sourceSettings.trigger ||
      d.mapping.length ||
      d.businessCheck ||
      d.sourceSettings.readTables.length
    )
      conflict();
    if (
      !(await activationCurrent(q, user.id, {
        flowId,
        profileId,
        revision,
        sequence,
      })) ||
      !(await profilePermits({ query: () => q }, user, d, undefined, true))
    )
      throw new CrmError('forbidden', 403);
    const stream = createHash('sha256')
      .update(
        JSON.stringify([
          'offer-v1',
          user.id,
          profileId,
          flowId,
          offer.documentId,
        ]),
      )
      .digest('hex');
    const head = await ledgerHead(q, stream);
    const prior = head && receipt.parse(head.entry);
    if (prior) {
      const old = prior.signal.offer;
      if (
        old.date !== offer.date ||
        old.threadId !== offer.threadId ||
        old.messageId !== offer.messageId ||
        old.zone !== offer.zone ||
        old.amountCents !== offer.amountCents ||
        old.observedDay > offer.observedDay
      )
        conflict();
      if (
        old.replies.some(
          (r) =>
            !offer.replies.some(
              (other) => JSON.stringify(other) === JSON.stringify(r),
            ),
        )
      )
        conflict();
      if (prior.taskId) {
        const existing = await service.get(user, 'tasks', prior.taskId, q);
        if (existing.ownerId !== user.id) conflict();
        return prior;
      }
      if (prior.signal.eventId === input.eventId) {
        if (JSON.stringify(prior.signal) !== JSON.stringify(input)) conflict();
        return prior;
      }
    }
    const trial = trialInput.parse({
      flowId,
      profileId,
      revision,
      eventId: input.eventId,
      offer,
      source: offer.documentId,
      trigger: d.event,
    });
    const result = evaluateTrial(d, trial, new Date().toISOString());
    let taskId: string | undefined;
    if (result.status === 'completed') {
      if (
        !result.triggerCheck?.dueAt ||
        result.outputs.length !== 1 ||
        result.outputs[0].goal !== 'O5'
      )
        conflict();
      const saved = await service.save(
        user,
        'tasks',
        {
          name: d.outputSettings.task,
          dueAt: result.triggerCheck.dueAt,
          description: '[Test] · AI OFFICE',
        },
        undefined,
        q,
      );
      taskId = String(saved.id);
      const task = await service.get(user, 'tasks', taskId, q);
      if (
        task.ownerId !== user.id ||
        task.status !== 'open' ||
        task.dueAt !== result.triggerCheck.dueAt
      )
        conflict();
    }
    const entry = receipt.parse({
      signal: input,
      status: taskId
        ? 'created'
        : result.status === 'ignored'
          ? 'ignored'
          : 'review',
      reason: result.reason,
      taskId,
    });
    if (taskId)
      await appendLedger(q, taskStream(user.id, taskId), 1, 'offerTask', {
        stream,
      });
    await appendLedger(q, stream, (head?.revision ?? 0) + 1, 'offer', entry);
    return entry;
  });
}
function taskStream(owner: string, task: string) {
  return createHash('sha256')
    .update(JSON.stringify(['offer-task-v1', owner, task]))
    .digest('hex');
}
export const offerQuery = z.strictObject({ taskId: z.string().min(1).max(64) });
export const offerEvidence = z.strictObject({
  taskId: z.string(),
  documentId: z.string(),
  date: z.iso.date(),
  amountCents: z.int(),
  name: z.string(),
  revision: z.int(),
  days: z.int(),
  minimumCents: z.int(),
  task: z.string(),
  profileName: z.string(),
});
export async function readOfferTask(
  service: CrmService,
  actor: Actor,
  taskId: string,
) {
  const deny = (): never => {
    throw new CrmError('forbidden', 403);
  };
  if (actor.origin || actor.via) return deny();
  return service.mutate(actor, async (user, q) => {
    await requireCapability(user, 'manage', 'settings');
    const task = await service.get(user, 'tasks', taskId, q);
    if (task.ownerId !== user.id || task.description !== '[Test] · AI OFFICE')
      return deny();
    const index = await ledgerHead(q, taskStream(user.id, taskId));
    const link = z.object({ stream: z.string() }).safeParse(index?.entry);
    if (!link.success || index?.kind !== 'offerTask') return deny();
    const head = await ledgerHead(q, link.data.stream);
    const parsed = receipt.safeParse(head?.entry);
    if (
      !parsed.success ||
      head?.kind !== 'offer' ||
      parsed.data.taskId !== taskId
    )
      return deny();
    const { flowId, profileId, revision, offer } = parsed.data.signal;
    const version = await q
      .selectFrom('officeFlowVersions')
      .select('definition')
      .where('ownerId', '=', user.id)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision)
      .executeTakeFirst();
    if (!version) return deny();
    const d = flowDefinition.parse(jsonValue(version.definition));
    if (
      d.profileId !== profileId ||
      d.sourceSettings?.offerMinimumCents === undefined ||
      !(await profilePermits({ query: () => q }, user, d, 'registered'))
    )
      return deny();
    return offerEvidence.parse({
      taskId,
      documentId: offer.documentId,
      date: offer.date,
      amountCents: offer.amountCents,
      name: d.name,
      profileName: d.profileName,
      revision,
      days: d.sourceSettings.wait,
      minimumCents: d.sourceSettings.offerMinimumCents,
      task: d.outputSettings?.task,
    });
  });
}
