import { officeStepDefaults } from '../../../server/providers/crm/office-steps.js';
import type { Definition, FlowProposalInput, Version } from './office-draft.js';

import type { mappingOptions } from './office-mapping-options.js';

type Changes = NonNullable<FlowProposalInput['changes']>;
type StepChange = NonNullable<Changes['steps']>[number];
type StepAddition = NonNullable<Changes['addSteps']>[number];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (!record(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, comparable(value[key])]),
  );
}

function same(before: unknown, after: unknown) {
  return (
    JSON.stringify(comparable(before)) === JSON.stringify(comparable(after))
  );
}

function patch<T extends object>(
  before: Partial<T> | undefined,
  after: T,
): Partial<T> {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) =>
        value !== undefined && !same(before?.[key as keyof T], value),
    ),
  ) as Partial<T>;
}

function fields({
  name,
  isTemplate,
  moduleKey,
  agent,
  instructions,
  documentSkill,
  start,
  event,
  goals,
}: Definition) {
  return {
    name,
    isTemplate,
    moduleKey,
    agent,
    instructions,
    documentSkill,
    start,
    event,
    goals,
  };
}

function editableSource({
  companyCountries: _countries,
  ...source
}: NonNullable<Definition['sourceSettings']>) {
  return source;
}

function editableStep({
  id: _id,
  agentSlot: _agentSlot,
  ...step
}: NonNullable<Definition['steps']>[number]) {
  return step;
}

function editableOutput({
  transferSlot: _transferSlot,
  ...output
}: NonNullable<Definition['outputSettings']>) {
  return output;
}

export function reviewedFlowChanges(
  before: Definition,
  after: Definition,
): FlowProposalInput['changes'] {
  const changes = patch(fields(before), fields(after)) as Changes;
  if (
    before.businessCheck?.id === 'demometal-project' &&
    after.businessCheck?.id === 'demometal-project' &&
    before.businessCheck.version === after.businessCheck.version &&
    typeof after.businessCheck.requireReleaseDate === 'boolean' &&
    before.businessCheck.requireReleaseDate !==
      after.businessCheck.requireReleaseDate
  ) {
    changes.checkSettings = {
      requireReleaseDate: after.businessCheck.requireReleaseDate,
    };
  }
  if (before.documentSkill && !after.documentSkill)
    changes.documentSkill = 'none';
  if (after.sourceSettings) {
    const source = patch(
      before.sourceSettings && editableSource(before.sourceSettings),
      editableSource(after.sourceSettings),
    ) as NonNullable<Changes['sourceSettings']>;
    if (before.sourceSettings?.trigger && !after.sourceSettings.trigger)
      source.trigger = null;
    if (
      before.sourceSettings?.offerMinimumCents !== undefined &&
      after.sourceSettings.offerMinimumCents === undefined
    )
      source.offerMinimumCents = null;
    if (Object.keys(source).length) changes.sourceSettings = source;
  }
  if (after.outputSettings) {
    const output = patch(
      before.outputSettings && editableOutput(before.outputSettings),
      editableOutput(after.outputSettings),
    ) as Changes['outputSettings'];
    if (output && Object.keys(output).length) changes.outputSettings = output;
  }
  const byId = new Map(before.steps?.map((step) => [step.id, step]));
  const steps: StepChange[] = [];
  const addSteps: StepAddition[] = [];
  const ordered = after.steps ?? [];
  for (const [index, step] of ordered.entries()) {
    const prior = byId.get(step.id);
    const defaults = officeStepDefaults();
    if (!prior) {
      const changes = patch(defaults, editableStep(step));
      addSteps.push({
        id: step.id,
        beforeId: ordered.slice(index + 1).find(({ id }) => byId.has(id))?.id,
        changes: {
          ...changes,
          type: step.type,
          instruction: step.instruction,
        } as StepAddition['changes'],
      });
    } else {
      const changes = patch(
        prior.type === step.type
          ? editableStep(prior)
          : { ...defaults, scope: prior.scope, instruction: prior.instruction },
        editableStep(step),
      ) as StepChange['changes'];
      if (Object.keys(changes).length) steps.push({ id: step.id, changes });
    }
  }
  if (steps.length) changes.steps = steps;
  if (addSteps.length) changes.addSteps = addSteps;
  return Object.keys(changes).length ? changes : null;
}

