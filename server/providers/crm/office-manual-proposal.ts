import {
  citationInstruction,
  citedProposal,
} from './office-proposal-citations.js';
import { scopedNativeEditorBinding } from './office-editor-provider-native.js';
import { reviewOfficeInstructions } from './office-instruction-review.js';
import { profileRules } from './office-profile-rules.js';
import { createHash } from 'node:crypto';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { DatabaseManager } from '@nocobase/db';
import { wrapLanguageModel } from 'ai';
import { z } from 'zod';
import { serviceRevoked } from '../crm-agents/model-services.js';
import {
  manualTextDestination,
  officeModelPolicy,
  officeModelPolicyId,
} from '../crm-agents/office-model-policy.js';
import { assistantSwitchedOn } from './agents.js';
import type { Actor } from './authorization.js';
import {
  OfficeCostError,
  readOfficeCost,
  previewOfficeCost,
  reconcileOfficeCost,
  type OfficeCostIdentity,
} from './office-cost-reservation.js';
import {
  manualReceipt,
  manualRequest,
  officeManualContext,
} from './office-manual-context.js';
import { jsonValue } from './values.js';
import {
  modelAuthorizationId,
  officeModelTurn,
  fitsModelInput,
  officeModelAuthorization,
} from './office-model-turn.js';
import {
  proposalKnowledgeAccess,
  proposalKnowledgePreview,
  type ProposalKnowledgeServices,
} from './office-manual-proposal-knowledge.js';
import { agentFormulaInputs } from './office-formula-agent.js';
import { CrmError } from './schema.js';

