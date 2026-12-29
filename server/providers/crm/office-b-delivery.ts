import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import {
  deliverySource,
  storedDeliveryReview,
  type DeliverySource,
} from './office-b-delivery-source.js';
import type { OfficeBEvent } from './office-b-events.js';
import { officeEffectIdentity } from './office-b-identity.js';
import { questionSchema, runAnswer } from './office-b-question.js';
import {
  isolatedOfficeStep,
  type OfficeEntry,
  type OfficeTestPort,
} from './office-b-runtime.js';
import type { commercialReview } from './office-commercial-review.js';
import { recordEditorRevision } from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import { requireProfileMandate } from './office-profile-mandate.js';
import { CrmError } from './schema.js';

type Report = ReturnType<typeof commercialReview>;
export interface DeliveryReviewPort extends OfficeTestPort {
  // Trusted, already authorized evidence service. No document text, provider
  // calls, prices or caller-supplied quantities enter the run ledger.
  review(q: QueryAdapter, run: OfficeRun): Promise<Report | undefined>;
}
type StoredDeliveryPort = OfficeTestPort & {
  source: DeliverySource;
  entry?: Extract<OfficeEntry, { via: 'event' }>;
};
const kind = 'office-b-delivery-review';
const hash = (...values: unknown[]) =>
  createHash('sha256')
    .update(JSON.stringify([kind, ...values]))
    .digest('hex');
const result = z.strictObject({
  request: z.string().length(64),
  decision: z.enum(['complete', 'monitor', 'clarify']),
  answer: z.string().length(64).optional(),
  resultId: z.uuid().optional(),
});
function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}

function position(run: OfficeRun, report: Report, source?: DeliverySource) {
  const { caseId, actionId, targetId } = run.effect;
  const lines = report.lines.filter((l) => l.lineId === targetId);
  if (
    actionId !== 'reviewDelivery' ||
    (run.event.source !== 'mail' &&
      (!source || !['time', 'record'].includes(run.event.source))) ||
    report.orderId !== caseId ||
    lines.length !== 1
  )
    deny();
  const line = lines[0];
  const { delivered, open, excess, entries } = line.delivery;
  if (
    !line.unit.trim() ||
    line.cancelled ||
    !Number.isFinite(line.ordered) ||
    line.ordered <= 0 ||
    delivered === null ||
    !Number.isFinite(delivered) ||
    delivered <= 0 ||
    open === null ||
    !Number.isFinite(open) ||
    open < 0 ||
    excess !== 0 ||
    (run.event.source === 'mail'
      ? !entries.some((e) => e.messageId === run.event.eventId)
      : !entries.length)
  )
    deny();
  return {
    lineId: line.lineId,
    unit: line.unit,
    ordered: line.ordered,
    delivered,
    open,
    cancelled: line.cancelledQuantity,
    entries,
  };
}

// Only a trusted approver creates a grant. This ID binds the exact line and
// evidence versions, not the report generation time or unrelated orders.
export function deliveryApprovalId(
  run: OfficeRun,
  report: Report,
  source?: DeliverySource,
) {
  if (source)
    return hash(
      'stored-approval',
      officeRun.parse(run),
      deliverySource.parse(source),
      position(run, report, source),
    );
  return hash('approval', officeRun.parse(run), position(run, report));
}

