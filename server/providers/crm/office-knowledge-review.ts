import { z } from 'zod';
import { type Actor } from './authorization.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits } from './office-grants.js';
import { officeKnowledgeAccess } from './office-knowledge-access.js';
import {
  knowledgeBindingId,
  knowledgeDefinitionDigest,
  matchesKnowledgeBinding,
  provisionedKnowledgeBinding,
  storedKnowledgeBinding,
} from './office-knowledge-bindings.js';
import {
  archiveRequirement,
  digest,
  knowledgeRequirement,
  sha256,
  type KnowledgeReader,
} from './office-knowledge-sources.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { activationCurrent } from './office-modul-activation.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

const positiveInteger = z
  .string()
  .regex(/^[1-9]\d{0,14}$/u)
  .transform(Number);
const sourceIndex = z
  .string()
  .regex(/^(0|[1-9]\d?)$/u)
  .transform(Number);
export const knowledgeReviewQuery = z
  .strictObject({
    flowId: z.uuid(),
    profileId: z.uuid(),
    revision: positiveInteger,
    knowledgeVersion: digest.optional(),
    index: sourceIndex.optional(),
    bindingCheck: z.literal('staged').optional(),
  })
  .refine(
    ({ knowledgeVersion, index }) =>
      (knowledgeVersion === undefined) === (index === undefined),
    {
      message: 'A source index and knowledge version are required together',
      path: ['index'],
    },
  )
  .refine(({ bindingCheck, index }) => !bindingCheck || index === undefined, {
    message: 'A staged binding check cannot open a source',
    path: ['bindingCheck'],
  });

const evidenceFields = {
  at: z.iso.datetime(),
  value: z.union([
    z.string().regex(/^[A-Z0-9-]{1,36}$/u),
    z.number().int().positive(),
  ]),
};
export const knowledgeReviewResult = z.union([
  z.strictObject({
    status: z.literal('blocked'),
    reason: z.enum([
      'unavailable',
      'inactive',
      'unbound',
      'sourceUnavailable',
      'legacyProfileScope',
      'stagedUnavailable',
    ]),
  }),
  z.strictObject({ status: z.literal('conflict') }),
  z.strictObject({ status: z.literal('checked'), companyId: z.uuid() }),
  z.strictObject({
    status: z.literal('ready'),
    view: z.literal('index'),
    version: digest,
    hits: z
      .array(
        z.strictObject({
          fact: archiveRequirement.shape.fact,
          index: z.number().int().min(0).max(99),
        }),
      )
      .max(100),
  }),
  z.strictObject({
    status: z.literal('ready'),
    view: z.literal('source'),
    version: digest,
    index: z.number().int().min(0).max(99),
    source: z.discriminatedUnion('kind', [
      archiveRequirement.extend({
        kind: z.literal('document'),
        ...evidenceFields,
      }),
      knowledgeRequirement.extend({
        kind: z.literal('knowledge'),
        ...evidenceFields,
      }),
    ]),
  }),
]);

export {
  knowledgeBindingId,
  knowledgeDefinitionDigest,
  storedKnowledgeBinding,
};

async function readBinding(
  service: CrmService,
  scope: Parameters<typeof matchesKnowledgeBinding>[1],
  staged: boolean,
) {
  if (staged) {
    const path = process.env.OFFICE_KNOWLEDGE_STAGED_BINDINGS_FILE;
    return path ? provisionedKnowledgeBinding(path, scope, true) : undefined;
  }
  const path = process.env.OFFICE_KNOWLEDGE_BINDINGS_FILE;
  if (path !== undefined) return provisionedKnowledgeBinding(path, scope);
  const source = await service.database
    .query()
    .selectFrom('crmSettings')
    .select(['value', 'updatedAt'])
    .where(
      'id',
      '=',
      knowledgeBindingId(scope.ownerId, scope.flowId, scope.revision),
    )
    .executeTakeFirst();
  const entry = storedKnowledgeBinding.safeParse(jsonValue(source?.value));
  return entry.success
    ? { entry: entry.data, generation: source?.updatedAt }
    : undefined;
}

type Query = z.infer<typeof knowledgeReviewQuery>;
type Review = z.infer<typeof knowledgeReviewResult>;
type Reason = Extract<Review, { status: 'blocked' }>['reason'];
const blocked = (reason: Reason): Review => ({ status: 'blocked', reason });

export async function reviewOfficeKnowledge(
  service: CrmService,
  freshActor: () => Promise<Actor | undefined>,
  input: Query,
  reader?: KnowledgeReader,
): Promise<Review> {
  const { profileId, flowId, revision } = input;
  const staged = input.bindingCheck === 'staged';
  let reason: Reason = 'unavailable';
  const resolve = async () => {
    reason = 'unavailable';
    const actor = await freshActor();
    if (!actor || actor.origin || actor.via) return;
    const db = service.database;
    const q = db.query();
    const row = await q
      .selectFrom('officeFlowVersions')
      .select('definition')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision)
      .executeTakeFirst();
    const saved = flowDefinition.safeParse(jsonValue(row?.definition));
    if (
      !saved.success ||
      saved.data.profileId !== profileId ||
      !usesKnowledge(saved.data) ||
      !(await profilePermits(db, actor, saved.data)) ||
      !(await sheet(db, actor, saved.data))
    )
      return;

    const state = await q
      .selectFrom('officeFlowStates')
      .select(['sequence', 'revision', 'state'])
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (state?.state !== 'active' || Number(state.revision) !== revision) {
      reason = 'inactive';
      return;
    }
    const sequence = Number(state.sequence);
    if (
      !Number.isSafeInteger(sequence) ||
      sequence <= 0 ||
      !(await activationCurrent(q, actor.id, {
        flowId,
        profileId,
        revision,
        sequence,
      }))
    )
      return;

    const scope = { ownerId: actor.id, flowId, revision };
    reason = staged ? 'stagedUnavailable' : 'unbound';
    const source = await readBinding(service, scope, staged);
    if (!source) return;
    reason = 'unavailable';
    const { entry, generation } = source;
    const { plan, definitionDigest, activationSequence } = entry;
    if (
      !matchesKnowledgeBinding(entry, scope) ||
      plan.profileId !== profileId ||
      activationSequence !== sequence ||
      definitionDigest !== knowledgeDefinitionDigest(saved.data)
    )
      return;
    reason = 'sourceUnavailable';
    return {
      actor,
      plan,
      authorityStamp: sha256(JSON.stringify([entry, generation])),
    };
  };

  const access = officeKnowledgeAccess(service, resolve, reader);
  if (staged) {
    const result = await access.checkBinding();
    return result.status === 'blocked'
      ? blocked(
          'reason' in result && result.reason === 'legacyProfileScope'
            ? result.reason
            : reason,
        )
      : result;
  }
  if (input.knowledgeVersion !== undefined && input.index !== undefined) {
    const result = await access.citation(input.knowledgeVersion, input.index);
    return result.status === 'ready'
      ? {
          ...result,
          view: 'source',
          version: input.knowledgeVersion,
          index: input.index,
        }
      : result.status === 'conflict'
        ? result
        : blocked(reason);
  }
  const result = await access.search(true);
  return result.status === 'ready'
    ? { ...result, view: 'index' }
    : result.status === 'conflict'
      ? result
      : blocked(
          'reason' in result && result.reason === 'legacyProfileScope'
            ? result.reason
            : reason,
        );
}