function mappingChanges(
  before: Definition['mapping'],
  after: Definition['mapping'],
  menu: ReturnType<typeof mappingOptions>,
): Changes['mapping'] {
  if (same(before, after) || after.length < before.length) return;
  const changes: NonNullable<Changes['mapping']> = [];
  for (const [index, row] of after.entries()) {
    const old = before[index];
    if (same(old, row)) continue;
    const sourceId = menu.choice('source', row)?.reference;
    const targetId = menu.choice('field', row)?.reference;
    if (!sourceId || !targetId) return;
    if (!old) {
      changes.push({ sourceId, targetId });
      continue;
    }
    const previousTargetId = old.binding
      ? 'profile:' + old.binding.table + ':' + old.binding.field
      : menu.choice('field', old)?.reference;
    if (!previousTargetId) return;
    changes.push({
      previousTargetId,
      ...(!same(
        [old.source, old.sourceBinding],
        [row.source, row.sourceBinding],
      ) && { sourceId }),
      ...(!same(
        [old.table, old.field, old.binding],
        [row.table, row.field, row.binding],
      ) && { targetId }),
    });
  }
  return changes.length ? changes : undefined;
}

// Keep moves and removals bound to the saved definition, including when
// the same edit changes other settings or inserts new steps.
function structuralChanges(
  base: Definition,
  next: Definition,
  menu?: ReturnType<typeof mappingOptions>,
): Changes | undefined {
  const prior = base.steps ?? [];
  const wanted = next.steps ?? [];
  const kept = new Set(wanted.map((s) => s.id));
  const priorIds = new Set(prior.map((s) => s.id));
  const remaining = prior.filter((s) => kept.has(s.id));
  const removed = prior.filter((s) => !kept.has(s.id));
  if (
    kept.size !== wanted.length ||
    removed.some((s) => s.type === 'Zielaktion')
  )
    return;
  const moves: NonNullable<Changes['moveSteps']> = [];
  for (const [index, step] of wanted
    .filter((s) => priorIds.has(s.id))
    .entries()) {
    const at = remaining.findIndex((s) => s.id === step.id);
    if (at < index) return;
    if (at === index) continue;
    if (remaining[at].type === 'Zielaktion') return;
    moves.push({ id: step.id, beforeId: remaining[index].id });
    remaining.splice(index, 0, ...remaining.splice(at, 1));
  }
  const dropped: string[] = [];
  const mapping = menu && mappingChanges(base.mapping, next.mapping, menu);
  if (!mapping && !same(base.mapping, next.mapping)) {
    if (!next.mapping.length || next.mapping.length >= base.mapping.length)
      return;
    let index = 0;
    for (const row of base.mapping) {
      if (same(row, next.mapping[index])) {
        index++;
        continue;
      }
      const target = row.binding
        ? 'profile:' + row.binding.table + ':' + row.binding.field
        : menu?.choice('field', row)?.reference;
      if (!target || dropped.includes(target)) return;
      dropped.push(target);
    }
    if (index !== next.mapping.length) return;
  }
  if (!(moves.length || removed.length || dropped.length)) return;
  const ordered = {
    ...base,
    steps: base.steps ? remaining : undefined,
    mapping: next.mapping,
  };
  const fields = reviewedFlowChanges(ordered, next);
  if (!same(fields ? applyForComparison(ordered, fields) : ordered, next))
    return;
  return {
    ...fields,
    ...(mapping && { mapping }),
    ...(moves.length && { moveSteps: moves }),
    ...(removed.length && { removeSteps: removed.map((s) => s.id) }),
    ...(dropped.length && { removeMappings: dropped }),
  };
}

