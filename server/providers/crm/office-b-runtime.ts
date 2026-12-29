import { officeCostHeld } from './office-cost-reservation.js';
import { officeEffectIdentity } from './office-b-identity.js';
import {
  applyOfficeTarget,
  inspectOfficeTarget,
  prepareOfficeTarget,
  type OfficeTargetInput,
  type OfficeTargetAdapter,
} from './office-b-targets.js';
import { assignedOfficeMessage } from './office-b-profile.js';
import {
  type OfficeBRunState,
  type OfficeBRunCommand,
  readOfficeBRun,
  openOfficeBRun,
  changeOfficeBRun,
} from './office-b-transitions.js';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import { readOfficeBEvent, type OfficeBEvent } from './office-b-events.js';
import {
  editorTransaction,
  recordEditorRevision,
} from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import { CrmError } from './schema.js';

const id = z.string().trim().min(1).max(256);
const timestamp = z.number().int().nonnegative();
const step = z.strictObject({
  run: officeRun,
  owner: id,
  until: timestamp,
  attempt: z.number().int().positive(),
  status: z.enum(['reserved', 'pending', 'uncertain', 'retry', 'completed']),
  receipt: id.optional(),
  retryAt: timestamp.optional(),
  requestId: id.optional(),
  protectedUntil: timestamp.optional(),
});
type Step = z.infer<typeof step>;
export type OfficeLease = { key: string; owner: string; revision: number };
export type OfficeLookup =
  | { status: 'accepted'; key: string; receipt: string }
  | { status: 'absent'; key: string; protectedUntil: number }
  | { status: 'unknown' };
