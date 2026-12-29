import { z } from 'zod';
import type { Actor } from './authorization.js';
import { flowDefinition } from './office-flows.js';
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
import { activationCurrent } from './office-modul-activation.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

export type ProposalKnowledgeServices = {
  service: CrmService;
  reader?: KnowledgeReader;
};
type ProposalScope = {
  ownerId: string;
  profileId: string;
  companyId: string;
  mandateId: string;
  flowId: string;
  revision: number;
  sequence: number;
};

// An operator provisioned link between the direct text proposal and a
// separate activated knowledge version. The browser only requests inclusion.
const proposalLink = z.strictObject({
  version: z.literal(1),
  profileId: z.uuid(),
  mandateId: digest,
  proposalSequence: z.number().int().positive(),
  sourceFlowId: z.uuid(),
  sourceRevision: z.number().int().positive(),
});

export function proposalKnowledgeLinkId({
  ownerId,
  companyId,
  flowId,
  revision,
}: Pick<ProposalScope, 'ownerId' | 'companyId' | 'flowId' | 'revision'>) {
  return sha256(
    JSON.stringify([
      'office-proposal-knowledge',
      ownerId,
      companyId,
      flowId,
      revision,
    ]),
  );
}

const assertion = {
  at: z.iso.datetime(),
  value: z.union([
    z.string().regex(/^[A-Z0-9-]{1,36}$/u),
    z.number().int().positive(),
  ]),
};
export const proposalKnowledgePreview = z.strictObject({
  version: digest,
  subject: z.strictObject({
    companyId: z.uuid(),
    profileId: z.uuid(),
    flowId: z.uuid(),
    revision: z.number().int().positive(),
    sequence: z.number().int().positive(),
  }),
  evidence: z
    .array(
      z.discriminatedUnion('kind', [
        archiveRequirement.extend({
          kind: z.literal('document'),
          ...assertion,
        }),
        knowledgeRequirement.extend({
          kind: z.literal('knowledge'),
          ...assertion,
        }),
      ]),
    )
    .min(1)
    .max(100),
});

export function proposalKnowledgeAccess(
  { service, reader }: ProposalKnowledgeServices,
  scope: ProposalScope,
  freshActor: () => Promise<Actor | null | undefined>,
) {
  const linkId = proposalKnowledgeLinkId(scope);
  return officeKnowledgeAccess(
    service,
    async () => {
      const actor = await freshActor();
      if (actor?.id !== scope.ownerId || actor.origin || actor.via) return;
      const q = service.database.query();
      const settings = (id: string) =>
        q
          .selectFrom('crmSettings')
          .select(['value', 'updatedAt'])
          .where('id', '=', id)
          .executeTakeFirst();
      const linkRow = await settings(linkId);
      const link = proposalLink.safeParse(jsonValue(linkRow?.value)).data;
      if (
        !link ||
        link.profileId !== scope.profileId ||
        link.mandateId !== scope.mandateId ||
        link.proposalSequence !== scope.sequence
      )
        return;

      const source = {
        ownerId: scope.ownerId,
        flowId: link.sourceFlowId,
        revision: link.sourceRevision,
      };
      async function storedSource() {
        const row = await settings(
          knowledgeBindingId(source.ownerId, source.flowId, source.revision),
        );
        const entry = storedKnowledgeBinding.safeParse(
          jsonValue(row?.value),
        ).data;
        return entry ? { entry, generation: row?.updatedAt } : undefined;
      }
      const path = process.env.OFFICE_KNOWLEDGE_BINDINGS_FILE;
      const binding =
        path === undefined
          ? await storedSource()
          : await provisionedKnowledgeBinding(path, source);
      if (!binding || !matchesKnowledgeBinding(binding.entry, source)) return;
      const { plan, activationSequence, definitionDigest } = binding.entry;
      if (
        plan.profileId !== scope.profileId ||
        plan.mandateId !== scope.mandateId ||
        plan.companyId !== scope.companyId
      )
        return;
      const active = await q
        .selectFrom('officeFlowStates')
        .select(['state', 'revision', 'sequence'])
        .where('ownerId', '=', source.ownerId)
        .where('flowId', '=', source.flowId)
        .orderBy('sequence', 'desc')
        .executeTakeFirst();
      if (
        active?.state !== 'active' ||
        Number(active.revision) !== source.revision ||
        Number(active.sequence) !== activationSequence
      )
        return;
      const row = await q
        .selectFrom('officeFlowVersions')
        .select('definition')
        .where('ownerId', '=', source.ownerId)
        .where('flowId', '=', source.flowId)
        .where('revision', '=', source.revision)
        .executeTakeFirst();
      const definition = flowDefinition.safeParse(
        jsonValue(row?.definition),
      ).data;
      if (
        !definition ||
        knowledgeDefinitionDigest(definition) !== definitionDigest ||
        !(await activationCurrent(q, source.ownerId, {
          flowId: source.flowId,
          revision: source.revision,
          profileId: scope.profileId,
          sequence: activationSequence,
        }))
      )
        return;

      return {
        actor,
        plan,
        authorityStamp: sha256(JSON.stringify([linkRow, binding])),
      };
    },
    reader,
  );
}