// Use the saved mapping as the basis for explicit additions and field edits.
// Existing manual structural controls can still submit a reviewed form draft.
export function reviewedFlowProposal(
  basis: Definition,
  plan: Version,
  next: Definition,
  menu?: ReturnType<typeof mappingOptions>,
): FlowProposalInput {
  const structural = plan.revision && structuralChanges(basis, next, menu);
  if (structural)
    return {
      flowId: plan.flowId,
      expectedRevision: plan.revision,
      definition: basis,
      changes: structural,
    };
  // An unassigned step in a new draft needs its explicitly chosen initial
  // agent before the API can parse the base definition.
  const initializeAgents = (definition: Definition): Definition => {
    if (
      plan.revision !== 0 ||
      !definition.steps?.some((step) => step.type === 'Agent' && !step.agent)
    )
      return definition;
    const selected = new Map(next.steps?.map((step) => [step.id, step]));
    return {
      ...definition,
      steps: definition.steps.map((step) => {
        const accepted = selected.get(step.id);
        return step.type === 'Agent' &&
          !step.agent &&
          accepted?.type === 'Agent'
          ? { ...step, agent: accepted.agent }
          : step;
      }),
    };
  };
  const inputBasis = basis.kind === next.kind ? basis : plan.definition;
  const priorSteps = new Map(inputBasis.steps?.map((step) => [step.id, step]));
  // Keep the manual reorder/remove path while sending insertions and
  // conversions as explicit changes against the original step records.
  const comparableSteps = next.steps?.flatMap((step) => {
    const prior = priorSteps.get(step.id);
    return prior ? [prior] : [];
  });
  const steps = comparableSteps?.length ? comparableSteps : undefined;
  const initial = initializeAgents({ ...inputBasis, steps });
  const mappingBase = plan.revision ? basis.mapping : [];
  const mapping = menu && mappingChanges(mappingBase, next.mapping, menu);
  if (mapping) {
    const normalizeMappingBasis = (value: Definition): Definition => {
      const goals = mappingBase.length
        ? [...new Set([...value.goals, 'O2'])]
        : value.goals.filter((goal) => goal !== 'O2');
      return {
        ...value,
        mapping: mappingBase,
        goals: goals.length ? goals : ['O1'],
      };
    };
    const candidate = normalizeMappingBasis(initial);
    const delta = reviewedFlowChanges(candidate, next);
    const projected = delta ? applyForComparison(candidate, delta) : candidate;
    const definition = same({ ...projected, mapping: next.mapping }, next)
      ? candidate
      : normalizeMappingBasis(initializeAgents({ ...plan.definition, steps }));
    return {
      flowId: plan.flowId,
      expectedRevision: plan.revision,
      definition,
      changes: { ...reviewedFlowChanges(definition, next), mapping },
    };
  }
  const changes = reviewedFlowChanges(initial, next);
  if (same(changes ? applyForComparison(initial, changes) : initial, next))
    return {
      flowId: plan.flowId,
      expectedRevision: plan.revision,
      definition: initial,
      changes,
    };

  const definition = initializeAgents({ ...plan.definition, steps });
  return {
    flowId: plan.flowId,
    expectedRevision: plan.revision,
    definition,
    changes: reviewedFlowChanges(definition, next),
  };
}

// This projects the patch for comparison only. The server validates and
// applies the actual patch and returns the definition used in its preview.
function applyForComparison(basis: Definition, changes: Changes) {
  const {
    steps,
    addSteps,
    mapping: _mapping,
    checkSettings,
    sourceSettings,
    outputSettings,
    ...fields
  } = changes;
  const byId = new Map(steps?.map((step) => [step.id, step.changes]));
  const additionsBefore = (id?: string) =>
    (addSteps ?? []).flatMap(({ id: addedId, beforeId, changes }) =>
      beforeId === id
        ? [{ ...officeStepDefaults(), id: addedId, ...changes }]
        : [],
    );
  return {
    ...basis,
    ...fields,
    businessCheck:
      checkSettings && basis.businessCheck?.id === 'demometal-project'
        ? {
            ...basis.businessCheck,
            requireReleaseDate: checkSettings.requireReleaseDate,
          }
        : basis.businessCheck,
    sourceSettings: sourceSettings
      ? {
          ...basis.sourceSettings,
          ...sourceSettings,
          ...(sourceSettings.trigger === null && { trigger: undefined }),
          ...(sourceSettings.offerMinimumCents === null && {
            offerMinimumCents: undefined,
          }),
        }
      : basis.sourceSettings,
    outputSettings: outputSettings
      ? { ...basis.outputSettings, ...outputSettings }
      : basis.outputSettings,
    steps:
      steps || addSteps
        ? [
            ...(basis.steps ?? []).flatMap((step) => {
              const changes = byId.get(step.id);
              const base =
                changes?.type && changes.type !== step.type
                  ? {
                      ...officeStepDefaults(),
                      id: step.id,
                      instruction: step.instruction,
                      scope: step.scope,
                    }
                  : step;
              return [...additionsBefore(step.id), { ...base, ...changes }];
            }),
            ...additionsBefore(),
          ]
        : basis.steps,
  };
}

export type FlowDifference = {
  path: string[];
  before: unknown;
  after: unknown;
};

export function flowDifferences(
  before: Definition,
  after: Definition,
): FlowDifference[] {
  return compare(
    {
      ...before,
      mapping: Object.fromEntries(before.mapping.entries()),
      steps: keyedSteps(before),
      stepOrder: before.steps?.map((step) => step.id),
    },
    {
      ...after,
      mapping: Object.fromEntries(after.mapping.entries()),
      steps: keyedSteps(after),
      stepOrder: after.steps?.map((step) => step.id),
    },
    [],
  );
}

function keyedSteps(definition: Definition) {
  return (
    definition.steps &&
    Object.fromEntries(definition.steps.map((step) => [step.id, step]))
  );
}

function compare(
  before: unknown,
  after: unknown,
  path: string[],
): FlowDifference[] {
  if (same(before, after)) return [];
  if (record(before) || record(after)) {
    const left = record(before) ? before : {};
    const right = record(after) ? after : {};
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    if (keys.size)
      return [...keys].flatMap((key) =>
        compare(left[key], right[key], [...path, key]),
      );
  }
  return [{ path, before, after }];
}
