import { verifyNativeBindings } from './office-native-bindings.js';
import { trialRules } from './office-flow-rules.js';
import { referenceIndex } from './office-reference-index.js';
import { outputDefaults, sourceDefaults } from './office-flow-defaults.js';
import {
  checkSettings,
  editableCheckSettings,
} from './office-check-contract.js';
import { officeSettings, settingChange } from './office-b-settings.js';
import { isDeepStrictEqual } from 'node:util';
import { flowIdentity, checkFlowReferences } from './office-manual-flow.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mutationDigest } from '@nocobase/app-server/router';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { requireCapability, type Actor } from './authorization.js';
import { bindGrants, grantSnapshot } from './grant-snapshot.js';
import {
  auditMappingBindings,
  compatibleMapping,
  officeTables,
  type OfficeTable,
} from './office-audit.js';
import {
  agentInventory,
  matchesAgent,
  editorCheck,
  editorRevision,
  refreshAgentBindings,
  transferAgent,
  transferAgentField,
} from './office-editor-check.js';
import { permittedPreview, profileRightsKey } from './office-grants.js';
import { sheet } from './office-knowledge.js';
import { previewDraft, previewReport } from './office-preview.js';
import { fieldVisible, readableChain } from './office-modul-fields.js';
import { flowProfileTables, readProfile } from './office-profile.js';
import { jsonValue } from './values.js';
import {
  flowDefinition,
  outputSettings,
  formAgentSelections,
  legacyAgentReviewRequired,
  retainAgentBindings,
  saveFlow,
  saveOfficeFlow,
  triggerMatches,
} from './office-flows.js';
import {
  officeSkills,
  officeStep,
  officeStepDefaults,
} from './office-steps.js';
import { sourceSettings } from './office-source.js';
import { mappingCatalog, mappingReference } from './office-mapping-catalog.js';
import { CrmError } from './schema.js';
import { sameCompanyCountrySelection } from './office-editor-country.js';
import { inspectOfficeAgentDrafts } from './office-editor-store-agents.js';
import {
  canChooseMapping,
  canChooseTables,
  choicePage,
  describeFlowChanges,
  flowDocumentSkillChoices,
  mappingSource,
  mappingTarget,
  proposalChoiceQuery,
  stepChangeApplies,
  tableChoices,
  type ChoiceQuery,
} from './office-flow-contract.js';

// Keep editable shapes on the same schemas as the form. Identity, stamps,
// country reviews and recipe source documents are never supplied by a patch.
const fields = flowDefinition.shape;
const slotReference = /^agent:([a-f0-9]{12})$/u;
const selectedSlot = (value?: string) => value?.match(slotReference)?.[1];
const stepFields = z
  .strictObject(officeStep.shape)
  .omit({ id: true, agentSlot: true })
  .partial();
const newStepFields = stepFields.required({ type: true, instruction: true });
const addStep = z.strictObject({
  id: officeStep.shape.id.describe('New UUID allocated for this step.'),
  beforeId: officeStep.shape.id
    .optional()
    .describe('Existing step UUID to insert before. Omit to append.'),
  changes: newStepFields,
});
const moveStep = z.strictObject({
  id: officeStep.shape.id,
  beforeId: officeStep.shape.id,
});
const sourceFields = z
  .strictObject(sourceSettings.shape)
  .omit({ companyCountries: true })
  .extend({
    trigger: sourceSettings.shape.trigger.nullable(),
    offerMinimumCents: sourceSettings.shape.offerMinimumCents.nullable(),
  })
  .partial();
const outputFields = fields.outputSettings
  .unwrap()
  .omit({ transferSlot: true })
  .partial();
const fieldReference = z.string().regex(mappingReference);
const mappingChange = z
  .strictObject({
    previousTargetId: fieldReference.optional(),
    sourceId: fieldReference.optional(),
    targetId: fieldReference.optional(),
  })
  .refine(({ previousTargetId, sourceId, targetId }) =>
    previousTargetId ? !!(sourceId || targetId) : !!(sourceId && targetId),
  );

