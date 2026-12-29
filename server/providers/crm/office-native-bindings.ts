import { isDeepStrictEqual } from 'node:util';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { flowDefinition } from './office-flows.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

type Definition = z.infer<typeof flowDefinition>;

const historicalSources = z.object({
  recipe: z
    .object({ sources: z.array(z.object({ id: z.uuid() })).optional() })
    .optional(),
});

// Templates are instantiated as new drafts by the native library. A new
// template must not reinterpret groups, prompts or sources of a saved flow.
export async function verifyNativeBindings(
  query: QueryAdapter,
  ownerId: string,
  flowId: string,
  prior: Definition | undefined,
  next: Definition,
  proposal: boolean,
) {
  if (!prior) return;
  if (
    prior.kind !== next.kind ||
    prior.recipe?.id !== next.recipe?.id ||
    prior.businessCheck?.id !== next.businessCheck?.id ||
    prior.businessCheck?.version !== next.businessCheck?.version
  )
    throw new CrmError('conflict', 409);
  // A proposal can change guided controls, not transport a different native
  // selection as part of the unpatched base of an existing flow.
  if (
    proposal &&
    (!isDeepStrictEqual(prior.businessCheck, next.businessCheck) ||
      !isDeepStrictEqual(prior.recipe, next.recipe) ||
      !isDeepStrictEqual(prior.ruleIds ?? [], next.ruleIds ?? []) ||
      prior.ruleStamp !== next.ruleStamp)
  )
    throw new CrmError('conflict', 409);
  if (!prior.recipe || !next.recipe || proposal) return;
  const before = new Map(prior.recipe.sources?.map((s) => [s.id, s]));
  const added = new Set<string>();
  for (const source of next.recipe.sources ?? []) {
    const current = before.get(source.id);
    if (!current) {
      added.add(source.id);
      continue;
    }
    const replaced =
      current.text !== source.text || current.name !== source.name;
    // Multiple replacements can be staged before a native save. Access
    // changes alone preserve the version. A blocked source must first be
    // explicitly reopened, without a simultaneous content replacement.
    if (
      source.version < current.version ||
      (replaced && source.version === current.version) ||
      (!current.read && (replaced || source.version !== current.version)) ||
      (current.read && !source.read && next.recipe.values.knowledgeText)
    )
      throw new CrmError('conflict', 409);
  }
  if (!added.size) return;
  // A removed source cannot silently reappear under a retired UUID.
  const history = await query
    .selectFrom('officeFlowVersions')
    .select('definition')
    .where('ownerId', '=', ownerId)
    .where('flowId', '=', flowId)
    .execute();
  for (const row of history) {
    const stored = historicalSources.safeParse(jsonValue(row.definition));
    if (
      !stored.success ||
      stored.data.recipe?.sources?.some((source) => added.has(source.id))
    )
      throw new CrmError('conflict', 409);
  }
}
