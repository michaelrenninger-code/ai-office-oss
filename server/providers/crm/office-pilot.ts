import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import {
  officeBinding,
  officeEventKey,
  officeRun,
} from './office-b-contract.js';
import { readOfficeBEvent } from './office-b-events.js';
import {
  isolatedOfficeResponse,
  type OfficeResponsePort,
} from './office-b-response.js';
import { assignedOfficeMessage } from './office-b-profile.js';
import type { OfficeEntry } from './office-b-runtime.js';
import { changeOfficeBRun, readOfficeBRun } from './office-b-transitions.js';
import {
  editorTransaction,
  recordEditorRevision,
} from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import {
  assignmentAction,
  assignmentChecks,
  assignmentReviewRequest,
  readAssignmentReview,
  runAssignmentReview,
} from './office-pilot-assignment.js';
import { CrmError } from './schema.js';

const id = officeRun.shape.runId;
const instant = z.number().int().nonnegative();
const capability = z.enum(['personalDraft', 'assignmentReview']);
const lane = z.strictObject({ mandateId: id, capability });
const mail = officeEventKey.extend({ source: z.literal('mail') });
const approvalFields = {
  id: z.uuid(),
  scope: z.literal('isolated'),
  checks: assignmentChecks.optional(),
  capability,
  binding: officeBinding,
  accountId: id,
  startsAt: instant,
  expiresAt: instant,
  approvedBy: id,
  auditId: id,
  auditorId: id,
  budgetInMicros: z.literal(0),
  stopMethod: z.literal('stop'),
  maxEventAgeMs: z.number().int().positive(),
};
const approval = z.discriminatedUnion('stage', [
  z.strictObject({
    ...approvalFields,
    stage: z.literal(4),
    maxRuns: z.literal(1),
    maxFailures: z.literal(1),
    entry: mail,
    requestId: id,
  }),
  z.strictObject({
    ...approvalFields,
    stage: z.literal(5),
    maxRuns: z.number().int().min(1).max(1000),
    maxFailures: z.number().int().min(1).max(1000),
    pilotReceipt: id,
  }),
]);
export type OfficePilotApproval = z.infer<typeof approval>;
const position = z.strictObject({
  grant: approval,
  status: z.enum(['active', 'paused', 'stopped', 'exhausted']),
  runs: instant,
  failures: instant,
  activeEvent: mail.optional(),
  pilotReceipt: id.optional(),
});
type Position = z.infer<typeof position>;
const jobState = z.strictObject({
  approvalId: z.uuid(),
  run: officeRun,
  checks: assignmentChecks.optional(),
  requestId: id,
  status: z.enum(['queued', 'waiting', 'completed', 'failed', 'cancelled']),
  receipt: id.optional(),
});
export const officePilotWake = lane.extend({
  approvalId: z.uuid(),
  event: mail,
});
export type OfficePilotWake = z.infer<typeof officePilotWake>;

// The isolated host resolves these from its own reviewed definitions and grants.
// A queue wake carries identifiers only and never provides any authorization.
export interface OfficePilotPort extends OfficeResponsePort {
  canManage(
    q: QueryAdapter,
    actorId: string,
    mandateId: string,
  ): Promise<boolean>;
  // Check the independently reviewed inactive definition, current rights and
  // approval authority using the bound mandate, account, profile and revision.
  canExecute(q: QueryAdapter, grant: OfficePilotApproval): Promise<boolean>;
  resolveRun(
    q: QueryAdapter,
    grant: OfficePilotApproval,
    event: OfficePilotWake['event'],
  ): Promise<unknown>;
}

const hash = (label: string, ...parts: unknown[]) =>
  createHash('sha256')
    .update(JSON.stringify([label, ...parts]))
    .digest('hex');
const laneKind = 'office-pilot-approval';
const jobKind = 'office-pilot-job';
const laneKey = (key: z.infer<typeof lane>) =>
  hash(laneKind, key.mandateId, key.capability);
const jobKey = (key: OfficePilotWake) =>
  hash(
    jobKind,
    key.mandateId,
    key.capability,
    key.event.source,
    key.event.accountId,
    key.event.eventId,
  );
function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
async function read<T>(
  q: QueryAdapter,
  key: string,
  kind: string,
  schema: z.ZodType<T>,
) {
  const head = await ledgerHead(q, key);
  if (!head) return;
  if (head.kind !== kind) conflict();
  return { revision: head.revision, data: schema.parse(head.entry) };
}