export const flowChanges = z
  .strictObject({
    isTemplate: fields.isTemplate,
    moduleKey: fields.moduleKey,
    name: fields.name.optional(),
    agent: fields.agent,
    instructions: fields.instructions.optional(),
    documentSkill: z
      .enum([...fields.documentSkill.unwrap().options, 'none'])
      .optional(),
    event: fields.event.optional(),
    start: fields.start.optional(),
    goals: fields.goals.optional(),
    mapping: z.array(mappingChange).min(1).max(100).optional(),
    removeMappings: z.array(fieldReference).min(1).max(99).optional(),
    checkSettings: checkSettings.optional(),
    sourceSettings: sourceFields.optional(),
    outputSettings: outputFields.optional(),
    addSteps: z.array(addStep).min(1).max(50).optional(),
    moveSteps: z.array(moveStep).min(1).max(49).optional(),
    removeSteps: z.array(officeStep.shape.id).min(1).max(49).optional(),
    steps: z
      .array(z.strictObject({ id: officeStep.shape.id, changes: stepFields }))
      .min(1)
      .max(50)
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

export function applyFlowChanges(
  base: z.infer<typeof flowDefinition>,
  input: unknown,
  scope?: Awaited<ReturnType<typeof proposalScope>>,
) {
  const parsed = flowChanges.safeParse(input);
  if (!parsed.success) throw new CrmError('invalidInput');
  const {
    steps,
    addSteps,
    moveSteps,
    removeSteps,
    mapping,
    removeMappings,
    checkSettings: settings,
    sourceSettings: source,
    outputSettings: output,
    ...changes
  } = parsed.data;
  if (changes.documentSkill === 'none' && !base.documentSkill)
    throw new CrmError('invalidInput');
  const { trigger, offerMinimumCents, ...sourceChanges } = source ?? {};
  if (trigger === null && !base.sourceSettings?.trigger)
    throw new CrmError('invalidInput');
  if (
    offerMinimumCents === null &&
    base.sourceSettings?.offerMinimumCents === undefined
  )
    throw new CrmError('invalidInput');
  if (settings && !editableCheckSettings(base.businessCheck))
    throw new CrmError('invalidInput');
  const next = {
    ...base,
    ...(settings &&
      base.businessCheck && {
        businessCheck: { ...base.businessCheck, ...settings },
      }),
    ...changes,
    documentSkill:
      changes.documentSkill === 'none'
        ? undefined
        : (changes.documentSkill ?? base.documentSkill),
    sourceSettings: source
      ? {
          ...(base.sourceSettings ?? sourceDefaults),
          ...sourceChanges,
          ...(trigger !== undefined && { trigger: trigger ?? undefined }),
          ...(offerMinimumCents !== undefined && {
            offerMinimumCents: offerMinimumCents ?? undefined,
          }),
        }
      : base.sourceSettings,
    outputSettings: output
      ? { ...(base.outputSettings ?? outputDefaults), ...output }
      : base.outputSettings,
  };
  if (mapping || removeMappings) {
    if (
      !scope ||
      !canChooseMapping(base, scope.rights, scope.profile.model.sample)
    )
      throw new CrmError('forbidden', 403);
    next.mapping = applyMappingChanges(
      base,
      mapping ?? [],
      removeMappings ?? [],
      scope.options,
    );
  }
  if (steps || addSteps || moveSteps || removeSteps)
    next.steps = applyStepChanges(
      base.steps ?? [],
      steps ?? [],
      addSteps ?? [],
      moveSteps ?? [],
      removeSteps ?? [],
    );
  const result = flowDefinition.safeParse(next);
  if (!result.success) throw new CrmError('invalidInput');
  if (
    changes.agent !== undefined &&
    changes.agent !== base.agent &&
    (!selectedSlot(changes.agent) ||
      result.data.steps?.some((step) => step.type === 'Agent'))
  )
    throw new CrmError('invalidInput');
  if (
    output?.transfer !== undefined &&
    output.transfer !== base.outputSettings?.transfer &&
    (!selectedSlot(output.transfer) || !result.data.goals.includes('O6'))
  )
    throw new CrmError('invalidInput');
  if (source?.readTables?.some((id) => !/^(?:profile:|crm:)/.test(id)))
    throw new CrmError('invalidInput');
  return result.data;
}

type Step = z.infer<typeof officeStep>;
type StepEdits = NonNullable<z.infer<typeof flowChanges>['steps']>;

function applyStepChanges(
  base: Step[],
  edits: StepEdits,
  additions: z.infer<typeof addStep>[],
  moves: z.infer<typeof moveStep>[],
  removals: string[],
) {
  const updates = new Map(edits.map(({ id, changes }) => [id, changes]));
  if (updates.size !== edits.length) throw new CrmError('conflict', 409);
  const baseIds = new Set(base.map(({ id }) => id));
  const removed = new Set(removals);
  if (
    removed.size !== removals.length ||
    removals.some((id) => !baseIds.has(id) || updates.has(id))
  )
    throw new CrmError('conflict', 409);
  if (base.some(({ id, type }) => removed.has(id) && type === 'Zielaktion'))
    throw new CrmError('invalidInput');
  const knownIds = new Set(baseIds);
  const pending = new Map<string | undefined, Step[]>();
  for (const { id, beforeId, changes } of additions) {
    if (
      knownIds.has(id) ||
      updates.has(id) ||
      (beforeId && (!baseIds.has(beforeId) || removed.has(beforeId)))
    )
      throw new CrmError('conflict', 409);
    knownIds.add(id);
    const step = applyStepFields(
      {
        ...officeStepDefaults(),
        id,
        type: changes.type,
        instruction: changes.instruction,
      },
      changes,
      true,
    );
    const batch = pending.get(beforeId) ?? [];
    batch.push(step);
    pending.set(beforeId, batch);
  }
  const ordered = base.filter((step) => !removed.has(step.id));
  const moved = new Set<string>();
  for (const { id, beforeId } of moves) {
    const index = ordered.findIndex((step) => step.id === id);
    const anchor = ordered.findIndex((step) => step.id === beforeId);
    if (index < 0 || anchor < 0 || moved.has(id) || id === beforeId)
      throw new CrmError('conflict', 409);
    if (ordered[index].type === 'Zielaktion' || index + 1 === anchor)
      throw new CrmError('invalidInput');
    const [step] = ordered.splice(index, 1);
    ordered.splice(index < anchor ? anchor - 1 : anchor, 0, step);
    moved.add(id);
  }
  const result = ordered.flatMap((step) => {
    const patch = updates.get(step.id);
    updates.delete(step.id);
    return [
      ...(pending.get(step.id) ?? []),
      patch ? applyStepFields(step, patch, false) : step,
    ];
  });
  if (updates.size) throw new CrmError('conflict', 409);
  return [...result, ...(pending.get(undefined) ?? [])];
}

function applyStepFields(
  previous: Step,
  patch: z.infer<typeof stepFields>,
  added: boolean,
): Step {
  const { type = previous.type } = patch;
  const retyped = type !== previous.type;
  const basis = retyped
    ? {
        ...officeStepDefaults(),
        id: previous.id,
        instruction: previous.instruction,
        scope: previous.scope,
        type,
      }
    : previous;
  const updated = { ...basis, ...patch };
  // Structural edits bind newly participating agents by a scoped slot, like
  // an existing agent replacement. Inactive fields cannot acquire new values.
  if (
    (updated.type === 'Agent' &&
      (added ||
        retyped ||
        (patch.agent !== undefined && patch.agent !== previous.agent)) &&
      !selectedSlot(updated.agent)) ||
    Object.entries(patch).some(
      ([field, value]) =>
        !stepChangeApplies(updated, field) &&
        mutationDigest([value]) !==
          mutationDigest([basis[field as keyof Step]]),
    )
  )
    throw new CrmError('invalidInput');
  return updated;
}

export const flowProposalInput = saveFlow.extend({
  // An older draft may need its trigger corrected by the proposed changes.
  definition: flowDefinition,
  changes: flowChanges.nullable(),
  formContext: z.literal(true).optional(),
  guided: z
    .strictObject({
      path: z.string().min(1).max(256),
      context: z.string().regex(/^[a-f0-9]{64}$/u),
    })
    .optional(),
});
export const flowProposalSaveInput = flowProposalInput.extend({
  proof: z.string().regex(/^[a-f0-9]{64}$/u),
  confirm: z.literal(true),
});
export const flowProposalResult = z.object({
  definition: flowDefinition,
  preview: previewReport,
  proof: z.string().nullable(),
  schema: z.record(z.string(), z.unknown()),
  sources: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      skills: z.array(z.enum(officeSkills)).optional(),
    }),
  ),
});

