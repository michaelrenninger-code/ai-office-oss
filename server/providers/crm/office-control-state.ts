import { isDeepStrictEqual } from 'node:util';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { officeTables } from './office-audit.js';
import { auditFlowBindings } from './office-audit-rules.js';
import { auditorReport } from './office-auditor-contract.js';
import { prepareOfficeAuditor } from './office-auditor-proof.js';
import { auditDependencies } from './office-dependency-catalog.js';
import { agentSteps, editorRevision } from './office-editor-check.js';
import { flowDefinition, type saveFlow } from './office-flows.js';
import { profilePermits } from './office-grants.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { activationCurrent } from './office-modul-activation.js';
import { readProfile } from './office-profile.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const revisionState = z.strictObject({
  revision: z.number().int().positive(),
  launch: z.enum(['inactive', 'active', 'blocked']),
  limitations: z.array(
    z.enum([
      'profileAccess',
      'sourceAccess',
      'agentBinding',
      'knowledgeAccess',
      'confirmation',
    ]),
  ),
  sources: auditorReport.shape.references.unwrap(),
  modelBinding: auditorReport.shape.coverage.shape.modelBinding,
  agents: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      sources: z.array(z.string()),
      tools: z.array(z.enum(['Postfach', 'PDF'])),
      access: z.enum(['allowed', 'unverified']),
    }),
  ),
  review: z
    .strictObject({
      passed: z.boolean(),
      current: z.boolean(),
      cases: auditorReport.shape.cases,
      liveModel: auditorReport.shape.coverage.shape.liveModel,
    })
    .optional(),
});

// Only bounded labels, statuses and case outcomes leave this read. Provider
// settings, agent instructions, proof tokens and source values stay server-side.
export const officeControlState = z.strictObject({
  profileRevision: z.number().int().positive(),
  saved: revisionState,
  active: revisionState.optional(),
});
export type OfficeControlState = z.infer<typeof officeControlState>;

export async function readOfficeControlState(
  db: DatabaseManager,
  actor: Actor,
  base: z.infer<typeof saveFlow>,
  profileRevision: number,
) {
  const { flowId, expectedRevision, definition } = base;
  const { profileId } = definition;
  const check = await bindGrants(db.query(), actor.id);
  const auditor = await prepareOfficeAuditor(actor, check);
  const nativeTables = await officeTables(actor);
  const result = await db.transaction(async ({ query }) => {
    await check(query);
    const reader = { query: () => query };
    const profile = await readProfile(reader, actor, profileId);
    if (profile.revision !== profileRevision)
      throw new CrmError('conflict', 409);
    const stateQuery = query
      .selectFrom('officeFlowStates')
      .select(['revision', 'state', 'sequence'])
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .orderBy('sequence', 'desc');
    const versions = query
      .selectFrom('officeFlowVersions')
      .select(['revision', 'definition', 'id'])
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId);
    const latestQuery = versions.orderBy('revision', 'desc');
    const latest = await latestQuery.executeTakeFirst();
    const state = await stateQuery.executeTakeFirst();
    if (
      Number(latest?.revision) !== expectedRevision ||
      !isDeepStrictEqual(jsonValue(latest?.definition), definition)
    )
      throw new CrmError('conflict', 409);

    const sequence = Number(state?.sequence ?? 0);
    const activeRevision =
      state?.state === 'active' ? Number(state.revision) : 0;
    async function project(
      d: z.infer<typeof flowDefinition>,
      revision: number,
    ): Promise<z.infer<typeof revisionState>> {
      const active = revision === activeRevision;
      const profileAccess = await profilePermits(
        reader,
        actor,
        d,
        profile.model.sample,
      );
      const dependencies = await auditDependencies(
        query,
        actor,
        flowId,
        d,
        nativeTables,
      );
      const bindings = await auditFlowBindings(query, actor, d, nativeTables);
      const specialist =
        bindings.snapshot.editor ??
        (await editorRevision(reader, actor, d, true));
      const knowledgeAccess =
        !usesKnowledge(d) || !!(await sheet(reader, actor, d));
      const confirmed =
        active &&
        (await activationCurrent(query, actor.id, {
          flowId,
          profileId,
          revision,
          sequence,
        }));
      const limitations: z.infer<typeof revisionState>['limitations'] = [];
      if (!profileAccess) limitations.push('profileAccess');
      if (!dependencies.current) limitations.push('sourceAccess');
      if (specialist.issue) limitations.push('agentBinding');
      if (!knowledgeAccess) limitations.push('knowledgeAccess');
      if (!confirmed) limitations.push('confirmation');
      const agentAccess =
        profileAccess &&
        dependencies.current &&
        !specialist.issue &&
        knowledgeAccess;
      const review = profileAccess
        ? await auditor.readLatest(query, {
            flowId,
            profileId,
            revision,
            sequence,
          })
        : undefined;
      return {
        revision,
        launch: active
          ? limitations.length
            ? 'blocked'
            : 'active'
          : 'inactive',
        limitations,
        sources: dependencies.references.filter(
          (reference) => reference.flowId === flowId,
        ),
        modelBinding: bindings.model,
        agents: agentSteps(d).map((step) => ({
          id:
            'id' in step && typeof step.id === 'string'
              ? step.id
              : 'flow-agent',
          name: step.agent,
          sources: step.scope,
          tools: [
            ...(step.scope.some(
              (entry) => entry === 'Mailtext' || entry === 'Anhang',
            )
              ? ['Postfach' as const]
              : []),
            ...(step.pdf ? ['PDF' as const] : []),
          ],
          access: agentAccess ? 'allowed' : 'unverified',
        })),
        ...(review && { review }),
      };
    }
    const saved = await project(definition, expectedRevision);
    let active;
    if (activeRevision && activeRevision !== expectedRevision) {
      const row = await versions
        .where('revision', '=', activeRevision)
        .executeTakeFirst();
      const parsed = flowDefinition.safeParse(jsonValue(row?.definition));
      if (!parsed.success || parsed.data.profileId !== profileId)
        throw new CrmError('conflict', 409);
      active = await project(parsed.data, activeRevision);
    }
    if (
      !isDeepStrictEqual(latest, await latestQuery.executeTakeFirst()) ||
      !isDeepStrictEqual(state, await stateQuery.executeTakeFirst()) ||
      profileRevision !== (await readProfile(reader, actor, profileId)).revision
    )
      throw new CrmError('conflict', 409);
    return officeControlState.parse({ profileRevision, saved, active });
  });
  await check(db.query());
  return result;
}