export const manualProposalRequest = z.strictObject({
  action: z.literal('propose'),
  request: manualRequest,
  runId: manualReceipt.shape.runId,
  expectedRevision: manualReceipt.shape.revision,
  includeKnowledge: z.literal(true).optional(),
  revalidateKnowledgeReview: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

type SessionActor = () => Promise<Actor | null | undefined>;
const blocked = { status: 'blocked' } as const;

async function modelRevision(
  db: DatabaseManager,
  identity: OfficeCostIdentity,
  includeKnowledge = false,
) {
  const rows = await db
    .query()
    .selectFrom('crmSettings')
    .select(['id', 'value', 'updatedAt'])
    .where('id', 'in', [
      modelAuthorizationId(identity),
      officeModelPolicyId('editor'),
    ])
    .orderBy('id')
    .execute();
  const grant = officeModelAuthorization.safeParse(
    jsonValue(rows.find((r) => r.id === modelAuthorizationId(identity))?.value),
  );
  const policy = jsonValue(
    rows.find((r) => r.id === officeModelPolicyId('editor'))?.value,
  );
  const binding = grant.success
    ? await scopedNativeEditorBinding(
        db.query(),
        identity.personId,
        identity.profileId,
        grant.data.price.modelId,
        'Vertrieb',
        includeKnowledge ? ['Dokumente'] : [],
      )
    : undefined;
  const stamp = createHash('sha256')
    .update(JSON.stringify(binding ? [rows, binding] : rows))
    .digest('hex');
  const destination =
    grant.success && binding !== undefined
      ? manualTextDestination(policy, grant.data.price.modelId)
      : undefined;
  const documentsAllowed =
    !includeKnowledge ||
    (destination &&
      officeModelPolicy
        .safeParse(policy)
        .data?.grants.some(
          (g) =>
            g.key === grant.data?.price.modelId &&
            g.provider === destination.provider &&
            g.region === destination.region &&
            g.contexts.includes('manual') &&
            ['crm', 'text', 'document'].every((type) =>
              g.dataTypes.includes(type),
            ),
        ));
  return {
    stamp,
    grant: binding === undefined ? undefined : grant.data,
    destination: documentsAllowed ? destination : undefined,
  };
}

// The caller must resolve the same authenticated human session anew on each
// check. It must not synthesize an actor from a user ID, a run token or a key.
async function prepare(
  db: DatabaseManager,
  resolveActor: SessionActor,
  input: unknown,
  signal: AbortSignal,
  receiptOnly = false,
  knowledgeServices?: ProposalKnowledgeServices,
) {
  const {
    request,
    runId,
    expectedRevision,
    includeKnowledge,
    revalidateKnowledgeReview,
  } = manualProposalRequest.parse(input);
  if (revalidateKnowledgeReview && !includeKnowledge) return;
  const inAssistant = request.startView === 16;
  let personId: string | undefined;
  const check = async () => {
    if (signal.aborted) return;
    try {
      if (inAssistant && !(await assistantSwitchedOn({ database: db }))) return;
      const actor = await resolveActor();
      if (!actor || (personId !== undefined && personId !== actor.id)) return;
      const result = await officeManualContext(
        db,
        actor,
        { action: 'check', request, expectedRevision },
        'proposal',
      );
      if (
        !('live' in result) ||
        !result.proposal ||
        result.receipt.runId !== runId
      )
        return;

      personId = result.live.personId;
      return {
        live: result.live,
        proposal: result.proposal,
        receipt: result.receipt,
      };
    } catch (error) {
      if (error instanceof CrmError && [401, 403, 409].includes(error.status))
        return;
      throw error;
    }
  };

  const initial = await check();
  if (!initial || signal.aborted) return;
  const { live, proposal, receipt } = initial;
  const identity: OfficeCostIdentity = Object.freeze({
    personId: live.personId,
    mandateId: live.mandateId,
    profileId: live.profileId,
    runId: receipt.runId,
    // A resumed manual run keeps its original paid turn and replay receipt.
    operationId: receipt.runId,
  });
  const {
    stamp: settings,
    grant,
    destination,
  } = await modelRevision(db, identity, includeKnowledge);
  // Local profile rules stay in the review. Knowledge has a separate,
  // explicitly selected and approved evidence channel.
  const requiresReview =
    !receiptOnly &&
    request.context.entity === 'companies' &&
    request.selection.mode === 'marked' &&
    request.selection.ids.length === 1 &&
    request.selection.ids[0] === request.context.id;
  const inspect = (expectedStamp?: string) =>
    reviewOfficeInstructions(
      db,
      async () => {
        if (signal.aborted) return;
        const actor = await resolveActor();
        return actor?.id === personId ? actor : undefined;
      },
      { request, runId, expectedRevision, expectedStamp },
    );
  const review = requiresReview ? await inspect() : undefined;
  if (review?.status === 'blocked' || signal.aborted) return;
  let knowledge: ReturnType<typeof proposalKnowledgeAccess> | undefined;
  let knowledgePreview: z.infer<typeof proposalKnowledgePreview> | undefined;
  if (includeKnowledge && !receiptOnly) {
    if (
      !requiresReview ||
      request.startView !== 9 ||
      !companyPreviewRequest(request, initial) ||
      knowledgeServices?.service.database !== db
    )
      return;
    knowledge = proposalKnowledgeAccess(
      knowledgeServices,
      {
        ownerId: identity.personId,
        profileId: identity.profileId,
        mandateId: identity.mandateId,
        companyId: live.context.id,
        flowId: live.flowId,
        revision: live.revision,
        sequence: live.sequence,
      },
      resolveActor,
    );
    const index = await knowledge.search();
    if (index.status !== 'ready') return;
    const source = await knowledge.context(index.version);
    if (source.status !== 'ready') return;
    knowledgePreview = proposalKnowledgePreview.parse({
      version: source.version,
      subject: {
        companyId: live.context.id,
        profileId: live.profileId,
        flowId: live.flowId,
        revision: live.revision,
        sequence: live.sequence,
      },
      evidence: source.evidence,
    });
  }
  const modelInstruction = knowledgePreview
    ? proposal.instruction +
      '\n' +
      citationInstruction(knowledgePreview.version)
    : proposal.instruction;
  if (modelInstruction.length > 8000) return;
  const knowledgeCurrent = async () =>
    !knowledgePreview ||
    (await knowledge?.resume(knowledgePreview.version))?.status === 'ready';
  const reviewId = createHash('sha256')
    .update(
      JSON.stringify([
        receipt,
        proposal.revision,
        settings,
        review?.stamp,
        ...(knowledgePreview
          ? [knowledgePreview.version, modelInstruction]
          : []),
      ]),
    )
    .digest('hex');
  return {
    review,
    knowledge,
    knowledgePreview,
    knowledgeCurrent,
    modelInstruction,
    revalidateKnowledgeReview,
    check: async () => {
      const current = await check();
      if (!current || signal.aborted) return;
      if (review && (await inspect(review.stamp)).status !== 'ready') return;
      if (knowledgePreview && !(await knowledgeCurrent())) return;
      return signal.aborted ? undefined : current;
    },
    input: JSON.stringify({
      request: request.payload,
      entity: live.entity,
      context: live.context.values,
      targets: live.targets.map((target) => target.values),
      ...(live.formulaInputs && { formulaInputs: live.formulaInputs }),
    }),
    identity,
    receipt,
    proposal,
    settings,
    reviewId,
    grant,
    destination,
    live,
    request,
  };
}

export const proposalPreview = z.strictObject({
  localReview: z
    .strictObject({
      status: z.literal('ready'),
      stamp: z.string().regex(/^[a-f0-9]{64}$/),
      companyId: z.uuid(),
      profileId: z.uuid(),
      flowId: z.uuid(),
      revision: z.number().int().positive(),
      sequence: z.number().int().nonnegative(),
      runId: manualReceipt.shape.runId,
      runRevision: manualReceipt.shape.revision,
      profileRevision: z.number().int().nonnegative(),
      instruction: z.string(),
      rules: profileRules,
    })
    .optional(),
  knowledge: proposalKnowledgePreview.optional(),
  formulaInputs: agentFormulaInputs.optional(),
  reviewId: z.string().regex(/^[a-f0-9]{64}$/),
  model: z.string(),
  provider: z.string(),
  region: z.string(),
  tariff: z.string(),
  ceiling: z.string(),
  instruction: z.string(),
  name: z.string(),
  city: z.string().nullable(),
});

export const reviewBlock = z.strictObject({
  reason: z.enum([
    'modelGrant',
    'destinationPolicy',
    'inputSize',
    'budgetCheck',
  ]),
});
export async function previewCompanyProposal(
  db: DatabaseManager,
  resolveActor: SessionActor,
  input: unknown,
  signal: AbortSignal,
  knowledgeServices?: ProposalKnowledgeServices,
) {
  const result = await reviewCompanyProposal(
    db,
    resolveActor,
    input,
    signal,
    knowledgeServices,
  );
  return result && 'reason' in result ? null : result;
}

function companyPreviewRequest(
  request: z.infer<typeof manualRequest>,
  {
    live,
    proposal,
  }: {
    live: { context: { id: string }; targets: readonly { id: string }[] };
    proposal: { companyEntry: boolean };
  },
) {
  return (
    request.context.entity === 'companies' &&
    ((request.startView === 16 && proposal.companyEntry) ||
      (request.startView === 9 && request.start === 'manual')) &&
    request.selection.mode === 'marked' &&
    live.targets.length === 1 &&
    live.targets[0].id === live.context.id &&
    request.fields.includes('name') &&
    request.fields.every((field) => ['name', 'city'].includes(field))
  );
}

// No SDK model invocation, billing hold or raw CRM object in this projection.
export async function reviewCompanyProposal(
  db: DatabaseManager,
  resolveActor: SessionActor,
  input: unknown,
  signal: AbortSignal,
  knowledgeServices?: ProposalKnowledgeServices,
) {
  const prepared = await prepare(
    db,
    resolveActor,
    input,
    signal,
    false,
    knowledgeServices,
  );
  if (!prepared) return null;
  const { grant, identity, reviewId, proposal, live, request, settings } =
    prepared;
  if (
    !companyPreviewRequest(request, { live, proposal }) ||
    (prepared.revalidateKnowledgeReview &&
      prepared.revalidateKnowledgeReview !== reviewId)
  )
    return null;
  const { name, city } = live.context.values;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    (city != null && typeof city !== 'string')
  )
    return null;
  // Never diagnose another user's setup or reveal any balances.
  const deny = async (reason: z.infer<typeof reviewBlock>['reason']) => {
    if (
      signal.aborted ||
      (await modelRevision(db, identity, !!prepared.knowledgePreview)).stamp !==
        settings ||
      !(await prepared.check()) ||
      signal.aborted
    )
      return null;
    return { reason };
  };
  if (
    !grant ||
    grant.personId !== identity.personId ||
    grant.profileId !== identity.profileId ||
    grant.mandateId !== identity.mandateId
  )
    return deny('modelGrant');
  if (!prepared.destination) return deny('destinationPolicy');
  if (
    !fitsModelInput(
      { input: prepared.input, instruction: prepared.modelInstruction },
      prepared.knowledgePreview?.evidence ?? [],
      grant.maximum.input,
    )
  )
    return deny('inputSize');
  // A read of the same approved review can use its existing cost receipt.
  // This must never authorize a new reservation or model invocation.
  const prior = prepared.revalidateKnowledgeReview
    ? await readOfficeCost(db, identity)
    : undefined;
  if (prior && prior.priceVersion !== grant.price.version) return null;
  const ceiling =
    prior?.maximum ??
    (await previewOfficeCost(db, {
      ...identity,
      price: grant.price,
      limits: grant.limits,
      maximum: { ...grant.maximum, tools: 0, retries: 0 },
    }));
  if (ceiling === null) return deny('budgetCheck');
  if (
    (await modelRevision(db, identity, !!prepared.knowledgePreview)).stamp !==
      settings ||
    !(await prepared.check()) ||
    signal.aborted
  )
    return null;
  return proposalPreview.parse({
    localReview: prepared.review,
    knowledge: prepared.knowledgePreview,
    formulaInputs: live.formulaInputs,
    reviewId,
    ...prepared.destination,
    model: grant.price.modelId,
    tariff: grant.price.version,
    ceiling: String(ceiling),
    instruction: proposal.instruction,
    name,
    city: city ?? null,
  });
}

export const manualCharge = z.strictObject({
  status: z.enum(['settled', 'pending', 'reserved']),
  maximum: z.string().regex(/^\d+$/),
  charged: z.string().regex(/^\d+$/).nullable(),
  priceVersion: z.string(),
});

// Read the original operation only. A missing receipt is not evidence that
// the provider was never contacted, so it must never trigger a resubmission.
export async function readManualCharge(
  db: DatabaseManager,
  resolveActor: SessionActor,
  input: unknown,
  signal: AbortSignal,
) {
  const current = await prepare(db, resolveActor, input, signal, true);
  if (!current) return null;
  const receipt = await readOfficeCost(db, current.identity);
  if (!receipt || signal.aborted) return null;
  const last = await current.check();
  if (!last || last.receipt.stamp !== current.receipt.stamp || signal.aborted)
    return null;
  const { status, maximum, charged, priceVersion } = receipt;
  return manualCharge.parse({ status, maximum, charged, priceVersion });
}

export async function officeManualProposal(
  db: DatabaseManager,
  agents: Agents,
  resolveActor: SessionActor,
  input: unknown,
  signal: AbortSignal,
  reviewId?: string,
  knowledgeServices?: ProposalKnowledgeServices,
) {
  const prepared = await prepare(
    db,
    resolveActor,
    input,
    signal,
    false,
    knowledgeServices,
  );
  if (
    !prepared ||
    prepared.revalidateKnowledgeReview ||
    ((reviewId !== undefined ||
      prepared.knowledgePreview ||
      prepared.live.formulaInputs) &&
      prepared.reviewId !== reviewId) ||
    (prepared.knowledgePreview && !prepared.destination)
  )
    return blocked;
  const {
    check,
    identity,
    receipt,
    proposal,
    settings,
    knowledge,
    knowledgePreview,
    knowledgeCurrent,
  } = prepared;
  const scope = Object.freeze({
    identity,
    revision: JSON.stringify([receipt, proposal.revision, settings]),
    instruction: prepared.modelInstruction,
    input: prepared.input,
    ...(knowledgePreview ? { knowledgeVersion: knowledgePreview.version } : {}),
  });
  const authorize = async () => {
    if (signal.aborted) return;
    const currentSettings = await modelRevision(
      db,
      identity,
      !!knowledgePreview,
    );
    const current = await check();
    if (
      currentSettings.grant &&
      currentSettings.stamp === settings &&
      current?.receipt.stamp === receipt.stamp &&
      current.receipt.revision === receipt.revision &&
      current.proposal.revision === proposal.revision &&
      !signal.aborted
    )
      return scope;
  };

  // The model turn validates policy/pricing and does the accounting. Also
  // fence the SDK adapter itself, after its asynchronous prompt preparation.
  const gateway = agents.models.gateway;
  let dispatchDenied = false;
  let modelService: string | undefined;
  const guarded: Agents = {
    ...agents,
    models: {
      ...agents.models,
      gateway: {
        ...gateway,
        async catalog(...args) {
          const catalog = await gateway.catalog(...args);
          return {
            ...catalog,
            services: catalog.services.filter(
              (service) => !serviceRevoked(agents, service.name),
            ),
          };
        },
        async languageModel(ref, options) {
          if (
            !(await authorize()) ||
            serviceRevoked(agents, ref.modelService)
          ) {
            dispatchDenied = true;
            throw new CrmError('forbidden', 403);
          }
          const model = await gateway
            .languageModel(ref, options)
            .catch(() => undefined);
          if (!model || typeof model === 'string') {
            dispatchDenied = true;
            throw new CrmError('forbidden', 403);
          }
          modelService = ref.modelService;
          return wrapLanguageModel({
            model,
            middleware: {
              wrapGenerate: async ({ doGenerate, params }) => {
                if (
                  !(await authorize()) ||
                  (knowledgePreview && !(await knowledgeCurrent())) ||
                  serviceRevoked(agents, ref.modelService) ||
                  params.abortSignal?.aborted
                ) {
                  dispatchDenied = true;
                  throw new CrmError('forbidden', 403);
                }
                return doGenerate();
              },
            },
          });
        },
      },
    },
  };
  let result;
  try {
    result = await officeModelTurn(db, guarded, authorize, signal, knowledge);
  } catch (error) {
    if (
      dispatchDenied ||
      (error instanceof OfficeCostError &&
        ['conflict', 'limit'].includes(error.code))
    )
      return blocked;
    throw error;
  }
  if (dispatchDenied && result.status === 'pending') {
    // The local adapter guard stopped this attempt before provider I/O.
    await reconcileOfficeCost(db, identity, {
      status: 'settled',
      attempts: [],
    });
  }
  if (knowledgePreview && result.status === 'ready') {
    const text = citedProposal(result.text, knowledgePreview);
    if (!text) return blocked;
    result = { ...result, text };
  }
  const current = await authorize();
  return current &&
    !dispatchDenied &&
    (!knowledgePreview || (await knowledgeCurrent())) &&
    !(modelService && serviceRevoked(agents, modelService)) &&
    !signal.aborted
    ? result
    : blocked;
}