type Proposal = z.infer<typeof flowProposalInput>;
function editsMapping(changes: Proposal['changes']) {
  return !!(changes?.mapping || changes?.removeMappings);
}

type Definition = z.infer<typeof flowDefinition>;
type Row = Definition['mapping'][number];

function targetIdentity(
  row: Row,
  target?: ReturnType<typeof auditMappingBindings>[number]['target'],
) {
  if (row.binding)
    return 'profile:' + row.binding.table + ':' + row.binding.field;
  return target && target.table + ':' + target.field;
}

function mappingIdentities(
  base: Definition,
  bindings: ReturnType<typeof auditMappingBindings>,
) {
  return base.mapping.map(
    (row, i) => bindings[i].target && targetIdentity(row, bindings[i].target),
  );
}

function removableMappingIds(
  ids: (string | undefined)[],
  bindings: ReturnType<typeof auditMappingBindings>,
) {
  return ids.flatMap((id, i) =>
    id && bindings[i].source && ids.indexOf(id) === ids.lastIndexOf(id)
      ? [id]
      : [],
  );
}

function applyMappingChanges(
  base: Definition,
  edits: z.infer<typeof mappingChange>[],
  removals: string[],
  tables: OfficeTable[],
) {
  const { sources, fields } = mappingCatalog(tables);
  const targetOptions = [...fields.values()].flat();
  const existing = auditMappingBindings(base, tables);
  const ids = mappingIdentities(base, existing);
  const removable = new Set(removableMappingIds(ids, existing));
  if (removals.some((id) => !removable.has(id)))
    throw new CrmError('conflict', 409);
  const removed = new Set(removals.map((id) => ids.indexOf(id)));
  if (removed.size !== removals.length) throw new CrmError('conflict', 409);
  // Dropping the last mapping would also remove the write goal.
  if (removed.size && removed.size === base.mapping.length)
    throw new CrmError('invalidInput');
  const result = [...base.mapping];
  const changed = new Set<number>();
  for (const { previousTargetId, sourceId, targetId } of edits) {
    const i = previousTargetId ? ids.indexOf(previousTargetId) : result.length;
    if (
      i < 0 ||
      changed.has(i) ||
      removed.has(i) ||
      (previousTargetId && i !== ids.lastIndexOf(previousTargetId))
    )
      throw new CrmError('conflict', 409);
    const prior = base.mapping[i];
    const previous = existing[i];
    const from =
      sourceId ??
      (previous?.source && previous.source.table + ':' + previous.source.field);
    const to =
      targetId ??
      (previous?.target && previous.target.table + ':' + previous.target.field);
    const source = sources.find((option) => option.reference === from);
    const target = targetOptions.find((option) => option.reference === to);
    if (!source || !target?.tableName) throw new CrmError('conflict', 409);
    result[i] = {
      ...prior,
      ...((!prior || sourceId) && {
        source: source.value,
        sourceBinding: source.ref,
      }),
      ...((!prior || targetId) && {
        table: target.tableName,
        field: target.value,
        binding: target.ref,
      }),
    };
    changed.add(i);
  }
  const definition = { ...base, mapping: result };
  const bindings = auditMappingBindings(definition, tables);
  const destinations = new Set<string>();
  for (const [i, { source, target }] of bindings.entries()) {
    if (removed.has(i)) continue;
    const id = targetIdentity(result[i], target);
    if (
      !source ||
      !target ||
      !id ||
      destinations.has(id) ||
      (changed.has(i) && !compatibleMapping(source, target))
    )
      throw new CrmError('conflict', 409);
    destinations.add(id);
  }
  return result.filter((_row, index) => !removed.has(index));
}

