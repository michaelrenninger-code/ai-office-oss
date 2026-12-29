import type { QueryAdapter } from '@nocobase/db';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { resolveIdentity } from './office-beleg-adapter.js';
import type { Effect, EvidenceSource, Scope } from './office-beleg-target.js';
import type { CasePause } from './office-fall-review.js';
import { ledgerHead } from './office-editor-store.js';
import { activationCurrent } from './office-modul-activation.js';
import { jsonValue } from './values.js';

const permission = {
  draft: 'Entwurf',
  field: 'Tabelle ändern',
  file: 'Datei ablegen',
  label: 'Mailtext',
  note: 'Tabelle ändern',
  reservation: 'Aufgabe',
  task: 'Aufgabe',
};
const effect = z.object({
  operation: z.enum(Object.keys(permission) as (keyof typeof permission)[]),
  tenantId: z.string(),
  userId: z.string(),
  profileId: z.string(),
  relationshipId: z.string(),
  sourceVersion: z.string(),
  ruleVersion: z.string(),
  targetId: z.string(),
  businessId: z.string(),
  revision: z.number(),
});
const review = z.object({
  id: z.uuid(),
  revision: z.number().int().positive(),
  confirmedBy: z.string(),
  receipts: z.array(z.string()),
  proposal: z.object({
    expiresAt: z.number(),
    start: z.object({
      flowId: z.uuid(),
      profileId: z.string(),
      actorId: z.string(),
      tenantId: z.string(),
      revision: z.number().int().positive(),
      sequence: z.number().int().positive(),
      cursor: z.unknown().optional(),
    }),
    schedule: z.unknown().optional(),
    effects: z.array(effect).min(1),
  }),
});
type Review = z.infer<typeof review>;
const effectKey = (
  e: Pick<Effect, 'operation' | 'targetId' | 'businessId' | 'revision'>,
) => JSON.stringify([e.operation, e.targetId, e.businessId, e.revision]);

function belongs(row: Review, scope: Scope, stream: unknown) {
  const { start, effects, schedule } = row.proposal;
  return (
    stream ===
      createHash('sha256')
        .update(
          JSON.stringify(['review', scope.tenantId, scope.userId, row.id]),
        )
        .digest('hex') &&
    row.confirmedBy === scope.userId &&
    start.actorId === scope.userId &&
    start.tenantId === scope.tenantId &&
    start.profileId === scope.profileId &&
    !start.cursor &&
    !schedule &&
    effects.every(
      (e) =>
        e.userId === scope.userId &&
        e.tenantId === scope.tenantId &&
        e.profileId === scope.profileId &&
        e.relationshipId === scope.relationshipId,
    )
  );
}

// Recover existing editor reviews from their durable confirmation. This is a
// read only projection. Execution still goes through transactReviewed.
export async function recoverCaseReviews(
  q: QueryAdapter,
  scope: Scope,
  source: EvidenceSource,
  sourceVersion: string,
  actions: Set<string>,
  available: Effect[],
  pauses: CasePause[] = [],
) {
  // A read-only source with no actions or services exposes no execution history.
  if (!source.actions.length && !source.services.length) return undefined;
  const candidates = await q
    .selectFrom('officeEditorLedger')
    .select(['stream', 'entry'])
    .where('kind', 'in', ['confirmed', 'completed'])
    .orderBy('createdAt', 'desc')
    .orderBy('stream', 'asc')
    .execute();
  // Ownership of a stored review can outlast the assignment it was based on.
  const now = Date.now();
  const assignment = resolveIdentity(
    source.relation,
    now,
    source.relations,
    true,
  );
  const assigned =
    assignment?.relationshipId === scope.relationshipId &&
    assignment.companyId === source.relation.companyId &&
    assignment.contactId === source.relation.contactId;
  const permittedEffects = new Set(available.map(effectKey));
  const recovered = [];
  const seen = new Set<string>();
  const completedFlows = new Set<string>();
  for (const candidate of candidates) {
    const candidateReview = review.safeParse(jsonValue(candidate.entry));
    if (
      !candidateReview.success ||
      typeof candidate.stream !== 'string' ||
      seen.has(candidate.stream) ||
      !belongs(candidateReview.data, scope, candidate.stream)
    )
      continue;
    seen.add(candidate.stream);
    const head = await ledgerHead(q, candidate.stream);
    if (!head || (head.kind !== 'confirmed' && head.kind !== 'completed'))
      continue;
    const parsed = review.safeParse(head.entry);
    if (
      !parsed.success ||
      !belongs(parsed.data, scope, candidate.stream) ||
      parsed.data.revision !== head.revision
    )
      continue;
    const { id, revision, receipts, proposal } = parsed.data;
    const { start, effects, expiresAt } = proposal;
    const completed = head.kind === 'completed';
    const permitted =
      assigned &&
      actions.has('Freigeben') &&
      effects.every(
        ({ operation }) =>
          actions.has(permission[operation]) &&
          source.services.includes(operation) &&
          source.actions.includes(operation),
      );
    if (completed) {
      if (!permitted || completedFlows.has(start.flowId)) continue;
      completedFlows.add(start.flowId);
    }
    const flow =
      completed || !permitted
        ? undefined
        : await q
            .selectFrom('officeFlowStates')
            .select(['state', 'revision', 'sequence'])
            .where('ownerId', '=', scope.userId)
            .where('flowId', '=', start.flowId)
            .orderBy('sequence', 'desc')
            .executeTakeFirst();
    const status = completed
      ? 'completed'
      : !permitted
        ? 'forbidden'
        : flow?.state !== 'active' ||
            Number(flow.revision) !== start.revision ||
            Number(flow.sequence) !== start.sequence
          ? 'versionChanged'
          : expiresAt <= now ||
              effects.some(
                (e) =>
                  e.sourceVersion !== sourceVersion ||
                  e.ruleVersion !== source.ruleVersion ||
                  !permittedEffects.has(effectKey(e)),
              ) ||
              !(await activationCurrent(q, scope.userId, start))
            ? 'blocked'
            : 'confirmed';
    recovered.push({
      id,
      revision,
      status,
      flowId: start.flowId,
      definitionRevision: start.revision,
      sequence: start.sequence,
      sourceVersions: [...new Set(effects.map((e) => e.sourceVersion))],
      ruleVersions: [...new Set(effects.map((e) => e.ruleVersion))],
      lastReceipt: receipts.at(-1),
    } as const);
  }
  return recovered.length || pauses.length
    ? {
        profileId: scope.profileId,
        relationshipId: scope.relationshipId,
        reviews: recovered,
        ...(pauses.length ? { pauses } : {}),
      }
    : undefined;
}