// Explicit isolated test adapter. Importing the module opens no worker and
// binds no application startup hook, HTTP route, model, or live mailbox.
export function isolatedOfficePilot(
  db: DatabaseManager,
  actor: Actor,
  port: OfficePilotPort,
) {
  const now = () => instant.parse(port.now());
  const tx = <T>(
    key: z.infer<typeof lane>,
    work: (q: QueryAdapter) => Promise<T>,
  ) =>
    editorTransaction(db, actor, key.mandateId, async (q) => {
      if (!(await port.canManage(q, actor.id, key.mandateId))) deny();
      return work(q);
    });
  const head = (q: QueryAdapter, key: z.infer<typeof lane>) =>
    read(q, laneKey(key), laneKind, position);
  const job = (q: QueryAdapter, key: OfficePilotWake) =>
    read(q, jobKey(key), jobKind, jobState);
  type Head = NonNullable<Awaited<ReturnType<typeof head>>>;
  type StoredJob = NonNullable<Awaited<ReturnType<typeof job>>>;
  const save = (
    q: QueryAdapter,
    key: z.infer<typeof lane>,
    revision: number,
    entry: Position,
  ) =>
    recordEditorRevision(
      q,
      laneKey(key),
      revision + 1,
      laneKind,
      position.parse(entry),
    );
  async function current(q: QueryAdapter, key: OfficePilotWake) {
    const state = await head(q, key);
    if (
      !state ||
      state.data.grant.id !== key.approvalId ||
      state.data.grant.approvedBy !== actor.id
    )
      deny();
    if (state.data.grant.accountId !== key.event.accountId) deny();
    return state;
  }
  async function usable(
    q: QueryAdapter,
    state: Position,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    if (
      state.status !== 'active' ||
      state.grant.expiresAt <= now() ||
      !(await port.canExecute(q, structuredClone(state.grant)))
    )
      deny();
  }
  async function preflight(
    q: QueryAdapter,
    grant: OfficePilotApproval,
    run: ReturnType<typeof officeRun.parse>,
    event: OfficePilotWake['event'],
  ) {
    const source = await readOfficeBEvent(q, grant.binding.mandateId, event);
    const permit = await port.current(q, structuredClone(run));
    const assignment = await assignedOfficeMessage(q, run);
    const at = now();
    if (
      !source ||
      source.origin !== 'synthetic' ||
      source.source !== 'mail' ||
      source.chainDepth !== 0 ||
      source.occurredAt < grant.startsAt ||
      source.occurredAt > at ||
      at - source.occurredAt > grant.maxEventAgeMs ||
      !permit ||
      permit.approved !== true ||
      permit.approvedUntil <= at ||
      permit.budget.kind !== 'free' ||
      permit.stopped !== false ||
      permit.stops.global !== false ||
      permit.stops.mandate !== false ||
      permit.stops.account !== false ||
      permit.stops.definition !== false ||
      permit.resolved !== true ||
      permit.manuallyCompleted !== false ||
      !permit.approvedRequestId ||
      !isDeepStrictEqual(permit.run, run) ||
      !assignment ||
      !permit.assignment ||
      permit.targetVersion !== run.binding.dependencyId ||
      !Number.isSafeInteger(permit.startAt) ||
      source.occurredAt < permit.startAt ||
      assignment.at > at ||
      (assignment.at > source.occurredAt &&
        permit.assignment.continueEventId !== source.id) ||
      assignment.operationId !== permit.assignment.operationId ||
      assignment.profileRevision !== permit.assignment.profileRevision ||
      assignment.assignmentRevision !== permit.assignment.assignmentRevision ||
      assignment.transferRevision !== permit.assignment.transferRevision ||
      !permit.allowedEntries.some(
        (entry) =>
          entry.via === 'event' && isDeepStrictEqual(entry.event, event),
      ) ||
      (grant.stage === 4 &&
        (!isDeepStrictEqual(grant.entry, event) ||
          grant.requestId !== permit.approvedRequestId))
    )
      deny();
    return permit;
  }
  async function settle(
    q: QueryAdapter,
    key: OfficePilotWake,
    state: Head,
    item: StoredJob,
    status: 'failed' | 'cancelled' | 'completed' | 'waiting',
    receipt?: string,
    stop = false,
  ) {
    const kept = status === 'waiting';
    if (status === 'failed' || status === 'cancelled') {
      const run = item.data.run;
      const key = { ...run.binding, event: run.event };
      const live = await readOfficeBRun(q, key);
      if (live && !['ended', 'failed'].includes(live.status)) {
        if (!isDeepStrictEqual(live.run, run) || live.status === 'completed')
          conflict();
        const cancelled = await changeOfficeBRun(
          q,
          key,
          live.revision,
          { kind: 'cancel' },
          {
            mandateId: run.binding.mandateId,
            rightsCurrent: true,
            approvalCurrent: false,
            dataCurrent: false,
            stopped: true,
          },
          now(),
        );
        if (cancelled.status !== 'changed') conflict();
      }
    }
    const failures = state.data.failures + Number(status === 'failed');
    const blocked =
      stop ||
      status === 'cancelled' ||
      failures >= state.data.grant.maxFailures;
    await recordEditorRevision(
      q,
      jobKey(key),
      item.revision + 1,
      jobKind,
      jobState.parse({ ...item.data, status, receipt }),
    );
    await save(q, key, state.revision, {
      ...state.data,
      failures,
      activeEvent: kept ? state.data.activeEvent : undefined,
      pilotReceipt:
        state.data.grant.stage === 4 && receipt
          ? receipt
          : state.data.pilotReceipt,
      status: blocked
        ? 'stopped'
        : !kept && state.data.runs >= state.data.grant.maxRuns
          ? 'exhausted'
          : state.data.status,
    });
  }
  // Reconcile only the authoritative local transaction's receipt. Provider
  // acceptance is not inferred and there is no provider adapter in this lane.
  async function receipt(q: QueryAdapter, item: StoredJob) {
    const run = item.data.run;
    const applied = await readOfficeBRun(q, {
      ...run.binding,
      event: run.event,
    });
    if (applied && !isDeepStrictEqual(applied.run, run)) conflict();
    if (applied?.status !== 'completed') return;
    if (item.data.checks)
      await readAssignmentReview(
        q,
        run,
        item.data.requestId,
        applied.receipts[0],
      );
    return applied.receipts[0];
  }

  function boundPort(
    key: OfficePilotWake,
    item: StoredJob,
    signal?: AbortSignal,
  ): OfficeResponsePort {
    return {
      now: () => {
        signal?.throwIfAborted();
        return now();
      },
      readResponse: (q, run) => port.readResponse(q, run),
      current: async (q, run) => {
        if (!(await port.canManage(q, actor.id, key.mandateId))) deny();
        const state = await current(q, key);
        await usable(q, state.data, signal);
        if (!isDeepStrictEqual(state.data.activeEvent, key.event)) deny();
        const permit = await preflight(q, state.data.grant, run, key.event);
        if (permit.approvedRequestId !== item.data.requestId) deny();
        // Serialize the business transaction with pause/stop even on DBs
        // where earlier reads can see a snapshot of the old approval.
        await save(q, key, state.revision, state.data);
        return {
          ...permit,
          approvedUntil: Math.min(
            permit.approvedUntil,
            state.data.grant.expiresAt,
          ),
        };
      },
    };
  }
  function boundResponse(
    key: OfficePilotWake,
    item: StoredJob,
    origin: OfficeEntry,
    signal?: AbortSignal,
  ) {
    return isolatedOfficeResponse(
      db,
      actor,
      item.data.run,
      boundPort(key, item, signal),
      origin,
    );
  }
  async function personResponse(key: OfficePilotWake) {
    const item = await tx(key, async (q) => {
      await current(q, key);
      const found = await job(q, key);
      if (found?.data.approvalId !== key.approvalId) deny();
      if (found.data.status !== 'waiting') conflict();
      return found;
    });
    const run = item.data.run;
    // The existing response service requires a fresh click grant for this
    // person and definition. A queue wake can never call the answer service.
    return {
      run,
      response: boundResponse(key, item, {
        via: 'click',
        actorId: actor.id,
        selectionId: run.binding.definitionId,
      }),
    };
  }

  return {
    async approve(raw: OfficePilotApproval) {
      const grant = approval.parse(raw);
      const { binding, capability, startsAt, expiresAt } = grant;
      if ((capability === 'assignmentReview') !== Boolean(grant.checks)) deny();
      const key = { mandateId: binding.mandateId, capability };
      return tx(key, async (q) => {
        if (binding.actorId !== actor.id || grant.approvedBy !== actor.id)
          deny();
        const previous = await head(q, key);
        if (previous?.data.grant.id === grant.id) {
          if (!isDeepStrictEqual(previous.data.grant, grant)) conflict();
          return;
        }
        const at = now();
        if (
          grant.auditorId === actor.id ||
          binding.revision < 1 ||
          (binding.kind !== 'automation' && binding.kind !== 'workflow') ||
          startsAt >= expiresAt ||
          expiresAt <= at ||
          grant.maxFailures > grant.maxRuns ||
          (grant.stage === 4 && grant.entry.accountId !== grant.accountId) ||
          (grant.stage === 5 && startsAt < at) ||
          !(await port.canExecute(q, structuredClone(grant)))
        )
          deny();
        if (
          previous &&
          (previous.data.activeEvent ||
            (['active', 'paused'].includes(previous.data.status) &&
              previous.data.grant.expiresAt > at))
        )
          conflict();
        if (
          grant.stage === 5 &&
          (previous?.data.pilotReceipt !== grant.pilotReceipt ||
            previous.data.grant.accountId !== grant.accountId ||
            !isDeepStrictEqual(previous.data.grant.checks, grant.checks) ||
            !isDeepStrictEqual(previous.data.grant.binding, binding))
        )
          deny();
        if (
          grant.stage === 4 &&
          previous &&
          isDeepStrictEqual(previous.data.grant.binding, binding)
        )
          conflict();
        // Record consumed approval IDs separately so an old grant cannot be
        // installed again after another version has occupied the lane.
        const used = hash('office-pilot-used-approval', grant.id);
        if (await ledgerHead(q, used)) conflict();
        await recordEditorRevision(q, used, 1, laneKind, {
          ...key,
          approvedBy: actor.id,
        });
        await save(q, key, previous?.revision ?? 0, {
          grant,
          status: 'active',
          runs: 0,
          failures: 0,
          pilotReceipt: grant.stage === 5 ? grant.pilotReceipt : undefined,
        });
      });
    },
    inspect(raw: z.infer<typeof lane>) {
      const key = lane.parse(raw);
      return tx(key, async (q) => {
        const state = await head(q, key);
        return state?.data.grant.approvedBy === actor.id
          ? state.data
          : undefined;
      });
    },
    outcome(raw: OfficePilotWake) {
      const key = officePilotWake.parse(raw);
      return tx(key, async (q) => {
        const item = (await job(q, key))?.data;
        if (
          item?.approvalId !== key.approvalId ||
          item.run.binding.actorId !== actor.id
        )
          return;
        return { status: item.status, receipt: item.receipt };
      });
    },
    async reviewResult(raw: OfficePilotWake) {
      const key = officePilotWake.parse(raw);
      if (key.capability !== 'assignmentReview') deny();
      return tx(key, async (q) => {
        const { data: state } = await current(q, key);
        const item = (await job(q, key))?.data;
        if (
          !item ||
          item.approvalId !== key.approvalId ||
          !item.checks ||
          item.status !== 'completed' ||
          !item.receipt
        )
          deny();
        if (
          state.status === 'stopped' ||
          state.grant.expiresAt <= now() ||
          !(await port.canExecute(q, state.grant))
        )
          deny();
        const permit = await preflight(q, state.grant, item.run, key.event);
        if (permit.approvedRequestId !== item.requestId) deny();
        return readAssignmentReview(q, item.run, item.requestId, item.receipt);
      });
    },
    control(
      raw: z.infer<typeof lane>,
      approvalId: string,
      command: 'pause' | 'resume' | 'stop',
    ) {
      const key = lane.parse(raw);
      return tx(key, async (q) => {
        const state = await head(q, key);
        if (
          !state ||
          state.data.grant.id !== approvalId ||
          state.data.grant.approvedBy !== actor.id
        )
          deny();
        if (command === 'stop' && state.data.activeEvent) {
          const wake = { ...key, approvalId, event: state.data.activeEvent };
          const item = await job(q, wake);
          if (!item) conflict();
          const saved = await receipt(q, item);
          await settle(
            q,
            wake,
            state,
            item,
            saved ? 'completed' : 'cancelled',
            saved,
            true,
          );
          return;
        }
        const { status, grant } = state.data;
        if (status === 'stopped' || status === 'exhausted') return;
        if (
          command === 'resume' &&
          (grant.expiresAt <= now() || !(await port.canExecute(q, grant)))
        )
          deny();
        const next =
          command === 'pause'
            ? 'paused'
            : command === 'resume'
              ? 'active'
              : 'stopped';
        if (next !== status)
          await save(q, key, state.revision, { ...state.data, status: next });
      });
    },
    async enqueue(raw: OfficePilotWake) {
      const key = officePilotWake.parse(raw);
      return tx(key, async (q) => {
        const state = await current(q, key);
        const existing = await job(q, key);
        if (existing) return 'duplicate';
        await usable(q, state.data);
        if (
          state.data.activeEvent ||
          state.data.runs >= state.data.grant.maxRuns
        )
          conflict();
        const run = officeRun.parse(
          await port.resolveRun(q, state.data.grant, key.event),
        );
        if (
          (key.capability === 'assignmentReview') !==
            (run.effect.actionId === assignmentAction) ||
          !isDeepStrictEqual(run.binding, state.data.grant.binding) ||
          !isDeepStrictEqual(run.event, key.event)
        )
          deny();
        const permit = await preflight(q, state.data.grant, run, key.event);
        const checks = state.data.grant.checks;
        if (
          checks &&
          assignmentReviewRequest(run, checks) !== permit.approvedRequestId
        )
          deny();
        await recordEditorRevision(
          q,
          jobKey(key),
          1,
          jobKind,
          jobState.parse({
            approvalId: key.approvalId,
            run,
            ...(checks ? { checks } : {}),
            status: 'queued',
            requestId: permit.approvedRequestId,
          }),
        );
        await save(q, key, state.revision, {
          ...state.data,
          activeEvent: key.event,
          runs: state.data.runs + 1,
        });
        return 'queued';
      });
    },
    async question(raw: OfficePilotWake) {
      const key = officePilotWake.parse(raw);
      const { run, response } = await personResponse(key);
      const result = await response.inspect();
      if (result.status !== 'waiting') conflict();
      return { ...result, runId: run.runId, profileId: run.binding.profileId };
    },
    async answer(raw: OfficePilotWake, reply: unknown) {
      const key = officePilotWake.parse(raw);
      const { response } = await personResponse(key);
      const result = await response.answer(reply);
      if (result.status !== 'completed') conflict();
      return tx(key, async (q) => {
        const found = await job(q, key);
        if (found?.data.approvalId !== key.approvalId) deny();
        const saved = await receipt(q, found);
        if (!saved || saved !== result.receipt) conflict();
        if (found.data.status === 'waiting') {
          const state = await current(q, key);
          await settle(q, key, state, found, 'completed', saved);
        } else if (
          found.data.status !== 'completed' ||
          found.data.receipt !== saved
        ) {
          conflict();
        }
        return { status: 'completed' as const, receipt: saved };
      });
    },
    async execute(raw: OfficePilotWake, signal?: AbortSignal) {
      const key = officePilotWake.parse(raw);
      const item = await tx(key, async (q) => {
        const found = await job(q, key);
        if (
          found?.data.approvalId !== key.approvalId ||
          found.data.run.binding.actorId !== actor.id
        )
          return;
        if (found.data.status !== 'queued' && found.data.status !== 'waiting')
          return found;
        const state = await current(q, key);
        const saved = await receipt(q, found);
        if (saved) {
          await settle(q, key, state, found, 'completed', saved);
          return {
            ...found,
            data: {
              ...found.data,
              status: 'completed' as const,
              receipt: saved,
            },
          };
        }
        return state.data.status === 'active' || found.data.status === 'waiting'
          ? found
          : undefined;
      });
      if (!item || item.data.status !== 'queued')
        return item?.data.status ?? 'inactive';
      let result:
        | Awaited<ReturnType<ReturnType<typeof boundResponse>['start']>>
        | Awaited<ReturnType<typeof runAssignmentReview>>;
      try {
        result = item.data.checks
          ? await runAssignmentReview(
              db,
              actor,
              item.data.run,
              item.data.checks,
              boundPort(key, item, signal),
            )
          : await boundResponse(
              key,
              item,
              { via: 'event', event: key.event },
              signal,
            ).start();
      } catch (error) {
        if (
          signal?.aborted ||
          (error instanceof CrmError && error.status === 409)
        )
          throw error;
        if (!(error instanceof CrmError && error.status === 403)) throw error;
        return tx(key, async (q) => {
          const state = await current(q, key);
          const found = await job(q, key);
          if (!found || found.data.status !== 'queued')
            return found?.data.status ?? 'inactive';
          const saved = await receipt(q, found);
          if (saved) {
            await settle(q, key, state, found, 'completed', saved);
            return 'completed';
          }
          if (state.data.status !== 'active') return 'inactive';
          await settle(q, key, state, found, 'failed');
          return 'failed';
        });
      }
      if (result.status !== 'completed' && result.status !== 'waiting')
        return result.status;
      return tx(key, async (q) => {
        const state = await current(q, key);
        const found = await job(q, key);
        if (!found || found.data.status !== 'queued')
          return found?.data.status ?? 'inactive';
        const saved =
          result.status === 'completed' ? await receipt(q, found) : undefined;
        if (
          result.status === 'completed' &&
          (!saved || saved !== result.receipt)
        )
          conflict();
        await settle(q, key, state, found, result.status, saved);
        return result.status;
      });
    },
  };
}
