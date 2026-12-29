export type DocumentSkill = 'invoice' | 'order' | 'none';

type Mode = 'guided' | 'native' | 'selection' | 'reference' | 'locked';
type Control =
  | 'profile'
  | 'kind'
  | 'documentSkill'
  | 'rules'
  | 'countryReview'
  | 'recipe'
  | 'recipeGroups'
  | 'recipePrompts'
  | 'recipeSources'
  | 'recipeValues'
  | 'steps';
type Operation =
  | 'selectOwnedProfile'
  | 'nameNewProfile'
  | 'selectFlowKind'
  | 'selectDocumentSkill'
  | 'selectCurrentRuleIds'
  | 'reviewCountryNarrowing'
  | 'chooseTemplate'
  | 'editDraft'
  | 'readNativeDefinition'
  | 'addressSavedStep';
type Requirement =
  | 'newDraft'
  | 'newProfile'
  | 'currentProfile'
  | 'currentAttachmentGrant'
  | 'archiveGoal'
  | 'matchingFlowKind'
  | 'currentRuleStamp'
  | 'nonCustomerRules'
  | 'currentCompanyFieldGrant'
  | 'narrowingOnly'
  | 'countryReviewProof'
  | 'explicitRecipientReview'
  | 'currentSourceAccess'
  | 'currentSourceVersion'
  | 'currentStepId'
  | 'nativeTemplateValidation';

type Capability = {
  control: Control;
  mode: Mode;
  operations: readonly Operation[];
  requirements: readonly Requirement[];
  exposure: 'descriptor' | 'choiceIds' | 'baseReference';
};

// These are bindings to existing native controls. Neither an entry nor a
// choice is an authorization to mutate a profile, execute a flow, or release it.
const recipe = {
  control: 'recipe',
  mode: 'native',
  operations: ['chooseTemplate'],
  requirements: ['currentProfile', 'nativeTemplateValidation'],
  exposure: 'descriptor',
} as const satisfies Capability;
const recipeGroup = {
  ...recipe,
  control: 'recipeGroups',
  operations: ['editDraft'],
  requirements: [
    'currentProfile',
    'nativeTemplateValidation',
    'explicitRecipientReview',
  ],
} as const satisfies Capability;
const recipeSource = {
  ...recipe,
  control: 'recipeSources',
  operations: ['editDraft'],
  requirements: [
    'currentProfile',
    'currentSourceAccess',
    'currentSourceVersion',
  ],
} as const satisfies Capability;
const recipeSourceIdentity = {
  ...recipeSource,
  mode: 'reference',
  operations: ['readNativeDefinition'],
} as const satisfies Capability;

const draftIdentity = {
  mode: 'selection',
  requirements: ['newDraft'],
  exposure: 'descriptor',
} as const;

const fields = {
  profileId: {
    ...draftIdentity,
    control: 'profile',
    operations: ['selectOwnedProfile'],
    requirements: ['newDraft', 'currentProfile'],
  },
  profileName: {
    ...draftIdentity,
    control: 'profile',
    operations: ['nameNewProfile'],
    requirements: ['newDraft', 'newProfile'],
  },
  kind: { ...draftIdentity, control: 'kind', operations: ['selectFlowKind'] },
  documentSkill: {
    mode: 'guided',
    control: 'documentSkill',
    operations: ['selectDocumentSkill'],
    requirements: ['archiveGoal', 'currentAttachmentGrant', 'matchingFlowKind'],
    exposure: 'choiceIds',
  },
  ruleIds: {
    mode: 'selection',
    control: 'rules',
    operations: ['selectCurrentRuleIds'],
    requirements: ['currentProfile', 'currentRuleStamp', 'nonCustomerRules'],
    exposure: 'descriptor',
  },
  'sourceSettings.companyCountries': {
    mode: 'native',
    control: 'countryReview',
    operations: ['reviewCountryNarrowing'],
    requirements: [
      'currentCompanyFieldGrant',
      'narrowingOnly',
      'countryReviewProof',
    ],
    exposure: 'descriptor',
  },
  'steps[].id': {
    mode: 'reference',
    control: 'steps',
    operations: ['addressSavedStep'],
    requirements: ['currentStepId'],
    exposure: 'baseReference',
  },
  'recipe.id': recipe,
  'recipe.groups[].name': recipeGroup,
  'recipe.groups[].members': recipeGroup,
  'recipe.groups[].shared': recipeGroup,
  'recipe.prompts': {
    ...recipe,
    control: 'recipePrompts',
    operations: ['editDraft'],
  },
  'recipe.sources[].id': recipeSourceIdentity,
  'recipe.sources[].name': recipeSource,
  'recipe.sources[].text': recipeSource,
  'recipe.sources[].read': recipeSource,
  'recipe.sources[].version': recipeSourceIdentity,
  'recipe.values': {
    ...recipe,
    control: 'recipeValues',
    operations: ['editDraft'],
  },
} as const satisfies Record<string, Capability>;

