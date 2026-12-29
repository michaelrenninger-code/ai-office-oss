import { z } from 'zod';
import { mandateAccess } from './acquisition-access.js';
import type { Actor } from './authorization.js';
import { authorizeArchive } from './office-documents.js';
import { flowDefinition } from './office-flows.js';
import { grantSnapshot } from './grant-snapshot.js';
import { profilePermits, readDocumentGrant } from './office-grants.js';
import { sheet } from './office-knowledge.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

import {
  archiveRequirement,
  archiveSnapshot,
  articleSnapshot,
  digest,
  knowledgeRequirement,
  nativeAuthorityStamp,
  sha256,
  type KnowledgeReader,
} from './office-knowledge-sources.js';

export const officeKnowledgePlan = z
  .strictObject({
    ownerId: z.string().min(1),
    mandateId: digest,
    profileId: z.uuid(),
    companyId: z.uuid(),
    flowId: z.uuid(),
    revision: z.number().int().positive(),
    stepId: z.uuid(),
    required: z.array(archiveRequirement).max(100),
    sources: z.array(knowledgeRequirement).max(100).optional(),
  })
  .refine(({ required, sources }) => {
    const count = required.length + (sources?.length ?? 0);
    const archives = new Set(
      required.map(({ category, number }) =>
        JSON.stringify([category, number]),
      ),
    );
    const articles = new Set(sources?.map(({ documentId }) => documentId));
    return count > 0 && count <= 100 && archives.size + articles.size <= 20;
  });
export type OfficeKnowledgePlan = z.infer<typeof officeKnowledgePlan>;
const blocked = { status: 'blocked' } as const;
const hash = (value: unknown) => sha256(JSON.stringify(value));