// Only a trusted, isolated server adapter may supply this port. Never obtain a
// grant or target from an HTTP body, or retry a provider call inside a transaction.
export const officeEntry = z.discriminatedUnion('via', [
  z.strictObject({ via: z.literal('click'), actorId: id, selectionId: id }),
  z.strictObject({
    via: z.literal('chat'),
    actorId: id,
    conversationId: id,
    accountId: id,
  }),
  z.strictObject({ via: z.literal('event'), event: officeRun.shape.event }),
]);
export type OfficeEntry = z.infer<typeof officeEntry>;
export const sequenceItem = z.strictObject({
  stepId: z.uuid(),
  run: officeRun,
  requestId: id,
});
export type OfficeSequence = readonly z.infer<typeof sequenceItem>[];
export interface OfficeTestPort {
  current(
    q: QueryAdapter,
    run: OfficeRun,
    source?: OfficeBEvent,
  ): Promise<
    | {
        run: OfficeRun;
        approvedUntil: number;
        approved: boolean;
        stopped: boolean;
        targetVersion: string;
        budget: { kind: 'free' } | { kind: 'reserved'; operationId: string };
        resolved: boolean;
        startAt: number;
        manuallyCompleted: boolean;
        approvedRequestId?: string;
        sequence?: OfficeSequence;
        allowedEntries: OfficeEntry[];
        stops: {
          global: boolean;
          mandate: boolean;
          account: boolean;
          definition: boolean;
        };
        assignment?: {
          profileRevision: number;
          assignmentRevision: number;
          transferRevision: number;
          operationId: string;
          continueEventId?: string;
        };
      }
    | undefined
  >;
  now(): number;
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}
const leaseMs = 30000;
export function isolatedOfficeStep(
  db: DatabaseManager,
  actor: Actor,
  input: OfficeRun,
  port: OfficeTestPort,
  origin: OfficeEntry,
  stepId?: string,
  sequence?: OfficeSequence,
) {
  const run = officeRun.parse(input);
  if (stepId !== undefined) z.uuid().parse(stepId);
  const { binding, event } = run;
  // The trusted approval fixes every destination before the first reservation.
  // Persist only the digest alongside the ordered identifiers and receipts.
  const steps =
    sequence && z.array(sequenceItem).min(2).max(50).parse(sequence);
  const position = steps
    ? steps.findIndex((item) => item.stepId === stepId)
    : 0;
  const stepIds =
    steps?.map((item) => item.stepId) ?? (stepId ? [stepId] : undefined);
  const sequenceDigest =
    steps && createHash('sha256').update(JSON.stringify(steps)).digest('hex');
  if (
    steps &&
    (!isDeepStrictEqual(steps[position]?.run, run) ||
      new Set(stepIds).size !== steps.length ||
      new Set(steps.map((item) => officeEffectIdentity(item.run))).size !==
        steps.length ||
      steps.some(
        (item) =>
          item.run.runId !== run.runId ||
          !isDeepStrictEqual(item.run.binding, binding) ||
          !isDeepStrictEqual(item.run.event, event),
      ))
  )
    deny();
  const entry = officeEntry.parse(origin);
  if (
    entry.via === 'event'
      ? !isDeepStrictEqual(entry.event, event)
      : entry.actorId !== actor.id ||
        (entry.via === 'click'
          ? entry.selectionId !== binding.definitionId
          : entry.accountId !== event.accountId)
  )
    deny();
  const key = officeEffectIdentity(run);
  const runKey = { ...binding, event };
  const guard = {
    mandateId: binding.mandateId,
    rightsCurrent: true,
    approvalCurrent: true,
    dataCurrent: true,
    stopped: false,
  };
  async function verifyGrant(q: QueryAdapter) {
    if (actor.id !== binding.actorId) deny();
    const source = await readOfficeBEvent(q, binding.mandateId, event);
    if (
      !source ||
      source.origin !== 'synthetic' ||
      source.mandateId !== binding.mandateId ||
      source.source !== event.source ||
      source.accountId !== event.accountId ||
      source.eventId !== event.eventId
    )
      deny();
    const grant = await port.current(q, structuredClone(run), source);
    const now = timestamp.parse(port.now());
    if (
      !grant ||
      !isDeepStrictEqual(grant.sequence, steps) ||
      (steps && grant.approvedRequestId !== steps[position]?.requestId) ||
      grant.approved !== true ||
      grant.stopped !== false ||
      !grant.allowedEntries?.some((e) => isDeepStrictEqual(e, entry)) ||
      grant.stops?.global !== false ||
      grant.stops.mandate !== false ||
      grant.stops.account !== false ||
      grant.stops.definition !== false ||
      grant.resolved !== true ||
      grant.manuallyCompleted !== false ||
      !Number.isSafeInteger(grant.startAt) ||
      source.occurredAt < grant.startAt ||
      source.occurredAt > now ||
      !(
        grant.budget?.kind === 'free' ||
        (grant.budget?.kind === 'reserved' &&
          grant.budget.operationId === key &&
          (await officeCostHeld(q, {
            mandateId: binding.mandateId,
            profileId: binding.profileId,
            personId: actor.id,
            runId: run.runId,
            operationId: key,
          })))
      ) ||
      !Number.isSafeInteger(grant.approvedUntil) ||
      grant.approvedUntil <= now ||
      grant.targetVersion !== binding.dependencyId ||
      !isDeepStrictEqual(grant.run, run)
    )
      deny();
    if (event.source === 'mail' || event.source === 'sentMail') {
      const assignment = await assignedOfficeMessage(q, run);
      const given = grant.assignment;
      if (
        !assignment ||
        !given ||
        assignment.at > now ||
        assignment.operationId !== given.operationId ||
        assignment.profileRevision !== given.profileRevision ||
        assignment.transferRevision !== given.transferRevision ||
        assignment.assignmentRevision !== given.assignmentRevision ||
        (assignment.at > source.occurredAt &&
          given.continueEventId !== source.id)
      )
        deny();
    }
    return { grant, now };
  }
  const tx = <T>(
    fn: (
      q: QueryAdapter,
      previous: Step | undefined,
      revision: number,
      now: number,
      approvedRequestId: string | undefined,
      approvedUntil: number,
      recheck: () => Promise<number>,
    ) => Promise<T>,
    permitWaiting = false,
  ) =>
    editorTransaction(db, actor, binding.mandateId, async (q) => {
      const { grant, now } = await verifyGrant(q);
      const state = await readOfficeBRun(q, runKey);
      if (
        state &&
        (!isDeepStrictEqual(state.run, steps?.[0]?.run ?? run) ||
          state.sequenceDigest !== sequenceDigest ||
          !isDeepStrictEqual(state.stepIds, stepIds) ||
          (!(permitWaiting && state.status === 'waiting') &&
            !['running', 'completed', 'reconciling'].includes(state.status)))
      )
        conflict();
      const head = await ledgerHead(q, key);
      const previous = head && step.parse(head.entry);
      if (previous?.requestId && previous.requestId !== grant.approvedRequestId)
        deny();
      if (previous && (!state || !isDeepStrictEqual(previous.run, run)))
        conflict();
      if (
        state &&
        state.receipts.length > position &&
        (!previous?.receipt || state.receipts[position] !== previous.receipt)
      )
        conflict();
      const { approvedRequestId, approvedUntil } = grant;
      const assignment = structuredClone(grant.assignment);
      // A local callback can await work before its transaction commits. Always
      // recheck authorization before recording the callback's result.
      const recheck = async () => {
        const { grant: fresh } = await verifyGrant(q);
        if (
          fresh.approvedRequestId !== approvedRequestId ||
          !isDeepStrictEqual(fresh.assignment, assignment)
        )
          deny();
        const stamp = timestamp.parse(port.now());
        if (stamp >= fresh.approvedUntil) deny();
        return stamp;
      };
      return fn(
        q,
        previous,
        head?.revision ?? 0,
        now,
        approvedRequestId,
        approvedUntil,
        recheck,
      );
    });
  async function write(q: QueryAdapter, revision: number, value: Step) {
    if (steps && value.status === 'uncertain') {
      const current = await readOfficeBRun(q, runKey);
      if (!current || current.receipts.length !== position) conflict();
      if (
        current.status !== 'reconciling' &&
        (
          await changeOfficeBRun(
            q,
            runKey,
            current.revision,
            { kind: 'uncertain' },
            guard,
            port.now(),
          )
        ).status !== 'changed'
      )
        conflict();
    }
    if (value.status === 'completed' && value.receipt) {
      const state = await readOfficeBRun(q, runKey);
      if (
        !state ||
        (
          await changeOfficeBRun(
            q,
            runKey,
            state.revision,
            {
              kind: 'receipt',
              step: position + 1,
              stepId,
              receipt: value.receipt,
            },
            guard,
            port.now(),
          )
        ).status !== 'changed'
      )
        conflict();
      if (
        steps &&
        position + 1 < steps.length &&
        (
          await changeOfficeBRun(
            q,
            runKey,
            state.revision + 1,
            { kind: 'begin' },
            guard,
            port.now(),
          )
        ).status !== 'changed'
      )
        conflict();
    }
    await recordEditorRevision(
      q,
      key,
      revision + 1,
      'b-' + value.status,
      step.parse(value),
    );
    return { key, revision: revision + 1, owner: value.owner };
  }
  function owned(
    lease: OfficeLease,
    previous: Step | undefined,
    revision: number,
    now: number,
    status: Step['status'],
  ) {
    if (
      !previous ||
      lease.key !== key ||
      lease.owner !== previous.owner ||
      lease.revision !== revision ||
      previous.until <= now ||
      previous.status !== status
    )
      conflict();
    return previous;
  }
  const control = {
    // Local-only business work shares the reservation and receipt transaction.
    // While waiting no worker can re-reserve, even after its lease expires.
    readLocal: <T>(
      read: (q: QueryAdapter, state: OfficeBRunState | undefined) => Promise<T>,
    ) => tx(async (q) => read(q, await readOfficeBRun(q, runKey)), true),
    askLocal: (
      lease: OfficeLease,
      build: (
        q: QueryAdapter,
        state: OfficeBRunState,
      ) => Promise<Extract<OfficeBRunCommand, { kind: 'ask' }>>,
    ) =>
      tx(async (q, p, r, now, _request, approvedUntil, recheck) => {
        const current = owned(lease, p, r, now, 'reserved');
        const state = await readOfficeBRun(q, runKey);
        if (!state || state.status !== 'running') conflict();
        const ask = await build(q, structuredClone(state));
        const stamp = await recheck();
        if (
          stamp >= Math.min(current.until, approvedUntil) ||
          ask.kind !== 'ask' ||
          !ask.question.form
        )
          conflict();
        const result = await changeOfficeBRun(
          q,
          runKey,
          state.revision,
          ask,
          guard,
          stamp,
        );
        if (result.status !== 'changed' || result.state.status !== 'waiting')
          conflict();
        return result.state;
      }),
    respondLocal: (
      response: Extract<OfficeBRunCommand, { kind: 'respond' }>['response'],
      apply: (
        q: QueryAdapter,
        key: string,
        state: OfficeBRunState,
      ) => Promise<string>,
    ) =>
      tx(async (q, p, r, now, _request, approvedUntil, recheck) => {
        const state = await readOfficeBRun(q, runKey);
        if (
          !state ||
          state.status !== 'waiting' ||
          !state.question ||
          !p ||
          p.status !== 'reserved' ||
          state.question.expiresAt <= now
        )
          conflict();
        const result = await changeOfficeBRun(
          q,
          runKey,
          state.revision,
          { kind: 'respond', response },
          guard,
          now,
        );
        if (result.status === 'denied') deny();
        if (result.status !== 'changed' || result.state.status !== 'running')
          conflict();
        const receipt = id.parse(await apply(q, key, result.state));
        if (
          (await recheck()) >= Math.min(state.question.expiresAt, approvedUntil)
        )
          conflict();
        await write(q, r, { ...p, status: 'completed', receipt });
        return receipt;
      }, true),
    inspect: () =>
      tx(async (_q, p) => ({
        status: p?.status ?? 'ready',
        receipt: p?.receipt,
        attempt: p?.attempt ?? 0,
      })),
    reserve: (requestId?: string) =>
      tx(async (q, p, r, now, approvedRequestId, approvedUntil) => {
        if (requestId !== approvedRequestId || (p && p.requestId !== requestId))
          deny();
        if (
          p?.protectedUntil &&
          p.protectedUntil <= now + leaseMs &&
          p.status !== 'completed'
        )
          return null;
        if (
          p &&
          (p.status === 'completed' ||
            p.status === 'pending' ||
            p.status === 'uncertain' ||
            (p.status === 'reserved' && p.until > now) ||
            (p.status === 'retry' &&
              ((p.retryAt ?? Infinity) > now || p.until <= now)))
        )
          return null;
        if (!p) {
          const state = steps && (await readOfficeBRun(q, runKey));
          if (state) {
            if (
              state.receipts.length !== position ||
              state.status !== 'running'
            )
              return null;
          } else {
            if (position !== 0) return null;
            const opened = await openOfficeBRun(
              q,
              run,
              stepIds ?? 1,
              guard,
              sequenceDigest,
            );
            if (
              opened.status !== 'changed' ||
              (
                await changeOfficeBRun(
                  q,
                  runKey,
                  opened.state.revision,
                  { kind: 'begin' },
                  guard,
                  now,
                )
              ).status !== 'changed'
            )
              conflict();
          }
        }
        return write(q, r, {
          run,
          requestId,
          protectedUntil: p?.protectedUntil,
          status: 'reserved',
          owner: randomUUID(),
          until: Math.min(now + leaseMs, approvedUntil),
          attempt: p?.attempt ?? 1,
        });
      }),
    local: (
      lease: OfficeLease,
      apply: (q: QueryAdapter, key: string) => Promise<string>,
    ) =>
      tx(async (q, p, r, now, _request, approvedUntil, recheck) => {
        const current = owned(lease, p, r, now, 'reserved');
        const receipt = id.parse(await apply(q, key));
        if ((await recheck()) >= Math.min(current.until, approvedUntil))
          conflict();
        await write(q, r, { ...current, status: 'completed', receipt });
        return receipt;
      }),
    authorized: (lease: OfficeLease) =>
      tx(async (_q, p, r, now) => {
        owned(lease, p, r, now, 'pending');
        return true;
      }),
    begin: (lease: OfficeLease) =>
      tx(async (q, p, r, now) => {
        const current = owned(lease, p, r, now, 'reserved');
        return write(q, r, { ...current, status: 'pending' });
      }),
    finish: (lease: OfficeLease, receipt: string | undefined) =>
      tx(async (q, p, r, now) => {
        const current = owned(lease, p, r, now, 'pending');
        await write(
          q,
          r,
          receipt === undefined
            ? { ...current, status: 'uncertain' }
            : { ...current, status: 'completed', receipt: id.parse(receipt) },
        );
      }),
    reconcile: async (lookup: (key: string) => Promise<OfficeLookup>) => {
      const ref = await tx(async (_q, p, r, now) => {
        if (
          !p ||
          !(
            p.status === 'uncertain' ||
            (p.status === 'pending' && p.until <= now)
          )
        )
          conflict();
        return r;
      });
      const answer = await lookup(key);
      return tx(async (q, p, r, now) => {
        if (!p || r !== ref) conflict();
        if (answer.status === 'accepted' && answer.key === key) {
          await write(q, r, {
            ...p,
            status: 'completed',
            receipt: id.parse(answer.receipt),
          });
          return 'completed';
        }
        if (
          answer.status === 'absent' &&
          answer.key === key &&
          p.attempt < 3 &&
          Number.isSafeInteger(answer.protectedUntil) &&
          answer.protectedUntil > now + leaseMs + 1000
        ) {
          await write(q, r, {
            ...p,
            status: 'retry',
            attempt: p.attempt + 1,
            retryAt: now + 1000,
            protectedUntil: answer.protectedUntil,
            until: answer.protectedUntil - leaseMs,
          });
          return 'retry';
        }
        if (p.status !== 'uncertain')
          await write(q, r, { ...p, status: 'uncertain' });
        return 'uncertain';
      });
    },
  };

  return {
    ...control,
    async deliver(request: OfficeTargetInput, target: OfficeTargetAdapter) {
      const prepared = prepareOfficeTarget(request);
      if (prepared.status === 'blocked') return prepared;
      const { plan } = prepared;
      if (
        !isDeepStrictEqual(plan.run, run) ||
        plan.targetVersion !== binding.dependencyId ||
        target.scope !== 'synthetic'
      )
        deny();
      const lease = await control.reserve(officeRequestId(plan));
      if (!lease) return control.inspect();
      const pending = await control.begin(lease);
      const result = await applyOfficeTarget(plan, target, () =>
        control.authorized(pending),
      );
      await control.finish(
        pending,
        result.status === 'accepted' ? result.receipt.resultId : undefined,
      );
      return control.inspect();
    },
    async recover(request: OfficeTargetInput, target: OfficeTargetAdapter) {
      const prepared = prepareOfficeTarget(request);
      if (
        prepared.status !== 'ready' ||
        !isDeepStrictEqual(prepared.plan.run, run) ||
        prepared.plan.targetVersion !== binding.dependencyId
      )
        deny();
      await tx(async (_q, p) => {
        if (!p || p.requestId !== officeRequestId(prepared.plan)) conflict();
      });
      return control.reconcile(async (key) => {
        const result = await inspectOfficeTarget(prepared.plan, target);
        if (result.status === 'accepted')
          return { status: 'accepted', key, receipt: result.receipt.resultId };
        if (result.status === 'notAccepted' && result.repeatable)
          return {
            status: 'absent',
            key,
            protectedUntil: Number.MAX_SAFE_INTEGER,
          };
        return { status: 'unknown' };
      });
    },
  };
}

export function officeRequestId(
  plan: import('./office-b-targets.js').OfficeTargetPlan,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        plan.effectKey,
        plan.sourceVersion,
        plan.targetVersion,
        plan.basis,
        plan.action,
      ]),
    )
    .digest('hex');
}
