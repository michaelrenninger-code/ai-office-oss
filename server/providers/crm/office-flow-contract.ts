import { editableCheckSettings } from './office-check-contract.js';
import { sourceDefaults } from './office-flow-defaults.js';
import { z } from 'zod';
import type { outputSettings, flowDefinition } from './office-flows.js';
import type { OfficeTable } from './office-audit.js';
import { transferAgentField } from './office-editor-check.js';
import {
  officeFlowCapabilities,
  type DocumentSkill,
} from './office-b-capabilities.js';
import { permittedPreview } from './office-grants.js';
import { sourceSettings } from './office-source.js';
import {
  officeStep,
  officeStepDefaults,
  officeStepTypes,
  validSequence,
} from './office-steps.js';
import type { flowChanges } from './office-flow-proposal.js';

type Definition = z.infer<typeof flowDefinition>;
type Step = z.infer<typeof officeStep>;
type ChangeSchema = typeof flowChanges;
type JsonSchema = z.core.JSONSchema.BaseSchema;

const defaultSource = sourceSettings.parse(sourceDefaults);

// This describes when the existing fields have a business effect. The field
// shapes, limits, and enum values come directly from their Zod definitions.
const agentStep = { stepType: officeStep.shape.type.enum.Agent };
const waitStep = { stepType: officeStep.shape.type.enum.Warten };
const decisionStep = { stepType: officeStep.shape.type.enum.Entscheidung };
const stepConditions = {
  resultRules: agentStep,
  agent: agentStep,
  skills: agentStep,
  model: agentStep,
  action: agentStep,
  pdf: agentStep,
  rule: decisionStep,
  yes: decisionStep,
  no: decisionStep,
  many: {
    ...decisionStep,
    rule: officeStep.shape.rule.enum['Eindeutiger Treffer'],
  },
  unknown: decisionStep,
  days: waitStep,
  stop: waitStep,
  after: waitStep,
} satisfies Partial<
  Record<keyof Step, { stepType: Step['type']; rule?: Step['rule'] }>
>;

export function stepChangeApplies(step: Step, field: string) {
  const condition = (
    stepConditions as Record<
      string,
      { stepType: Step['type']; rule?: Step['rule'] }
    >
  )[field];
  return (
    !condition ||
    (condition.stepType === step.type &&
      (!condition.rule || condition.rule === step.rule))
  );
}

const sourceConditions = {
  fileSource: { event: 'Datei' },
  trigger: { startUsesEvent: true },
  before: { event: 'CRM-Änderung' },
  after: { event: 'CRM-Änderung' },
  time: { event: 'Zeitplan' },
  repeat: { event: 'Zeitplan' },
  wait: { event: 'Antwort fehlt' },
  offerMinimumCents: {
    kind: 'automation',
    start: 'event',
    event: 'Antwort fehlt',
    goal: 'O5',
  },
  parts: { mailInput: true },
  akLabel: { manualStart: true },
  akView: { manualStart: true },
  akChat: { manualStart: true },
  depth: { supplementalContext: true },
} satisfies Partial<Record<keyof z.infer<typeof sourceSettings>, object>>;

const goalConditions = {
  format: 'O1',
  write: 'O2',
  file: 'O3',
  folder: 'O3',
  communication: 'O4',
  recipient: 'O4',
  task: 'O5',
  owner: 'O5',
  transfer: 'O6',
  subset: 'O6',
  payload: 'O6',
} satisfies Record<
  Exclude<keyof z.infer<typeof outputSettings>, 'transferSlot' | 'review'>,
  Definition['goals'][number]
>;

export const mappingSource = 'mapping.sourceId';
export const mappingTarget = 'mapping.targetId';
export function canChooseMapping(
  definition: Definition,
  rights: { value: unknown } | undefined,
  sample?: string,
) {
  if (definition.sourceSettings?.companyCountries) return false;
  return rights
    ? permittedPreview(
        {
          ...definition,
          goals: ['O2'],
          mapping: [{ source: '', table: '', field: '' }],
          sourceSettings: undefined,
          event: '',
          instructions: '',
          steps: undefined,
          recipe: undefined,
          documentSkill: undefined,
        },
        rights.value,
      )
    : !sample;
}