// Construct per authorized run. Resolve from a fresh authenticated context and
// server-owned plan on EVERY call. Never deserialize this binding from a request.
// Persist only the version, never hits, evidence or a previous permission result.
export function officeKnowledgeAccess(
  service: CrmService,
  resolve: () => Promise<
    | { actor: Actor; plan: OfficeKnowledgePlan; authorityStamp?: string }
    | undefined
  >,
  // Optional native Knowledge reader bound to the same database as the CRM.
  knowledgeReader?: KnowledgeReader,
) {
  async function authorize() {
    const current = await resolve();
    if (!current) return blocked;
    const plan = officeKnowledgePlan.parse(current.plan);
    const {
      ownerId,
      mandateId,
      profileId,
      companyId,
      flowId,
      revision,
      stepId,
    } = plan;
    const actor = {
      ...current.actor,
      decisions: undefined,
      capabilities: undefined,
      transaction: undefined,
    };
    if (actor.id !== ownerId || actor.origin || actor.via) return blocked;
    const db = service.database;
    const q = db.query();
    const user = await q
      .selectFrom('user')
      .select(['id', 'updatedAt'])
      .where('id', '=', ownerId)
      .where('disabledAt', 'is', null)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
    if (!user) return blocked;
    const access = await mandateAccess(q, actor);
    if (!access.read.some((m) => m.id === mandateId)) return blocked;
    // officeDocuments has no mandate column. Even a second membership the
    // reader cannot see makes the document's mandate ambiguous.
    const members = await q
      .selectFrom('officeAcqMembers')
      .select(['id', 'mandateId'])
      .where('companyId', '=', companyId)
      .limit(2)
      .execute();
    if (members.length !== 1 || members[0].mandateId !== mandateId)
      return blocked;
    const state = await q
      .selectFrom('officeFlowStates')
      .select(['revision', 'state', 'sequence'])
      .where('ownerId', '=', ownerId)
      .where('flowId', '=', flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (state?.state !== 'active' || Number(state.revision) !== revision)
      return blocked;
    const row = await q
      .selectFrom('officeFlowVersions')
      .select('definition')
      .where('ownerId', '=', ownerId)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision)
      .executeTakeFirst();
    if (!row) return blocked;
    const draft = flowDefinition.parse(jsonValue(row.definition));
    const steps = draft.steps?.filter((s) => s.id === stepId);
    const step = steps?.length === 1 ? steps[0] : undefined;
    if (
      draft.profileId !== profileId ||
      step?.type !== 'Agent' ||
      !step.pdf ||
      (plan.required.length > 0 && !step.scope.includes('Anhang')) ||
      !(await profilePermits(db, actor, draft))
    )
      return blocked;
    const knowledge = await sheet(db, actor, draft);
    if (!knowledge) return blocked;
    const grants = await grantSnapshot(q, ownerId);
    const nativeAuthority = plan.sources?.length
      ? await nativeAuthorityStamp(q)
      : null;
    if (plan.sources?.length && !nativeAuthority) return blocked;
    const binding = [
      plan,
      user.updatedAt,
      grants,
      members[0].id,
      state.sequence,
      draft,
      knowledge,
      nativeAuthority,
    ];
    if (current.authorityStamp !== undefined)
      binding.push(current.authorityStamp);
    const stamp = hash(binding);
    return { status: 'authorized', actor, plan, stamp, binding } as const;
  }
  async function sourceAccess(actor: Actor, plan: OfficeKnowledgePlan) {
    const { companyId, profileId, required, sources } = plan;
    const archive = required.length
      ? await authorizeArchive(service, actor, { companyId, profileId })
      : undefined;
    const company = await service.get(actor, 'companies', companyId);
    if (typeof company.name !== 'string' || !company.name) return;
    const needsPrices = [...required, ...(sources ?? [])].some(
      ({ field }) => field === 'cents',
    );
    const prices =
      archive?.prices ??
      (needsPrices &&
        !!(await readDocumentGrant(service.database, actor, profileId))?.access
          .prices);
    if (needsPrices && !prices) return;
    return {
      companyName: company.name,
      companyGeneration: company.updatedAt,
      prices,
    };
  }
  async function load(version?: string, diagnoseLegacy = false) {
    const before = await authorize();
    if (before.status !== 'authorized') return blocked;
    const { actor, plan } = before;
    const access = await sourceAccess(actor, plan);
    if (!access) return blocked;
    const archive = await archiveSnapshot(
      service,
      actor,
      plan,
      plan.required,
      access.prices,
    );
    const articles = await articleSnapshot(
      knowledgeReader,
      actor.id,
      plan,
      plan.sources ?? [],
      diagnoseLegacy,
    );
    const evidence = [
      ...(await archive.read(access.companyName)),
      ...articles.evidence,
    ];

    // Reload permissions and source identities after the extraction. Even a
    // valid stamp from a different session cannot substitute for these reads.
    const after = await authorize();
    if (after.status !== 'authorized' || after.stamp !== before.stamp)
      return blocked;
    const latestAccess = await sourceAccess(after.actor, after.plan);
    if (hash(latestAccess ?? null) !== hash(access)) return blocked;
    const latestArchive = await archiveSnapshot(
      service,
      after.actor,
      after.plan,
      plan.required,
      access.prices,
    );
    const latestArticles = await articleSnapshot(
      knowledgeReader,
      after.actor.id,
      after.plan,
      plan.sources ?? [],
      diagnoseLegacy,
    );
    const binding = [archive.binding, articles.binding];
    if (hash(binding) !== hash([latestArchive.binding, latestArticles.binding]))
      return blocked;

    // Check record access after both source reads. A company can leave the CRM
    // grant's row scope without a change to the user's assigned permissions.
    const finalAccess = await sourceAccess(after.actor, after.plan);
    if (hash(finalAccess ?? null) !== hash(access)) return blocked;

    // A grant, index or binding can change while these reads are in flight.
    const final = await authorize();
    if (final.status !== 'authorized' || final.stamp !== after.stamp)
      return blocked;

    if (articles.legacyProfileScope)
      return { status: 'blocked', reason: 'legacyProfileScope' } as const;

    const currentVersion = hash([...before.binding, access, binding, evidence]);
    if (version !== undefined && version !== currentVersion) return blocked;
    const facts = new Map<string, string>();
    for (const item of evidence) {
      const assertion = JSON.stringify([item.field, item.value]);
      if (facts.has(item.fact) && facts.get(item.fact) !== assertion)
        return { status: 'conflict' } as const;
      facts.set(item.fact, assertion);
    }
    return {
      status: 'ready',
      version: currentVersion,
      evidence,
      companyId: plan.companyId,
    } as const;
  }
  async function check(version?: string, diagnoseLegacy = false) {
    try {
      return await load(version, diagnoseLegacy);
    } catch {
      return blocked;
    }
  }
  async function revalidate(version: string) {
    return digest.safeParse(version).success ? check(version) : blocked;
  }
  return {
    async search(diagnoseLegacy = false) {
      const result = await check(undefined, diagnoseLegacy);
      if (result.status !== 'ready') return result;
      return {
        status: 'ready',
        version: result.version,
        hits: result.evidence.map(({ fact }, index) => ({ fact, index })),
      } as const;
    },
    async checkBinding() {
      const result = await check(undefined, true);
      return result.status === 'ready'
        ? ({ status: 'checked', companyId: result.companyId } as const)
        : result;
    },
    async resume(version: string) {
      const result = await revalidate(version);
      return result.status === 'ready'
        ? ({ status: 'ready', version } as const)
        : result;
    },
    async context(version: string) {
      const result = await revalidate(version);
      return result.status === 'ready'
        ? ({
            status: 'ready',
            version: result.version,
            evidence: result.evidence,
          } as const)
        : result;
    },
    async citation(version: string, index: number) {
      const result = await revalidate(version);
      if (result.status !== 'ready') return result;
      if (
        !Number.isSafeInteger(index) ||
        index < 0 ||
        index >= result.evidence.length
      )
        return blocked;
      return { status: 'ready', source: result.evidence[index] } as const;
    },
  };
}
