import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import type { ModelRef, Work } from './work-agents.js';
import { serviceRevoked } from './model-services.js';

export const modelKeyOf = (model: ModelRef): string =>
  `${model.modelService}/${model.model}`;

type Candidate = ModelRef & { provider: string };
export async function chatModels(agents: Agents): Promise<Candidate[]> {
  const { services } = await agents.models.gateway.catalog('chat');
  return services.flatMap((service) =>
    serviceRevoked(agents, service.name)
      ? []
      : service.models
          .filter((model) => model.kind === 'chat')
          .map((model) => ({
            modelService: service.name,
            model: model.value,
            provider: service.provider,
          })),
  );
}

const id = z.string().trim().min(1);
const key = z.string().regex(/^[^/\s]+\/.+$/u);
// One server-owned crmSettings row per task. No row preserves native setup.
// A present row is exhaustive, including when its grants are empty. Never
// combine capabilities from different grants or infer region from a name.
const policySchema = z.strictObject({
  version: z.literal(1),
  primary: key,
  fallbacks: z.array(key),
  regions: z.array(id),
  grants: z.array(
    z.strictObject({
      key,
      provider: id,
      region: id,
      contexts: z.array(id),
      dataTypes: z.array(id),
      tools: z.array(id),
    }),
  ),
});
export { policySchema as officeModelPolicy };

// Preview only a single unambiguous declared destination. The actual
// catalog and the service revocation check still run at dispatch time.
export function manualTextDestination(value: unknown, modelId: string) {
  const policy = policySchema.safeParse(value).data;
  if (!policy || ![policy.primary, ...policy.fallbacks].includes(modelId))
    return;
  const matching = policy.grants.filter(
    (g) =>
      g.key === modelId &&
      policy.regions.includes(g.region) &&
      g.contexts.includes('manual') &&
      ['crm', 'text'].every((type) => g.dataTypes.includes(type)),
  );
  if (matching.length !== 1) return;
  return { provider: matching[0].provider, region: matching[0].region };
}

export type OfficeModelPolicy = z.infer<typeof policySchema>;
export interface OfficeModelRequest {
  task: Work | 'assistant' | 'editor';
  context: string;
  dataTypes: readonly string[];
  tools: readonly string[];
  // Native constraints can only narrow the server policy.
  allowed?: readonly string[];
  preferred?: string;
}
export const officeModelPolicyId = (task: OfficeModelRequest['task']): string =>
  `office-model-policy:${task}`;

export type OfficeModelDecision =
  | { status: 'blocked' | 'unconfigured'; models: [] }
  | { status: 'allowed'; models: [ModelRef, ...ModelRef[]] };

const blocked = { status: 'blocked', models: [] } satisfies OfficeModelDecision;

// Resolve anew before use. Callers supply trusted operation requirements,
// never a client-provided policy, grant or replacement catalog.
export async function resolveOfficeModels(
  agents: Agents,
  database: DatabaseManager | null,
  request: OfficeModelRequest,
): Promise<OfficeModelDecision> {
  try {
    const row =
      database &&
      (await database
        .query()
        .selectFrom('crmSettings')
        .select('value')
        .where('id', '=', officeModelPolicyId(request.task))
        .executeTakeFirst());
    const policy = row
      ? policySchema.parse(
          typeof row.value === 'string' ? JSON.parse(row.value) : row.value,
        )
      : null;
    if (!policy && request.task === 'editor')
      return { status: 'unconfigured', models: [] };
    const offered = await chatModels(agents);
    const available = offered.filter((model) => {
      const key = modelKeyOf(model);
      if (request.allowed && !request.allowed.includes(key)) return false;
      return (
        !policy ||
        policy.grants.some(
          (grant) =>
            grant.key === key &&
            grant.provider === model.provider &&
            policy.regions.includes(grant.region) &&
            grant.contexts.includes(request.context) &&
            request.dataTypes.every((type) => grant.dataTypes.includes(type)) &&
            request.tools.every((tool) => grant.tools.includes(tool)),
        )
      );
    });
    let order: string[];
    if (policy) {
      order = [policy.primary, ...policy.fallbacks];
      if (request.preferred)
        order = order.includes(request.preferred)
          ? [request.preferred, ...policy.fallbacks]
          : policy.fallbacks;
    } else if (request.task === 'assistant') {
      // The legacy explicit assistant list also authorizes alternatives.
      // An unrestricted catalog is not a replacement list for a lost default.
      order = available.map(modelKeyOf);
      if (request.preferred) {
        if (!request.allowed && !order.includes(request.preferred))
          return blocked;
        order.unshift(request.preferred);
      }
    } else if (request.preferred) {
      order = [request.preferred];
    } else {
      // effectiveChat silently substitutes the first service for a revoked
      // default. Only trust the stored selection, or a sole unambiguous offer.
      const saved = (await agents.models.services?.defaults?.())?.chat;
      order = saved
        ? [modelKeyOf(saved)]
        : offered.length === 1
          ? [modelKeyOf(offered[0])]
          : [];
    }
    const selected = [...new Set(order)].flatMap((key) => {
      const match = available.find((model) => modelKeyOf(model) === key);
      return match
        ? [{ modelService: match.modelService, model: match.model }]
        : [];
    });
    const [first, ...rest] = selected;
    if (first) return { status: 'allowed', models: [first, ...rest] };
    return !policy && !request.preferred && !request.allowed && !order.length
      ? { status: 'unconfigured', models: [] }
      : blocked;
  } catch {
    // Includes invalid persisted JSON, unavailable settings and gateway errors.
    return blocked;
  }
}