async function proposalScope(
  query: QueryAdapter,
  actor: Actor,
  profileId: string,
  tables: OfficeTable[],
) {
  const profile = await readProfile({ query: () => query }, actor, profileId);
  const binding = await query
    .selectFrom('officeProfileBindings')
    .select(['scope', 'config'])
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  const rawRights = await query
    .selectFrom('userPreferences')
    .select(['value', 'updatedAt'])
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
  return {
    profile,
    binding,
    rawRights,
    async skillOptions(d: Definition) {
      const steps = d.steps?.filter((s) => s.type === 'Agent') ?? [];
      if (!steps.length) return {};
      const inventory = await agentInventory({ query: () => query }, actor, d);
      return Object.fromEntries(
        steps.map((step) => {
          const matches =
            inventory?.agents.filter(({ a, slot }) =>
              matchesAgent(step, a.Name, slot),
            ) ?? [];
          const raw = matches.length === 1 ? matches[0].a.Skills : undefined;
          const values =
            typeof raw === 'string' ? raw.split(',').map((k) => k.trim()) : [];
          return [step.id, officeSkills.filter((k) => values.includes(k))];
        }),
      );
    },
    rights: rawRights && { value: jsonValue(rawRights.value) },
    options: [
      ...tables,
      ...(await flowProfileTables(
        { query: () => query },
        actor,
        profile,
        tables,
      )),
    ],
  };
}

// Review, verification and the auditor must see the same permitted fields,
// including the current set of unambiguous mapping targets.
async function authorizedCatalog(
  input: Pick<Proposal, 'flowId' | 'expectedRevision' | 'definition'>,
  scope: Awaited<ReturnType<typeof proposalScope>>,
  context: string,
  query = proposalChoiceQuery.parse({}),
  nextOffset: number | null = null,
) {
  const { flowId, expectedRevision, definition } = input;
  const { profile, rights, options } = scope;
  const canMap = canChooseMapping(definition, rights, profile.model.sample);
  const bindings = canMap ? auditMappingBindings(definition, options) : [];
  const ids = canMap ? mappingIdentities(definition, bindings) : [];
  const schema = describeFlowChanges(
    flowChanges,
    definition,
    {
      flowId,
      expectedRevision,
      profileRevision: profile.revision,
      role: profile.role,
    },
    rights,
    profile.model.sample,
    query,
    nextOffset,
    ids.filter((id) => id !== undefined),
    removableMappingIds(ids, bindings),
    context,
    {
      companyCountryReadable: options.some(
        (table) =>
          'entity' in table &&
          table.entity === 'companies' &&
          table.read.includes('country'),
      ),
    },
  );
  return { ...schema, 'x-step-skills': await scope.skillOptions(definition) };
}

// A proof binds to semantic rules and stable allowed IDs. A pagination token,
// unrelated profile writes or an automatic release are never audit evidence.
export async function auditSettingsScope(
  q: QueryAdapter,
  actor: Actor,
  flowId: string,
  revision: number,
  definition: Definition,
  tables: OfficeTable[],
) {
  const scope = await proposalScope(q, actor, definition.profileId, tables);
  const input = { flowId, expectedRevision: revision, definition };
  const schema = await authorizedCatalog(input, scope, 'audit-only');
  const catalog = officeSettings(schema, input);
  const meta = schema['x-office-flow'];
  return {
    version: meta.version,
    capabilities: meta.capabilities,
    operations: meta.operations,
    exclusions: meta.exclusions,
    unavailable: meta.unavailable,
    properties: schema.properties,
    stepSkills: schema['x-step-skills'],
    paths: catalog.fields.map((f) => f.path),
  };
}

const proposalKey = randomBytes(32);

