import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { serviceRevoked } from '../crm-agents/model-services.js';
import {
  modelKeyOf,
  resolveOfficeModels,
} from '../crm-agents/office-model-policy.js';
import type { Actor } from './authorization.js';
import {
  type manualProposalRequest,
  reviewCompanyProposal,
  reviewBlock,
} from './office-manual-proposal.js';

const reasons = z.enum([
  ...reviewBlock.shape.reason.options,
  'runUnavailable',
  'servicesUnavailable',
  'modelUnavailable',
  'connectionUnavailable',
  'metadataUnavailable',
  'changed',
  'unavailable',
]);
// Expose only short operator metadata, never arbitrary labels, endpoints,
// provider errors, prompts, titles, identities, or account and budget amounts.
const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u);
const time = { checkedAt: z.iso.datetime() };
export const officeModelReadiness = z.discriminatedUnion('status', [
  z.strictObject({
    ...time,
    status: z.literal('blocked'),
    reason: reasons,
  }),
  z.strictObject({
    ...time,
    status: z.literal('configured'),
    declaredRegion: code,
    priceVersion: code,
    dataTypes: z.tuple([z.literal('crm'), z.literal('text')]),
    tools: z.tuple([]),
    budget: z.literal('withinLimitsAtCheck'),
    providerProof: z.literal('unverified'),
  }),
]);
export type OfficeModelReadiness = z.infer<typeof officeModelReadiness>;
export type OfficeModelReadinessRequest = z.infer<typeof manualProposalRequest>;

const dataTypes = ['crm', 'text'] as const;
function blocked(reason: z.infer<typeof reasons>): OfficeModelReadiness {
  return { status: 'blocked', reason, checkedAt: new Date().toISOString() };
}

async function connectionSnapshot(
  db: DatabaseManager,
  agents: Agents,
  modelId: string,
  provider: string,
) {
  const selection = await resolveOfficeModels(agents, db, {
    task: 'editor',
    context: 'manual',
    allowed: [modelId],
    dataTypes,
    tools: [],
  });
  if (selection.status !== 'allowed' || selection.models.length !== 1)
    return 'modelUnavailable' as const;
  const [model] = selection.models;
  if (
    modelKeyOf(model) !== modelId ||
    serviceRevoked(agents, model.modelService)
  )
    return 'modelUnavailable' as const;
  try {
    // The native service resolves and opens the stored connection locally.
    // Keep it only for comparison inside this request. No SDK or live probe.
    const connection = await agents.models.services.connectionFor(
      model,
      'chat',
    );
    const providers = agents.models.providers
      .list()
      .filter(
        (entry) => entry.name === provider && entry.kinds.includes('chat'),
      );
    const [registered] = providers;
    if (
      providers.length !== 1 ||
      connection.provider !== provider ||
      !(connection.baseUrl || registered?.defaultBaseUrl) ||
      (registered.keyRequired && !connection.apiKey)
    )
      return 'connectionUnavailable' as const;
    if (serviceRevoked(agents, model.modelService))
      return 'modelUnavailable' as const;
    return {
      modelService: model.modelService,
      baseUrl: connection.baseUrl ?? registered.defaultBaseUrl,
      apiKey: connection.apiKey,
    };
  } catch {
    return 'connectionUnavailable' as const;
  }
}

// A read-only diagnosis of the existing personal company text-proposal path.
// That path proves the immutable run, source restrictions and current cost
// limits. Two reviews bracket the native connection reads. Nothing
// returned here can authorize a dispatch.
export async function inspectOfficeModelReadiness(
  db: DatabaseManager,
  agents: Agents | undefined,
  resolveActor: () => Promise<Actor | null | undefined>,
  command: OfficeModelReadinessRequest,
  signal: AbortSignal,
): Promise<OfficeModelReadiness> {
  const review = () => reviewCompanyProposal(db, resolveActor, command, signal);
  try {
    const initial = await review();
    if (!initial || signal.aborted) return blocked('runUnavailable');
    if ('reason' in initial) return blocked(initial.reason);
    if (!agents) return blocked('servicesUnavailable');

    const region = code.safeParse(initial.region);
    const price = code.safeParse(initial.tariff);
    if (!region.success || !price.success)
      return blocked('metadataUnavailable');

    const connection = () =>
      connectionSnapshot(db, agents, initial.model, initial.provider);
    const first = await connection();
    if (typeof first === 'string') return blocked(first);

    const current = await connection();
    if (
      typeof current === 'string' ||
      current.modelService !== first.modelService ||
      current.baseUrl !== first.baseUrl ||
      current.apiKey !== first.apiKey
    )
      return blocked('changed');

    const latest = await review();
    if (
      signal.aborted ||
      !latest ||
      'reason' in latest ||
      latest.reviewId !== initial.reviewId ||
      serviceRevoked(agents, current.modelService)
    )
      return blocked('changed');

    return {
      status: 'configured',
      checkedAt: new Date().toISOString(),
      declaredRegion: region.data,
      priceVersion: price.data,
      dataTypes: [...dataTypes],
      tools: [],
      budget: 'withinLimitsAtCheck',
      providerProof: 'unverified',
    };
  } catch {
    // No serialized provider, database or validation errors, including logs.
    return blocked('unavailable');
  }
}