export type NativeSelection =
  | 'profile'
  | 'kind'
  | 'rule'
  | 'step'
  | 'template'
  | 'addressGroup'
  | 'promptVersion'
  | 'recipeSource'
  | 'recipeField';

export type NativeFlowTarget = {
  surface: 'flow' | 'recipe' | 'countryReview';
  section: string;
  control: string;
  selection?: NativeSelection;
};

// Resolve to the existing native panel and its local control. These values
// are semantic navigation keys. They are never routes, selectors or mutations.
const targets = {
  profileId: {
    surface: 'flow',
    section: 'identity',
    control: 'profileChoice',
    selection: 'profile',
  },
  profileName: {
    surface: 'flow',
    section: 'identity',
    control: 'flow-profile',
  },
  kind: {
    surface: 'flow',
    section: 'identity',
    control: 'kind',
    selection: 'kind',
  },
  ruleIds: {
    surface: 'flow',
    section: 'instructions',
    control: 'office-flow-rules',
    selection: 'rule',
  },
  'sourceSettings.companyCountries': {
    surface: 'countryReview',
    section: 'source',
    control: 'countrySelection',
  },
  'steps[].id': {
    surface: 'flow',
    section: 'steps',
    control: 'step',
    selection: 'step',
  },
  'recipe.id': {
    surface: 'recipe',
    section: 'templates',
    control: 'create',
    selection: 'template',
  },
  'recipe.groups[].name': {
    surface: 'recipe',
    section: 'senders',
    control: 'editGroup',
    selection: 'addressGroup',
  },
  'recipe.groups[].members': {
    surface: 'recipe',
    section: 'senders',
    control: 'contactsOpen',
    selection: 'addressGroup',
  },
  'recipe.groups[].shared': {
    surface: 'recipe',
    section: 'senders',
    control: 'shareGroup',
    selection: 'addressGroup',
  },
  'recipe.prompts': {
    surface: 'recipe',
    section: 'prompt',
    control: 'version',
    selection: 'promptVersion',
  },
  'recipe.sources[].id': {
    surface: 'recipe',
    section: 'knowledgeText',
    control: 'source',
    selection: 'recipeSource',
  },
  'recipe.sources[].name': {
    surface: 'recipe',
    section: 'knowledgeText',
    control: 'replace',
    selection: 'recipeSource',
  },
  'recipe.sources[].text': {
    surface: 'recipe',
    section: 'knowledgeText',
    control: 'replace',
    selection: 'recipeSource',
  },
  'recipe.sources[].read': {
    surface: 'recipe',
    section: 'knowledgeText',
    control: 'knowledgeAccess',
    selection: 'recipeSource',
  },
  'recipe.sources[].version': {
    surface: 'recipe',
    section: 'knowledgeText',
    control: 'source',
    selection: 'recipeSource',
  },
  'recipe.values': {
    surface: 'recipe',
    section: 'fields',
    control: 'field',
    selection: 'recipeField',
  },
} as const satisfies Record<
  Exclude<keyof typeof fields, 'documentSkill'>,
  NativeFlowTarget
>;

type NativeEligibility = {
  countryReview?: boolean;
  recipe?: boolean;
  recipeGroups?: boolean;
  recipePrompts?: boolean;
  recipeSources?: boolean;
  newProfile?: boolean;
  steps?: boolean;
};