export const proposalChoiceQuery = z.object({
  sourceFor: z
    .union([
      z.literal('sourceSettings.readTables'),
      z.literal(mappingSource),
      z.literal(mappingTarget),
      z.literal('agent'),
      z.literal('reviewAgents'),
      z.literal(transferAgentField),
      z.string().regex(/^steps\.[0-9a-f-]{36}\.agent$/i),
    ])
    .default('sourceSettings.readTables'),
  q: z.string().trim().max(200).default(''),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ChoiceQuery = z.infer<typeof proposalChoiceQuery>;
export type FlowChoice = { id: string; label: string };

export function choicePage(options: FlowChoice[], query: ChoiceQuery) {
  const search = query.q.normalize('NFKC').toLowerCase();
  const matches = options
    .filter(
      ({ id, label }) =>
        id.toLowerCase() === search ||
        label.normalize('NFKC').toLowerCase().includes(search),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const exact = matches.find(({ id }) => id.toLowerCase() === search);
  const list = exact ? [exact] : matches;
  const end = query.offset + query.limit;
  return {
    sources: list.slice(query.offset, end),
    nextOffset: end < list.length && end <= 10000 ? end : null,
  };
}

export function tableChoices(tables: OfficeTable[], definition: Definition) {
  const countryReview = definition.sourceSettings?.companyCountries;
  return tables.flatMap((table) => {
    const id = table.id ?? 'crm:' + table.name;
    if (!table.read.length || id.startsWith('proof:')) return [];
    if (
      countryReview &&
      (table.entity !== 'companies' || !table.read.includes('country'))
    )
      return [];
    return [{ id, label: table.name }];
  });
}

export function canChooseTables(
  definition: Definition,
  rights: { value: unknown } | undefined,
  sample: string | undefined,
) {
  if (!rights) return !sample;
  return permittedPreview(
    {
      ...definition,
      goals: ['O1'],
      mapping: [],
      sourceSettings: {
        ...(definition.sourceSettings ?? defaultSource),
        origin: 'Tabelle',
        readTables: ['probe'],
      },
      instructions: '',
      event: '',
      steps: undefined,
      recipe: undefined,
      documentSkill: undefined,
    },
    rights.value,
  );
}

// Use the native editor's kind/goal restriction and the existing profile
// action check. Callers handling a patch must pass its final candidate.
export function flowDocumentSkillChoices(
  definition: Definition,
  rights: { value: unknown } | undefined,
  sample: string | undefined,
): readonly DocumentSkill[] {
  if (definition.kind === 'chat' || !definition.goals.includes('O3')) return [];
  const skill = definition.kind === 'automation' ? 'invoice' : 'order';
  return (
    rights
      ? permittedPreview({ ...definition, documentSkill: skill }, rights.value)
      : !sample
  )
    ? definition.documentSkill
      ? [skill, 'none']
      : [skill]
    : [];
}

function annotateFields(
  schema: JsonSchema,
  path: string,
  conditions: Record<string, object> = {},
) {
  // Clearing an optional discriminated union wraps it in an additional
  // nullable union. Preserve the same stable identifiers at each depth.
  for (const branch of schema.oneOf ?? schema.anyOf ?? [])
    annotateFields(branch, path, conditions);
  if (
    schema.items &&
    typeof schema.items === 'object' &&
    !Array.isArray(schema.items)
  )
    annotateFields(schema.items, path + '[]');
  for (const [key, property] of Object.entries(schema.properties ?? {})) {
    if (typeof property === 'boolean') continue;
    const field = path ? path + '.' + key : key;
    property['x-id'] = 'office.flow.' + field;
    property['x-patchDefault'] = 'retain-base';
    if (conditions[key]) property['x-appliesWhen'] = conditions[key];
    annotateFields(property, field);
  }
}

const propertiesOf = (schema: JsonSchema) =>
  schema.properties as Record<string, JsonSchema>;

export function describeFlowChanges(
  changes: ChangeSchema,
  base: Definition,
  subject: {
    flowId: string;
    expectedRevision: number;
    profileRevision: number;
    role: string;
  },
  rights: { value: unknown } | undefined,
  sample: string | undefined,
  query: ChoiceQuery,
  nextOffset: number | null,
  mappingTargets: string[],
  removableMappingTargets: string[],
  choiceContext: string,
  native: { companyCountryReadable?: boolean } = {},
) {
  const schema = z.toJSONSchema(changes, { io: 'input' });
  const fields = propertiesOf(schema);
  // Only an existing, readable binding may offer changes. Its semantic ID
  // and contract version never enter the writable schema.
  if (
    !subject.expectedRevision ||
    !editableCheckSettings(base.businessCheck) ||
    !rights ||
    !permittedPreview(base, rights.value)
  )
    delete fields.checkSettings;
  const allows = (probe: Partial<Definition>) =>
    rights ? permittedPreview({ ...base, ...probe }, rights.value) : !sample;
  const clean = {
    goals: ['O1'] satisfies Definition['goals'],
    mapping: [],
    sourceSettings: undefined,
    recipe: undefined,
    steps: undefined,
    documentSkill: undefined,
    event: '',
    instructions: '',
  };
  const canMap = canChooseMapping(base, rights, sample);
  const goals = fields.goals.items as JsonSchema;
  goals.enum = goals.enum?.filter(
    (goal) =>
      (goal !== 'O2' || canMap) &&
      (!base.sourceSettings?.companyCountries || goal === 'O1') &&
      allows({ ...clean, goals: [goal as Definition['goals'][number]] }),
  );
  if (base.mapping.length) fields.goals['x-requiredMember'] = 'O2';
  const hasGoals =
    !!goals.enum?.length && (!base.mapping.length || goals.enum.includes('O2'));
  if (!hasGoals) fields.goals.items = false;
  fields.start.enum = fields.start.enum?.filter(
    (start) =>
      (base.kind === 'chat') === (start === 'dialog') &&
      (!base.sourceSettings?.companyCountries ||
        start === 'manual' ||
        start === 'dialog'),
  );
  const documentSkills = fields.documentSkill
    ? flowDocumentSkillChoices(base, rights, sample)
    : [];
  if (fields.documentSkill) {
    if (documentSkills.length) fields.documentSkill.enum = [...documentSkills];
    else fields.documentSkill.not = {};
  }
  annotateFields(schema, '', {
    documentSkill: { goal: 'O3' },
    agent: { legacyAgentBinding: true },
    event: { startUsesEvent: true },
  });
  const source = propertiesOf(fields.sourceSettings);
  const output = propertiesOf(fields.outputSettings);
  annotateFields(fields.sourceSettings, 'sourceSettings', sourceConditions);
  annotateFields(
    fields.outputSettings,
    'outputSettings',
    Object.fromEntries(
      Object.entries(goalConditions).map(([field, goal]) => [field, { goal }]),
    ),
  );
  source.readTables['x-reference'] = {
    types: ['crm-table', 'profile-table'],
    query: 'sourceSettings.readTables',
    wireValue: 'id',
  };
  const messageParts = source.parts.items as JsonSchema;
  messageParts.enum = messageParts.enum?.filter((part) =>
    allows({
      ...clean,
      sourceSettings: {
        ...(base.sourceSettings ?? defaultSource),
        origin: 'E-Mail',
        readTables: [],
        parts: [
          part as NonNullable<Definition['sourceSettings']>['parts'][number],
        ],
      },
    }),
  );
  if (!messageParts.enum?.length) source.parts.items = false;
  source.wait['x-unit'] = 'day';
  source.offerMinimumCents['x-unit'] = 'EUR-cent';
  if (base.sourceSettings?.offerMinimumCents !== undefined)
    source.offerMinimumCents['x-clearsOn'] = null;
  else
    source.offerMinimumCents.anyOf = source.offerMinimumCents.anyOf?.filter(
      (variant) => variant.type !== 'null',
    );
  source.time['x-unit'] = 'local-HH:mm';
  // The flow editor has no interval field. Custom intervals belong to the
  // recipe editor; retained flow revisions still use the existing read schema.
  source.repeat.enum = source.repeat.enum?.filter(
    (repeat) => repeat !== 'Eigenes Intervall',
  );
  source.trigger['x-reference'] = {
    types: ['synthetic-trigger-fact'],
    scope: 'simulation',
  };
  source.trigger['x-mustMatch'] = 'event';
  if (base.sourceSettings?.trigger) source.trigger['x-clearsOn'] = null;
  else
    source.trigger.anyOf = source.trigger.anyOf?.filter(
      (variant) => variant.type !== 'null',
    );
  source.filter['x-excludes'] = { containsValueOf: 'sourceSettings.except' };
  source.after['x-excludes'] = { sameNonemptyValueAs: 'sourceSettings.before' };
  for (const field of [source.akLabel, source.akView, source.akChat]) {
    field['x-effect'] = 'manual-action-presentation';
  }
  fields.event['x-emptyWhen'] = { startUsesEvent: false };
  fields.event['x-requiredWhen'] = { startUsesEvent: true };
  const agentReference = {
    types: ['profile-agent'],
    wireValue: 'id',
    match: 'exact-unique',
  };
  fields.agent['x-reference'] = {
    ...agentReference,
    query: 'agent',
    persistedAs: 'agentSlot',
  };
  output.transfer['x-reference'] = {
    ...agentReference,
    query: transferAgentField,
    persistedAs: 'outputSettings.transferSlot',
    excludes: ['participating-agents'],
  };
  const item = fields.steps.items as JsonSchema;
  annotateFields(item, 'steps[]');
  const step = propertiesOf(item);
  step.id['x-reference'] = { types: ['step'], scope: 'base-revision' };
  if (base.steps?.length) step.id.enum = base.steps.map(({ id }) => id);
  const insertItem = fields.addSteps.items as JsonSchema;
  annotateFields(insertItem, 'addSteps[]');
  const insert = propertiesOf(insertItem);
  insert.id['x-effect'] = 'allocate-step-uuid';
  insert.beforeId['x-reference'] = { types: ['step'], scope: 'base-revision' };
  insert.beforeId['x-patchDefault'] = 'append';
  if (base.steps?.length) insert.beforeId.enum = base.steps.map(({ id }) => id);
  else insert.beforeId.not = {};
  fields.addSteps['x-effect'] = 'insert-steps-before-anchor-in-request-order';
  fields.addSteps['x-limitTotal'] = 50;
  if ((base.steps?.length ?? 0) >= 50) fields.addSteps.items = false;

  const baseSteps = base.steps ?? [];
  const stepIds = baseSteps.map(({ id }) => id);
  const movableIds =
    subject.expectedRevision && baseSteps.length > 2
      ? baseSteps
          .filter(({ type }) => type !== 'Zielaktion')
          .map(({ id }) => id)
      : [];
  const removableIds = subject.expectedRevision
    ? baseSteps
        .filter((step) =>
          validSequence(
            base.kind,
            baseSteps.filter(({ id }) => id !== step.id),
          ),
        )
        .map(({ id }) => id)
    : [];
  const move = fields.moveSteps.items as JsonSchema;
  annotateFields(move, 'moveSteps[]');
  const moveFields = propertiesOf(move);
  for (const [field, ids] of [
    [moveFields.id, movableIds],
    [moveFields.beforeId, stepIds],
  ] as const) {
    field.enum = ids;
    field['x-reference'] = { types: ['step'], scope: 'base-revision' };
  }
  fields.moveSteps['x-effect'] =
    'move-existing-steps-before-anchor-in-request-order';
  fields.removeSteps['x-effect'] = 'remove-existing-steps';
  fields.removeSteps.items = removableIds.length
    ? { ...(fields.removeSteps.items as JsonSchema), enum: removableIds }
    : false;
  if (!movableIds.length) fields.moveSteps.items = false;

  const defaults = officeStepDefaults();
  const sampleStep: Step = {
    ...defaults,
    id: subject.flowId,
    type: 'Regel',
    instruction: 'probe',
  };
  for (const [path, shape] of [
    ['steps', step.changes],
    ['addSteps', insert.changes],
  ] as const) {
    annotateFields(shape, path + '[].changes', stepConditions);
    const stepFields = propertiesOf(shape);
    stepFields.type.enum = officeStepTypes(base.kind);
    stepFields.type['x-effect'] =
      path === 'steps'
        ? 'change-type-retain-id-instruction-scope'
        : 'set-step-type';
    for (const [key, value] of Object.entries(defaults)) {
      if (key !== 'agent') stepFields[key]['x-stepDefault'] = value;
    }
    const scope = stepFields.scope.items as JsonSchema;
    scope.enum = scope.enum?.filter((part) =>
      allows({
        ...clean,
        steps: [{ ...sampleStep, scope: [part as Step['scope'][number]] }],
      }),
    );
    if (!scope.enum?.length) stepFields.scope.items = false;
    if (!allows({ ...clean, steps: [{ ...sampleStep, pdf: true }] }))
      stepFields.pdf.const = false;
    stepFields.days['x-unit'] = 'day';
    stepFields.agent['x-reference'] = {
      ...agentReference,
      query: 'steps.<id>.agent',
      persistedAs: 'steps[].agentSlot',
    };
    stepFields.agent['x-requiredWhen'] = {
      stepType: 'Agent',
      addsOrChangesType: true,
    };
  }
  const mapping = fields.mapping.items as JsonSchema;
  annotateFields(mapping, 'mapping[]');
  fields.mapping['x-appliesWhen'] = { goal: 'O2' };
  fields.mapping['x-effect'] = 'propose-field-mapping';
  fields.mapping['x-requiredWhen'] = { addsGoal: 'O2' };
  fields.mapping['x-preservesExistingGoals'] = base.goals.some(
    (goal) => goal !== 'O1',
  );
  if (!canMap) fields.mapping.items = false;
  const mappingFields = propertiesOf(mapping);
  mappingFields.previousTargetId['x-reference'] = {
    types: ['mapped-target-field'],
    scope: 'base-revision',
    wireValue: 'id',
  };
  if (mappingTargets.length)
    mappingFields.previousTargetId.enum = mappingTargets;
  else mappingFields.previousTargetId.not = {};
  for (const [field, query] of [
    [mappingFields.sourceId, mappingSource],
    [mappingFields.targetId, mappingTarget],
  ] as const) {
    field['x-reference'] = {
      types: ['crm-field', 'profile-field'],
      query,
      wireValue: 'id',
    };
    field['x-requiredWhen'] = { previousTargetId: 'absent' };
  }

  const removableMappings =
    subject.expectedRevision && canMap && base.mapping.length > 1
      ? removableMappingTargets
      : [];
  fields.removeMappings['x-effect'] = 'remove-existing-field-mappings';
  fields.removeMappings.items = removableMappings.length
    ? {
        ...(fields.removeMappings.items as JsonSchema),
        enum: removableMappings,
        'x-reference': {
          types: ['mapped-target-field'],
          scope: 'base-revision',
        },
      }
    : false;
  if (removableMappings.length)
    fields.removeMappings.maxItems = Math.min(
      removableMappings.length,
      base.mapping.length - 1,
    );

  const profileGrant = z
    .object({
      'Rolle der Testperson': z.enum(['Leser', 'Team', 'Eigentümer']),
      'Aktionen je Profil': z.string(),
    })
    .safeParse(rights?.value).data;
  const actions = new Set(profileGrant?.['Aktionen je Profil'].split(/,\s*/));
  const nativeCan = (action: string) =>
    rights ? actions.has(action) : !sample;
  const recipe = !!base.recipe;
  const saved = subject.expectedRevision > 0;
  const setup = base.sourceSettings;
  const countryReview =
    native.companyCountryReadable === true &&
    saved &&
    profileGrant?.['Rolle der Testperson'] !== 'Leser' &&
    actions.has('Freigeben') &&
    !!rights &&
    permittedPreview(base, rights.value) &&
    ['manual', 'dialog'].includes(base.start) &&
    base.goals.length === 1 &&
    base.goals[0] === 'O1' &&
    !!setup &&
    setup.readTables.length === 1 &&
    setup.readTables[0] === 'crm:crmCompanies' &&
    ['Kunde', 'Tabelle', 'Bericht'].includes(setup.origin) &&
    setup.view !== 'Aktueller Verlauf' &&
    !setup.filter &&
    !setup.except &&
    setup.conditions.every((condition) => condition === 'Profil passt') &&
    (setup.companyCountries?.length ?? 2) > 1;
  const canListTables = canChooseTables(base, rights, sample);
  // A retained goal does not restore withdrawn access to its child controls.
  const excludedOutputs = Object.entries(goalConditions).flatMap(
    ([key, goal]) => {
      if (hasGoals && goals.enum?.includes(goal)) return [];
      output[key].not = {};
      return ['outputSettings.' + key];
    },
  );
  const canReviewOutputs =
    hasGoals && base.goals.some((goal) => goals.enum?.includes(goal));
  if (!canReviewOutputs) output.review.not = {};
  const unavailable = [
    ...excludedOutputs,
    ...(!fields.checkSettings ? ['businessCheck.requireReleaseDate'] : []),
    ...(!canReviewOutputs ? ['outputSettings.review'] : []),
    ...(!canMap ? ['mapping', mappingSource, mappingTarget] : []),
    ...(!canListTables ? ['sourceSettings.readTables'] : []),
    ...(!base.steps?.length ? ['steps'] : []),
    ...(!movableIds.length ? ['moveSteps'] : []),
    ...(!removableIds.length ? ['removeSteps'] : []),
    ...(!removableMappings.length ? ['removeMappings'] : []),
    ...((base.steps?.length ?? 0) >= 50 ? ['addSteps'] : []),
    ...(base.steps?.some(({ type }) => type === agentStep.stepType)
      ? ['agent']
      : []),
    ...(fields.documentSkill && !documentSkills.length
      ? ['documentSkill']
      : []),
    ...(!hasGoals ? ['goals'] : []),
  ];
  // Retain the compatible changes JSON Schema. This extension supplies its
  // contextual slice, including actual step identities for this base only.
  return {
    ...schema,
    'x-office-flow': {
      version: 1,
      operationId: subject.expectedRevision
        ? 'office.flow.revise'
        : 'office.flow.create',
      effect: 'prepare-private-inactive-draft',
      subject: { ...subject, kind: base.kind, profileId: base.profileId },
      operations: {
        readChoices: 'review',
        propose: 'review',
        check: 'synthetic-preview',
        save: 'personal-confirmation-with-proof',
        release: 'unavailable',
        execute: 'unavailable',
      },
      unavailable,
      capabilities: officeFlowCapabilities(saved, documentSkills, {
        countryReview,
        newProfile: !saved && subject.profileRevision === 0,
        steps: !!base.steps?.length,
        recipe,
        recipeGroups:
          recipe &&
          base.kind !== 'chat' &&
          base.recipe?.values.startKind === 'E-Mail' &&
          nativeCan('Mailtext'),
        recipePrompts: recipe && base.kind !== 'automation',
        recipeSources:
          recipe && base.kind !== 'automation' && nativeCan('Wissen'),
      }),
      steps:
        base.steps?.map(({ id, type, rule }) => ({
          id,
          type,
          ...(type === decisionStep.stepType && { rule }),
        })) ?? [],
      exclusions: {
        serverManaged: [
          'businessCheck.id',
          'businessCheck.version',
          'agentSlot',
          'steps[].agentSlot',
          'outputSettings.transferSlot',
          'agentStamp',
          'knowledgeStamp',
          'ruleStamp',
        ],
        manualOnly: [
          'profileId',
          'profileName',
          'kind',
          'recipe',
          'mapping.proof-bound-source',
          'ruleIds',
          'sourceSettings.companyCountries',
          'steps[].id',
        ],
        structural: {
          lastMapping: 'manual-editor-write-goal-must-change',
          requiredStep: 'flow-kind-and-final-action-must-remain-valid',
        },
        goals: {
          O2: 'requires-compatible-readable-source-and-writable-target',
          O6: 'requires-distinct-agent-and-payload',
        },
      },
      choices: {
        field: query.sourceFor,
        q: query.q,
        offset: query.offset,
        limit: query.limit,
        nextOffset,
        context: choiceContext,
      },
    },
  };
}
