import { isDeepStrictEqual } from 'node:util';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import {
  type OfficeCostRequest,
  type OfficeCostOutcome,
  OfficeCostError,
  reserveOfficeCost,
  reconcileOfficeCost,
} from './office-cost-reservation.js';
import type { officeKnowledgeAccess } from './office-knowledge-access.js';

type Knowledge = ReturnType<typeof officeKnowledgeAccess>;
type Evidence = Extract<
  Awaited<ReturnType<Knowledge['context']>>,
  { status: 'ready' }
>['evidence'];
type Binding = {
  cost: OfficeCostRequest;
  // Includes the approved flow, model, actor, scope, grants and instruction revisions.
  stamp: string;
  knowledgeVersion?: string;
};
type ModelPort = {
  // Both functions are trusted server adapters. Never accept these from an HTTP body.
  resolve: () => Promise<Binding | undefined>;
  knowledge?: Knowledge;
  acceptInput?: (documents: Evidence) => boolean;
  ask: (request: {
    modelId: string;
    maximum: OfficeCostRequest['maximum'];
    documents: Evidence;
    signal: AbortSignal;
  }) => Promise<unknown>;
};
const result = z.strictObject({
  text: z.unknown(),
  usage: z.strictObject({
    input: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    tools: z.number().int().nonnegative(),
  }),
});
const replyText = z.string().trim().min(1).max(32000);
const blocked = { status: 'blocked' } as const;

// One manual turn, no automatic retries or side effects from model text.
// A missing acknowledgement holds the full reservation until reconciliation.
export async function manualModelTurn(
  db: DatabaseManager,
  port: ModelPort,
  signal: AbortSignal,
) {
  if (signal.aborted) return blocked;
  const binding = structuredClone(await port.resolve());
  if (
    !binding?.stamp ||
    signal.aborted ||
    !!port.knowledge !== !!binding.knowledgeVersion
  )
    return blocked;
  const { cost, knowledgeVersion } = binding;
  const { mandateId, profileId, personId, runId, operationId } = cost;
  const identity = { mandateId, profileId, personId, runId, operationId };
  const current = async () =>
    !signal.aborted && isDeepStrictEqual(binding, await port.resolve());
  const available = async () =>
    !knowledgeVersion ||
    (await port.knowledge?.resume(knowledgeVersion))?.status === 'ready';
  if (!(await available()) || signal.aborted) return blocked;
  const held = await reserveOfficeCost(db, cost);
  if (!held.start) return { status: 'replay', receipt: held } as const;

  const reconcile = (outcome: OfficeCostOutcome) =>
    reconcileOfficeCost(db, identity, outcome, cost.price);
  const pending = async (
    reason: Extract<OfficeCostOutcome, { status: 'pending' }>['reason'],
  ) => {
    await reconcile({ status: 'pending', reason });
    return { status: 'pending' } as const;
  };
  const authorizedInput = async () => {
    const source = knowledgeVersion
      ? await port.knowledge?.context(knowledgeVersion)
      : undefined;
    if (knowledgeVersion && source?.status !== 'ready') return;
    const documents = source?.status === 'ready' ? source.evidence : [];
    if (port.acceptInput && !port.acceptInput(documents)) return;
    // Resolving the model and grants may itself race with source revocation.
    if ((await current()) && (await available())) return documents;
  };
  const documents = signal.aborted
    ? undefined
    : await authorizedInput().catch(() => undefined);
  if (!documents || signal.aborted) {
    await reconcile({ status: 'settled', attempts: [] });
    return blocked;
  }

  let raw: unknown;
  try {
    raw = await port.ask({
      modelId: cost.price.modelId,
      maximum: { ...cost.maximum, retries: 0 },
      documents,
      signal,
    });
  } catch (error) {
    const failure = error as { statusCode?: unknown; name?: unknown } | null;
    return pending(
      signal.aborted
        ? 'interrupted'
        : failure?.statusCode === 429
          ? 'rateLimit'
          : failure?.name === 'TimeoutError'
            ? 'timeout'
            : 'unknown',
    );
  }
  const response = result.safeParse(raw);
  if (!response.success)
    return pending(signal.aborted ? 'interrupted' : 'invalidOutput');

  // Final usage can be authoritative even when the response text is unusable.
  let receipt;
  try {
    receipt = await reconcile({
      status: 'settled',
      attempts: [response.data.usage],
    });
  } catch (error) {
    if (error instanceof OfficeCostError && error.code === 'usage')
      return pending(signal.aborted ? 'interrupted' : 'invalidOutput');
    throw error;
  }
  const text = replyText.safeParse(response.data.text);
  if (!text.success || signal.aborted) return blocked;
  const canShow = async () => (await current()) && (await available());
  if (!(await canShow().catch(() => false)) || signal.aborted) return blocked;
  return { status: 'ready', text: text.data, receipt } as const;
}