// The isolated host may explicitly supply a captured start. The runtime
// verifies approver, actor, expiry, budget, stops and run on every access.
export function manualDeliveryReview(
  db: DatabaseManager,
  actor: Actor,
  input: OfficeRun,
  port: DeliveryReviewPort | StoredDeliveryPort,
) {
  const run = officeRun.parse(input);
  const source =
    'source' in port ? deliverySource.parse(port.source) : undefined;
  const entry = 'source' in port ? port.entry : undefined;
  // This isolated adapter relies on SQLite write serialization. Other
  // engines require a shared revision lock with all flow writers.
  if (
    source &&
    (process.env.NODE_ENV !== 'test' || db.connection().dialect !== 'sqlite')
  )
    deny();
  const stepId = source?.decisionId ?? 'reviewRemainingDelivery';
  const key = officeEffectIdentity(run);
  const receipt = hash('receipt', key);
  const verified = new WeakMap<
    QueryAdapter,
    {
      event: OfficeBEvent;
      grant: Awaited<ReturnType<OfficeTestPort['current']>>;
    }
  >();
  const step = isolatedOfficeStep(
    db,
    actor,
    run,
    {
      now: () => port.now(),
      current: async (q, value, event) => {
        if (
          !event ||
          (entry
            ? !['time', 'record'].includes(event.source) ||
              value.effect.occurrenceId !== event.eventId
            : event.source !== 'mail')
        )
          deny();
        const grant = await port.current(q, value, event);
        if (!grant?.approvedRequestId) return;
        if (source) {
          if (event.chainDepth !== 0 || grant.budget.kind !== 'free') deny();
          await requireProfileMandate(q, actor, run.binding.profileId);
        }
        verified.set(q, { event, grant: structuredClone(grant) });
        return grant;
      },
    },
    entry ?? {
      via: 'click',
      actorId: actor.id,
      selectionId: run.binding.definitionId,
    },
    source?.decisionId,
  );
  async function load(q: QueryAdapter, writing = false) {
    const checked = verified.get(q);
    if (!checked) deny();
    const report = source
      ? await storedDeliveryReview(q, run, source, checked.event, writing)
      : 'review' in port
        ? await port.review(q, structuredClone(run))
        : undefined;
    if (!report) deny();
    const request = deliveryApprovalId(run, report, source);
    if (source) await requireProfileMandate(q, actor, run.binding.profileId);
    const grant = await port.current(q, structuredClone(run), checked.event);
    if (
      !grant?.approved ||
      !isDeepStrictEqual(grant, checked.grant) ||
      grant.approvedRequestId !== request ||
      grant.stopped ||
      grant.approvedUntil <= port.now() ||
      Object.values(grant.stops).some(Boolean)
    )
      deny();
    return {
      request,
      line: {
        ...position(run, report, source),
        displayOpen: report.lines.find((l) => l.lineId === run.effect.targetId)
          ?.delivery.displayOpen,
      },
      until: grant.approvedUntil,
    };
  }
  async function inspect() {
    return step.readLocal(async (q, state) => {
      const { request, line } = await load(q);
      if (!state || state.status === 'running')
        return {
          status: state ? 'running' : 'ready',
          request,
          partial: line.open > 0,
        } as const;
      if (state.status === 'waiting' && state.question?.form) {
        if (
          state.question.stepId !== stepId ||
          state.question.id !== hash('question', request)
        )
          conflict();
        if (state.question.expiresAt <= port.now())
          return { status: 'expired' } as const;
        return {
          status: 'waiting',
          stepId,
          question: state.question.form,
        } as const;
      }
      if (state.status !== 'completed' || state.receipts[0] !== receipt)
        conflict();
      const stored = await ledgerHead(q, receipt);
      const record = result.safeParse(stored?.entry).data;
      if (
        stored?.revision !== 1 ||
        stored.kind !== kind ||
        record?.request !== request ||
        record.resultId !== source?.resultId
      )
        conflict();
      return {
        status: 'completed',
        receipt,
        decision: record.decision,
        answer: record.answer,
        remaining: line.displayOpen?.value ?? line.open,
        unit: line.displayOpen?.unit ?? line.unit,
      } as const;
    });
  }
  async function save(
    q: QueryAdapter,
    request: string,
    decision: z.infer<typeof result>['decision'],
    answer?: string,
  ) {
    await recordEditorRevision(
      q,
      receipt,
      1,
      kind,
      result.parse({ request, decision, answer, resultId: source?.resultId }),
    );
    if ((await load(q)).request !== request) deny();
    return receipt;
  }
  return {
    inspect,
    async start() {
      const preview = await inspect();
      if (preview.status !== 'ready' && preview.status !== 'running')
        return preview;
      try {
        const lease = await step.reserve(preview.request);
        if (!lease) return inspect();
        if (!preview.partial) {
          await step.local(lease, async (q) => {
            const fresh = await load(q, true);
            if (fresh.request !== preview.request || fresh.line.open !== 0)
              conflict();
            return save(q, fresh.request, 'complete');
          });
        } else {
          await step.askLocal(lease, async (q, state) => {
            const { request, line, until } = await load(q, true);
            if (request !== preview.request || !line.open) conflict();
            const id = hash('question', request);
            const form = questionSchema.parse({
              id,
              revision: state.revision + 1,
              mode: 'direct',
              prompt:
                'Wie soll die Restmenge für Position ' +
                line.lineId +
                ' behandelt werden?',
              reason:
                line.delivered +
                ' ' +
                line.unit +
                ' geliefert, ' +
                (line.displayOpen?.value ?? line.open) +
                ' ' +
                (line.displayOpen?.unit ?? line.unit) +
                ' offen.',
              options: [
                {
                  id: 'monitor',
                  label: 'Restmenge offen halten',
                  consequence:
                    'Die Position bleibt zur Nachprüfung vorgemerkt. Es wird nichts versendet.',
                },
                {
                  id: 'clarify',
                  label: 'Klärung vormerken',
                  consequence:
                    'Die offene Menge wird lokal zur Klärung gekennzeichnet. Es erfolgt keine Bestellung.',
                },
              ],
            });
            return {
              kind: 'ask',
              question: {
                id,
                form,
                stepId,
                options: ['monitor', 'clarify'],
                expiresAt: until,
                onInvalid: 'end',
              },
            };
          });
        }
      } catch (error) {
        if (!(error instanceof CrmError && error.status === 409)) throw error;
        const current = await inspect();
        if (current.status === 'running' || current.status === 'ready')
          throw error;
        return current;
      }
      return inspect();
    },
    async answer(raw: unknown) {
      const response = runAnswer.safeParse(raw).data;
      if (!response) deny();
      const fingerprint = hash('answer', response);
      try {
        await step.respondLocal(response, async (q, _key, state) => {
          const { request, line } = await load(q, true);
          const decision = state.response?.optionIds[0];
          if (
            !line.open ||
            (decision !== 'monitor' && decision !== 'clarify') ||
            response.questionId !== hash('question', request)
          )
            deny();
          return save(q, request, decision, fingerprint);
        });
      } catch (error) {
        if (!(error instanceof CrmError && error.status === 409)) throw error;
        // A lost response can return the original result, never a new decision.
        const old = await inspect();
        if (old.status !== 'completed' || old.answer !== fingerprint)
          throw error;
        return old;
      }
      return inspect();
    },
  };
}