function nativeTarget(
  path: keyof typeof fields,
  saved: boolean,
  enabled: NativeEligibility,
): NativeFlowTarget | undefined {
  if (path === 'documentSkill') return;
  if (path === 'profileName' && !enabled.newProfile) return;
  if (path === 'sourceSettings.companyCountries' && !enabled.countryReview)
    return;
  if (path === 'steps[].id' && !enabled.steps) return;
  if (path === 'recipe.id' && saved) return;
  if (path === 'recipe.values' && !enabled.recipe) return;
  if (path.startsWith('recipe.groups[]') && !enabled.recipeGroups) return;
  if (path === 'recipe.prompts' && !enabled.recipePrompts) return;
  if (path.startsWith('recipe.sources[]') && !enabled.recipeSources) return;
  return targets[path];
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value))
    return value as Record<string, unknown>;
}

export type NativeFlowSubject = {
  flowId: string;
  expectedRevision: number;
  definition: { kind: string; profileId: string };
};
export type NativeFlowRequest = {
  path: string;
  context: string;
  selectionId?: string;
  selectionVersion?: number;
};
export type NativeFlowChoices = Partial<
  Record<NativeSelection, readonly (string | { id: string; version: number })[]>
>;

// The caller obtains optional row choices from the active native editor, never
// from generated text or a stored label. Omitting a selection opens its panel.
export function resolveOfficeNativeTarget(
  raw: unknown,
  subject: NativeFlowSubject,
  request: NativeFlowRequest,
  choices: NativeFlowChoices = {},
) {
  const meta = record(record(raw)?.['x-office-flow']);
  const scope = record(meta?.subject);
  if (
    meta?.version !== 1 ||
    scope?.flowId !== subject.flowId ||
    scope.expectedRevision !== subject.expectedRevision ||
    scope.kind !== subject.definition.kind ||
    scope.profileId !== subject.definition.profileId ||
    !request.context ||
    record(meta.choices)?.context !== request.context ||
    !Array.isArray(meta.capabilities) ||
    !Object.hasOwn(targets, request.path)
  )
    return;
  const path = request.path as keyof typeof targets;
  if (
    subject.expectedRevision > 0 &&
    (path === 'profileId' || path === 'profileName' || path === 'kind')
  )
    return;
  const canonical: NativeFlowTarget = targets[path];
  const matches = meta.capabilities
    .map(record)
    .filter((entry) => entry?.path === path);
  if (matches.length !== 1) return;
  const entry = matches[0];
  const described = record(entry?.target);
  if (
    entry?.id !== 'office.flow.' + path ||
    entry.mode !== fields[path].mode ||
    entry.control !== fields[path].control ||
    !described ||
    described.surface !== canonical.surface ||
    described.section !== canonical.section ||
    described.control !== canonical.control ||
    described.selection !== canonical.selection
  )
    return;
  if (
    request.selectionVersion !== undefined &&
    (!Number.isSafeInteger(request.selectionVersion) ||
      request.selectionVersion < 1 ||
      request.selectionId === undefined)
  )
    return;
  if (request.selectionId !== undefined) {
    const selection = canonical.selection;
    if (
      !selection ||
      !request.selectionId ||
      request.selectionId.length > 256 ||
      (selection === 'recipeSource' && request.selectionVersion === undefined)
    )
      return;
    const ids =
      selection === 'step'
        ? Array.isArray(meta.steps)
          ? meta.steps.map((item) => record(item)?.id)
          : []
        : (choices[selection] ?? []);
    if (
      ids.filter((item) => {
        const choice = record(item);
        return (
          (choice?.id ?? item) === request.selectionId &&
          choice?.version === request.selectionVersion
        );
      }).length !== 1
    )
      return;
  }
  return {
    path,
    target: { ...canonical },
    selectionId: request.selectionId,
    selectionVersion: request.selectionVersion,
  };
}

export function officeFlowCapabilities(
  saved: boolean,
  documentSkills: readonly DocumentSkill[],
  enabled: NativeEligibility = {},
) {
  return (Object.keys(fields) as (keyof typeof fields)[]).map((path) => {
    const capability = fields[path];
    const locked =
      (saved &&
        (path === 'profileId' || path === 'profileName' || path === 'kind')) ||
      (path === 'documentSkill' && !documentSkills.length);
    const mode: Mode = locked ? 'locked' : capability.mode;
    const target = locked ? undefined : nativeTarget(path, saved, enabled);
    return {
      id: 'office.flow.' + path,
      path,
      ...capability,
      mode,
      operations: locked ? [] : capability.operations,
      ...(target && { target: { ...target } }),
      ...(path === 'documentSkill' && { choices: documentSkills }),
    };
  });
}