async function proposalContext(
  q: QueryAdapter,
  actor: Actor,
  input: Proposal,
  definition: Definition,
  tables: OfficeTable[],
  controlProfileRevision?: number,
) {
  const { flowId, expectedRevision } = input;
  const { prior, revision } = await flowIdentity(
    q,
    actor.id,
    flowId,
    definition,
  );
  if (
    revision !== expectedRevision ||
    (controlProfileRevision !== undefined &&
      (!prior || !isDeepStrictEqual(prior, input.definition))) ||
    ((input.changes?.checkSettings ||
      input.changes?.moveSteps ||
      input.changes?.removeSteps ||
      input.changes?.removeMappings) &&
      (!prior || mutationDigest(prior) !== mutationDigest(input.definition))) ||
    !sameCompanyCountrySelection(
      prior?.sourceSettings?.companyCountries,
      definition.sourceSettings?.companyCountries,
    )
  )
    throw new CrmError('conflict', 409);

  if (controlProfileRevision === undefined)
    await verifyNativeBindings(
      q,
      actor.id,
      flowId,
      // Compare native bindings to the exact authorized change. The base
      // itself must already match the stored revision above.
      prior?.businessCheck && input.changes?.checkSettings
        ? {
            ...prior,
            businessCheck: {
              ...prior.businessCheck,
              ...input.changes.checkSettings,
            },
          }
        : prior,
      definition,
      !input.formContext,
    );
  const ruleBinding =
    controlProfileRevision === undefined && definition.ruleIds?.length
      ? await trialRules({ query: () => q }, actor, definition, true)
      : undefined;
  const state = await q
    .selectFrom('officeFlowStates')
    .select(['sequence', 'revision', 'state'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .orderBy('sequence', 'desc')
    .executeTakeFirst();
  if (
    state?.state === 'archived' &&
    Number(state.revision) === expectedRevision
  )
    throw new CrmError('conflict', 409);

  const reader = { query: () => q };
  const scope = await proposalScope(q, actor, definition.profileId, tables);
  const { profile, rawRights, options } = scope;
  if (
    input.changes?.checkSettings &&
    (!scope.rights || !permittedPreview(definition, scope.rights.value))
  )
    throw new CrmError('forbidden', 403);
  if (
    input.changes?.documentSkill === 'none' &&
    !flowDocumentSkillChoices(
      input.definition,
      scope.rights,
      profile.model.sample,
    ).includes('none')
  )
    throw new CrmError('forbidden', 403);
  if (
    definition.documentSkill &&
    (input.changes?.documentSkill ||
      definition.documentSkill !== prior?.documentSkill ||
      definition.kind !== prior?.kind ||
      definition.goals.includes('O3') !== prior?.goals.includes('O3')) &&
    !flowDocumentSkillChoices(
      definition,
      scope.rights,
      profile.model.sample,
    ).includes(definition.documentSkill)
  )
    throw new CrmError('forbidden', 403);
  if (
    input.changes?.mapping &&
    mutationDigest(prior?.mapping ?? []) !==
      mutationDigest(input.definition.mapping)
  )
    throw new CrmError('conflict', 409);
  const edits = input.changes?.steps?.filter(
    ({ changes }) => changes.type !== undefined,
  );
  const added = input.changes?.addSteps;
  if (prior && (edits?.length || added?.length)) {
    const savedSteps = new Map(prior.steps?.map((step) => [step.id, step]));
    const suppliedSteps = new Map(
      input.definition.steps?.map((step) => [step.id, step]),
    );
    const matchesSaved = (id: string) =>
      savedSteps.has(id) &&
      mutationDigest(savedSteps.get(id)) ===
        mutationDigest(suppliedSteps.get(id));
    if (
      edits?.some(({ id }) => !matchesSaved(id)) ||
      added?.some(
        ({ id, beforeId }) =>
          savedSteps.has(id) || (beforeId && !matchesSaved(beforeId)),
      )
    )
      throw new CrmError('conflict', 409);
  }
  const agent = await editorRevision(reader, actor, definition, false);
  const knowledge = await sheet(reader, actor, definition, false);
  // The field selection belongs to the reviewed catalog and base, never to
  // a label from the conversation. Rebuild both inside the save transaction.
  if (input.guided) {
    const base = {
      flowId,
      expectedRevision,
      definition: input.definition,
      ...(input.formContext && { formContext: true as const }),
      changes: null,
    };
    const resolved = await resolveAgentReferences(
      q,
      actor,
      base,
      base.definition,
    );
    const original: { proof: string } = await proposalContext(
      q,
      actor,
      base,
      resolved.definition,
      tables,
    );
    const context = mutationDigest([original.proof, 'choices']);
    if (input.guided.context !== context) throw new CrmError('conflict', 409);
    const schema = await authorizedCatalog(base, scope, context);
    const field = officeSettings(schema, base).fields.find(
      (f) => f.path === input.guided?.path,
    );
    const patch = input.changes;
    if (!field || !patch) throw new CrmError('forbidden', 403);
    const group = field.stepId
      ? patch.steps?.[0]?.changes
      : field.group === 'checkSettings'
        ? patch.checkSettings
        : field.group === 'sourceSettings'
          ? patch.sourceSettings
          : field.group === 'outputSettings'
            ? patch.outputSettings
            : patch;
    const value: unknown =
      group && Object.hasOwn(group, field.key)
        ? (group as Record<string, unknown>)[field.key]
        : undefined;
    const expected = settingChange(field, value);
    if (field.path === 'start' && patch.event !== undefined)
      Object.assign(expected, { event: patch.event });
    if (value === undefined || !isDeepStrictEqual(expected, patch))
      throw new CrmError('invalidInput');
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (
      field.options.length &&
      values.some((v) => !field.options.some((option) => option === v))
    )
      throw new CrmError('forbidden', 403);
    if (field.reference) {
      const ref = proposalChoiceQuery.parse({
        sourceFor: field.reference,
      }).sourceFor;
      const available =
        ref === 'sourceSettings.readTables'
          ? tableChoices(options, base.definition)
          : await agentChoices(
              q,
              actor,
              base.definition,
              ref,
              scope.rights,
              profile.model.sample,
            );
      if (values.some((v) => !available.some((a) => a.id === v)))
        throw new CrmError('forbidden', 403);
    }
  }
  // Include semantic dependencies in the proof, without returning private
  // profile contents, instructions from another draft, or source documents.
  const proof = createHmac('sha256', proposalKey)
    .update(
      mutationDigest([
        actor.id,
        input,
        definition,
        prior,
        state,
        profile.revision,
        scope.binding,
        rawRights,
        ruleBinding?.stamp,
        await grantSnapshot(q, actor.id),
        agent,
        knowledge?.stamp,
        options,
      ]),
    )
    .digest('hex');
  return { ...scope, proof };
}

async function proposalTables(actor: Actor) {
  await requireCapability(actor, 'manage', 'settings');
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  return officeTables(actor);
}

// A proposal identifies a participant by its slot; labels are refreshed
// from the same directory used by the manual settings page.
async function resolveAgentReferences(
  q: QueryAdapter,
  actor: Actor,
  input: Proposal,
  requested: Definition,
) {
  const patch = input.changes;
  const selections = new Map<string, string>();
  for (const { id, changes } of [
    ...(patch?.steps ?? []),
    ...(patch?.addSteps ?? []),
  ]) {
    const slot = selectedSlot(changes.agent);
    if (slot) selections.set(id, slot);
  }
  const flowSlot = selectedSlot(patch?.agent);
  if (flowSlot) selections.set('agent', flowSlot);
  const prior = input.expectedRevision
    ? await q
        .selectFrom('officeFlowVersions')
        .select('definition')
        .where('ownerId', '=', actor.id)
        .where('flowId', '=', input.flowId)
        .where('revision', '=', input.expectedRevision)
        .executeTakeFirst()
    : undefined;
  const previous = prior && flowDefinition.parse(jsonValue(prior.definition));
  const target = transferAgent(requested, true);
  const oldTarget = previous && transferAgent(previous, true);
  const selector = selectedSlot(patch?.outputSettings?.transfer);
  const transferSlot =
    selector ??
    (target?.agentSlot !== oldTarget?.agentSlot
      ? target?.agentSlot
      : undefined);

  const reader = { query: () => q };
  const proposal = { ...requested };
  if (selections.size || transferSlot) {
    const { agents } = await inspectOfficeAgentDrafts(
      reader,
      actor,
      proposal.profileId,
    );
    function resolve(slot: string) {
      const match = agents.find(
        (agent) => agent.slot === slot && !agent.archived,
      );
      if (!match?.value.Name) throw new CrmError('conflict', 409);
      return { agent: match.value.Name, agentSlot: slot };
    }
    if (flowSlot) Object.assign(proposal, resolve(flowSlot));
    proposal.steps = proposal.steps?.map((step) => {
      const slot = selections.get(step.id);
      if (!slot) return step;
      if (step.type !== 'Agent') throw new CrmError('invalidInput');
      return { ...step, ...resolve(slot) };
    });
    if (transferSlot && proposal.outputSettings) {
      const { agent } = resolve(transferSlot);
      if (!selector && target?.agent !== agent)
        throw new CrmError('conflict', 409);
      selections.set(transferAgentField, transferSlot);
      proposal.outputSettings = {
        ...proposal.outputSettings,
        transfer: agent,
        transferSlot,
      };
    }
  }

  if (input.formContext) {
    if (patch && !input.guided) throw new CrmError('invalidInput');
    const chosen = await formAgentSelections(
      reader,
      actor,
      input.definition,
      previous,
    );
    for (const [id, slot] of chosen)
      if (!selections.has(id)) selections.set(id, slot);
  }
  const definition = retainAgentBindings(proposal, previous, selections);
  return {
    definition: flowDefinition.parse(
      await refreshAgentBindings(reader, actor, definition),
    ),
    selections,
    staleLegacy: await legacyAgentReviewRequired(
      reader,
      actor,
      definition,
      previous,
    ),
  };
}

async function agentChoices(
  q: QueryAdapter,
  actor: Actor,
  definition: Definition,
  field: ChoiceQuery['sourceFor'],
  rights: { value: unknown } | undefined,
  sample: string | undefined,
  forDeveloper = false,
) {
  if (!rights && sample) return [];
  const steps = definition.steps?.filter((step) => step.type === 'Agent') ?? [];
  const selected = steps.find((step) => field === `steps.${step.id}.agent`);
  const review = field === 'reviewAgents';
  if (review && (definition.kind === 'automation' || steps.length)) return [];
  if (review) field = 'agent';
  const transfer = field === transferAgentField;
  if (
    field === 'agent'
      ? steps.length
      : transfer
        ? !definition.outputSettings || !definition.goals.includes('O6')
        : !selected
  )
    return [];
  const { agents } = await inspectOfficeAgentDrafts(
    { query: () => q },
    actor,
    definition.profileId,
  );
  const active = agents.filter(
    (agent) => !agent.archived && !!agent.value.Name,
  );
  return active.flatMap((agent) => {
    const name = agent.value.Name;
    if (
      transfer &&
      (steps.length ? steps : [definition]).some((binding) =>
        binding.agentSlot
          ? binding.agentSlot === agent.slot
          : binding.agent === name,
      )
    )
      return [];
    const probe: Definition = {
      ...definition,
      agent: field === 'agent' ? name : undefined,
      agentSlot: field === 'agent' ? agent.slot : undefined,
      steps: selected
        ? [{ ...selected, agent: name, agentSlot: agent.slot }]
        : undefined,
      goals: transfer ? ['O6'] : ['O1'],
      outputSettings:
        transfer && definition.outputSettings
          ? {
              ...definition.outputSettings,
              transfer: name,
              transferSlot: agent.slot,
            }
          : undefined,
      mapping: [],
    };
    if (
      (rights && !permittedPreview(probe, rights.value)) ||
      editorCheck(
        probe,
        [agent.value],
        false,
        new Map([[agent.value, agent.slot]]),
      )
    )
      return [];
    const skills =
      typeof agent.value.Skills === 'string'
        ? agent.value.Skills.split(',').map((s) => s.trim())
        : [];
    const tools =
      typeof agent.value.Werkzeuge === 'string'
        ? agent.value.Werkzeuge.split(',').map((value) => value.trim())
        : [];
    return [
      {
        id: 'agent:' + agent.slot,
        label: name,
        ...(forDeveloper &&
          review && {
            model: agent.value.Modell,
            tools: ['PDF', 'Postfach'].filter((tool) => tools.includes(tool)),
          }),
        ...(review && {
          skills: officeSkills.filter((k) => skills.includes(k)),
        }),
      },
    ];
  });
}

export async function reviewFlowProposal(
  db: DatabaseManager,
  actor: Actor,
  input: Proposal,
  choices = proposalChoiceQuery.parse({}),
) {
  const checkGrants = await bindGrants(db.query(), actor.id);
  const tables = await proposalTables(actor);
  const ready = await db.transaction(async ({ query }) => {
    await checkGrants(query);
    const scope = editsMapping(input.changes)
      ? await proposalScope(query, actor, input.definition.profileId, tables)
      : undefined;
    const requested = input.changes
      ? applyFlowChanges(input.definition, input.changes, scope)
      : input.definition;
    if (!triggerMatches(requested)) throw new CrmError('invalidInput');
    const { definition, staleLegacy } = await resolveAgentReferences(
      query,
      actor,
      input,
      requested,
    );
    const start = await proposalContext(
      query,
      actor,
      input,
      definition,
      tables,
    );
    const preview = await previewDraft(
      { query: () => query },
      actor,
      definition,
      false,
      tables,
    );
    const end = await proposalContext(query, actor, input, definition, tables);
    if (start.proof !== end.proof) throw new CrmError('conflict', 409);
    const { rights, profile } = end;
    if (scope && mutationDigest(scope.options) !== mutationDigest(end.options))
      throw new CrmError('conflict', 409);
    const field = choices.sourceFor;
    const canMap = canChooseMapping(
      input.definition,
      rights,
      profile.model.sample,
    );
    let options;
    if (field === mappingSource || field === mappingTarget) {
      const catalog = mappingCatalog(canMap ? end.options : []);
      const side =
        field === mappingSource
          ? catalog.sources
          : [...catalog.fields.values()].flat();
      options = side.flatMap(({ reference, value, tableName }) =>
        reference
          ? [
              {
                id: reference,
                label:
                  field === mappingSource ? value : tableName + '.' + value,
              },
            ]
          : [],
      );
    } else if (field === 'sourceSettings.readTables') {
      options = canChooseTables(input.definition, rights, profile.model.sample)
        ? tableChoices(end.options, input.definition)
        : [];
    } else {
      options = await agentChoices(
        query,
        actor,
        input.definition,
        field,
        rights,
        profile.model.sample,
      );
    }
    const page = choicePage(options, choices);
    return {
      definition,
      preview:
        staleLegacy && preview.ok
          ? {
              ...preview,
              ok: false,
              reason: 'Fachagent erneut auswählen.',
              channels: [],
            }
          : preview,
      proof: preview.ok && !staleLegacy ? start.proof : null,
      sources: page.sources,
      schema: await authorizedCatalog(
        input,
        end,
        mutationDigest([start.proof, 'choices']),
        choices,
        page.nextOffset,
      ),
    };
  });
  await checkGrants(db.query());
  return ready;
}

export async function saveFlowProposal(
  db: DatabaseManager,
  actor: Actor,
  { proof, confirm, ...input }: z.infer<typeof flowProposalSaveInput>,
  key: string,
  sessionId: string,
) {
  if (confirm !== true || input.formContext) throw new CrmError('invalidInput');
  const checkGrants = await bindGrants(db.query(), actor.id);
  const tables = await proposalTables(actor);
  const resolveChanges = async (query: QueryAdapter) => {
    const scope = editsMapping(input.changes)
      ? await proposalScope(query, actor, input.definition.profileId, tables)
      : undefined;
    return input.changes
      ? applyFlowChanges(input.definition, input.changes, scope)
      : input.definition;
  };
  const requested = await resolveChanges(db.query());
  if (!triggerMatches(requested)) throw new CrmError('invalidInput');
  const { definition, selections, staleLegacy } = await resolveAgentReferences(
    db.query(),
    actor,
    input,
    requested,
  );
  if (staleLegacy) throw new CrmError('conflict', 409);
  const checkReferences = async (query: QueryAdapter) => {
    const { definition: current, staleLegacy } = await resolveAgentReferences(
      query,
      actor,
      input,
      editsMapping(input.changes) ? await resolveChanges(query) : requested,
    );
    if (staleLegacy || mutationDigest(current) !== mutationDigest(definition))
      throw new CrmError('conflict', 409);
  };
  return saveOfficeFlow(
    db,
    actor,
    {
      flowId: input.flowId,
      expectedRevision: input.expectedRevision,
      definition,
    },
    key,
    checkGrants,
    {
      agentSelections: selections,
      beforeSave: async (query) => {
        const liveSession = () =>
          query
            .selectFrom('session')
            .select('id')
            .where('id', '=', sessionId)
            .where('userId', '=', actor.id)
            .where('expiresAt', '>', new Date())
            .executeTakeFirst();
        if (!(await liveSession())) throw new CrmError('unauthorized', 401);
        await checkReferences(query);
        const current = await proposalContext(
          query,
          actor,
          input,
          definition,
          tables,
        );
        if (
          !timingSafeEqual(
            Buffer.from(proof, 'hex'),
            Buffer.from(current.proof, 'hex'),
          )
        )
          throw new CrmError('conflict', 409);
        const preview = await previewDraft(
          { query: () => query },
          actor,
          definition,
          false,
          tables,
        );
        if (!preview.ok) throw new CrmError('conflict', 409);
        checkFlowReferences(definition, current.options);
        const after = await proposalContext(
          query,
          actor,
          input,
          definition,
          tables,
        );
        if (after.proof !== current.proof) throw new CrmError('conflict', 409);
        await checkReferences(query);
        await checkGrants(query);
        if (!(await liveSession())) throw new CrmError('unauthorized', 401);
      },
      beforeReplay: async () => {
        await checkGrants(db.query());
        await checkReferences(db.query());
        const preview = await previewDraft(
          db,
          actor,
          definition,
          false,
          tables,
        );
        if (!preview.ok) throw new CrmError('forbidden', 403);
        await checkGrants(db.query());
      },
    },
  );
}

// Use the same authorization and reference resolution as the interactive form.
// This catalog is server-only. Never pass the profile or its content to a model.
export async function developerScope(
  db: DatabaseManager,
  actor: Actor,
  base: Pick<Proposal, 'flowId' | 'expectedRevision' | 'definition'>,
  controlProfileRevision?: number,
) {
  const check = await bindGrants(db.query(), actor.id);
  const tables = await proposalTables(actor);
  const result = await db.transaction(async ({ query }) => {
    await check(query);
    const input = { ...base, changes: null };
    const d = base.definition;
    const { definition } = await resolveAgentReferences(query, actor, input, d);
    const scope = await proposalContext(
      query,
      actor,
      input,
      definition,
      tables,
      controlProfileRevision,
    );
    const { profile, rights, binding } = scope;
    if (
      !profile.revision ||
      (controlProfileRevision !== undefined &&
        controlProfileRevision !== profile.revision) ||
      !profile.model.info ||
      (!base.expectedRevision && profile.model.info.name !== d.profileName)
    )
      throw new CrmError('conflict', 409);
    // Check access to the existing steps before probing an additional reader.
    // Review and save still validate the complete set of agent bindings.
    const extending = d.steps?.some((step) => step.type === 'Agent');
    const agents =
      extending && rights && !permittedPreview(d, rights.value)
        ? []
        : await agentChoices(
            query,
            actor,
            extending ? { ...d, steps: undefined } : d,
            'reviewAgents',
            rights,
            profile.model.sample,
            true,
          );
    // Transfer targets are a separate role. In particular an automation can
    // have a target without gaining the right to run a reading agent.
    const folderChoice =
      !!rights &&
      !d.recipe &&
      !d.sourceSettings?.companyCountries &&
      permittedPreview({ ...d, goals: ['O3'] }, rights.value);
    const transfers =
      !rights ||
      d.sourceSettings?.companyCountries ||
      d.steps?.some((step) => step.routes || step.resultRules) ||
      !permittedPreview(d, rights.value)
        ? []
        : await agentChoices(
            query,
            actor,
            {
              ...d,
              goals: ['O6'],
              outputSettings:
                d.outputSettings ?? outputSettings.parse(outputDefaults),
            },
            transferAgentField,
            rights,
            profile.model.sample,
          );
    const readable = canChooseTables(d, rights, profile.model.sample)
      ? tableChoices(scope.options, d)
      : [];
    const mapping = mappingCatalog(
      canChooseMapping(d, rights, profile.model.sample) ? scope.options : [],
    );
    const references = referenceIndex(d.profileId, [base], scope.options);
    const measurements = new Map(
      scope.options.flatMap((t) =>
        (t.readable ?? []).flatMap((f) =>
          f.measure ? [[t.id + ':' + f.id, f.measure] as const] : [],
        ),
      ),
    );
    const links = (rows: typeof mapping.sources, target = false) =>
      rows.flatMap((row) =>
        row.reference
          ? [
              {
                id: row.reference,
                fieldType: row.ref?.type,
                measure: measurements.get(row.reference),
                label:
                  target && row.tableName
                    ? row.tableName + '.' + row.value
                    : row.value,
              },
            ]
          : [],
      );
    const sources = links(mapping.sources);
    const targets = links([...mapping.fields.values()].flat(), true);
    // Limit this comparison to targets the actor already has. A role
    // filter is not evidence that any individual or external share has access.
    const targetIds = new Set(targets.map((t) => t.id));
    const targetRoles: Record<string, string[]> = {};
    const tablesInProfile = profile.model.tables;
    for (const table of tablesInProfile) {
      const roles = ['Eigentümer', 'Team', 'Leser'].filter((role) =>
        readableChain(table, tablesInProfile, role),
      );
      for (const field of table.fields) {
        const id = 'profile:' + table.id + ':' + field.id;
        if (targetIds.has(id))
          targetRoles[id] = roles.filter((role) => fieldVisible(field, role));
      }
    }
    const editable =
      ['Team', 'Eigentümer'].includes(profile.role) && !profile.model.sample;
    const preparation = {
      field:
        editable &&
        canChooseMapping(d, rights, profile.model.sample) &&
        readable.some((t) => t.id.startsWith('profile:')),
      agent:
        editable &&
        d.kind !== 'automation' &&
        (!rights || permittedPreview(d, rights.value)),
    };
    const context = mutationDigest([
      'developer-v1',
      preparation,
      scope.proof,
      agents,
      transfers,
      folderChoice,
      readable,
      sources,
      targets,
      targetRoles,
    ]);
    const schema = await authorizedCatalog(input, scope, context);
    return {
      context,
      agents,
      transfers,
      folderChoice,
      readable,
      sources,
      targets,
      targetRoles,
      schema,
      preparation,
      mandateId: binding ? String(binding.scope) : 'personal:' + actor.id,
      profileRevision: profile.revision,
      profileName: profile.model.info.name,
      referenceCount: references.refs.length,
      unresolved: references.issues.length,
    };
  });
  await check(db.query());
  return result;
}
