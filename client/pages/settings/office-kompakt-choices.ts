import { sourceDefaults } from './office-draft.js';
import type {
  Definition,
  FlowProposalInput,
  FlowProposalResult,
  Version,
} from './office-draft.js';

export const readTablesField = 'sourceSettings.readTables';
export const transferField = 'outputSettings.transfer';
type AgentField = typeof transferField | 'agent' | `steps.${string}.agent`;
type MappingSide = 'sourceId' | 'targetId';
export type ChoiceField =
  typeof readTablesField | AgentField | `mapping.${number}.${MappingSide}`;
export type FlowChoice = FlowProposalResult['sources'][number];
export type AgentChoices = Partial<Record<AgentField, FlowChoice>>;

export function mappingChoiceField(field: ChoiceField) {
  const match = /^mapping\.(\d+)\.(sourceId|targetId)$/u.exec(field);
  return match && { row: Number(match[1]), side: match[2] as MappingSide };
}

export function choiceQueryField(field: ChoiceField) {
  const mapping = mappingChoiceField(field);
  return mapping ? 'mapping.' + mapping.side : field;
}

function agentStepId(field: ChoiceField) {
  return field.startsWith('steps.') ? field.slice(6, -6) : undefined;
}

export function agentValue(d: Definition, field: ChoiceField) {
  if (field === 'agent') return d.agent;
  if (field === transferField) return d.outputSettings?.transfer;
  return d.steps?.find(
    ({ id, type }) => id === agentStepId(field) && type === 'Agent',
  )?.agent;
}

export function selectFlowChoice(
  d: Definition,
  field: ChoiceField,
  choice: FlowChoice,
): Definition {
  if (field === readTablesField) {
    const source = d.sourceSettings ?? sourceDefaults;
    const readTables = source.readTables.includes(choice.id)
      ? source.readTables.filter((id) => id !== choice.id)
      : [...source.readTables, choice.id];
    return { ...d, sourceSettings: { ...source, readTables } };
  }
  if (field === 'agent') return { ...d, agent: choice.label };
  if (field === transferField)
    return d.outputSettings
      ? {
          ...d,
          outputSettings: {
            ...d.outputSettings,
            transfer: choice.label,
            transferSlot: slotFromChoice(choice.id),
          },
        }
      : d;
  return {
    ...d,
    steps: d.steps?.map((step) =>
      step.id === agentStepId(field) && step.type === 'Agent'
        ? { ...step, agent: choice.label }
        : step,
    ),
  };
}

export function flowChoiceRequest(
  plan: Version,
  field: ChoiceField,
): FlowProposalInput {
  const mapping = mappingChoiceField(field);
  return {
    flowId: plan.flowId,
    expectedRevision: plan.revision,
    changes: null,
    definition: {
      ...plan.definition,
      // An unfinished mapping has no valid persisted shape yet. Scope the
      // lookup to the same draft identity without submitting its partial rows.
      ...((mapping ||
        plan.definition.mapping.some(
          (row) => !row.table || !row.field || !row.source,
        )) && { mapping: [], goals: ['O1'] }),
      ...(field === readTablesField &&
        !plan.definition.sourceSettings && {
          sourceSettings: sourceDefaults,
        }),
      // A lookup can include new or converted Agent steps. Unbound labels
      // are not assignments and must not shadow a slot from the saved version.
      steps: plan.definition.steps?.map((step) =>
        step.type === 'Agent' &&
        (!step.agent || (agentStepId(field) && !step.agentSlot))
          ? { ...step, agent: 'agent:' }
          : step,
      ),
    },
  };
}

export function bindFlowChoices(
  input: FlowProposalInput,
  next: Definition,
  selected: AgentChoices,
  tables = false,
): FlowProposalInput {
  const changes = { ...input.changes };
  for (const [field, choice] of Object.entries(selected) as [
    keyof AgentChoices,
    FlowChoice,
  ][]) {
    if (agentValue(next, field) !== choice.label) continue;
    if (field === 'agent') {
      if (!next.steps?.some(({ type }) => type === 'Agent'))
        changes.agent = choice.id;
    } else if (field === transferField) {
      if (
        next.goals.includes('O6') &&
        next.outputSettings?.transferSlot === slotFromChoice(choice.id)
      )
        changes.outputSettings = {
          ...changes.outputSettings,
          transfer: choice.id,
        };
    } else {
      const id = agentStepId(field);
      if (
        !id ||
        !next.steps?.some((step) => step.id === id && step.type === 'Agent')
      )
        continue;
      const added = changes.addSteps?.find((step) => step.id === id);
      if (added && changes.addSteps) {
        changes.addSteps = changes.addSteps.map((step) =>
          step.id === id
            ? { ...step, changes: { ...step.changes, agent: choice.id } }
            : step,
        );
        continue;
      }
      if (!input.definition.steps?.some((step) => step.id === id)) continue;
      const existing = changes.steps?.find((step) => step.id === id);
      changes.steps = [
        ...(changes.steps ?? []).filter((step) => step.id !== id),
        { id, changes: { ...existing?.changes, agent: choice.id } },
      ];
    }
  }
  if (tables && next.sourceSettings)
    changes.sourceSettings = {
      ...changes.sourceSettings,
      readTables: next.sourceSettings.readTables,
    };
  return { ...input, changes: Object.keys(changes).length ? changes : null };
}

export const choicePageSize = 20;

export function readFlowChoicePage(
  result: FlowProposalResult,
  input: FlowProposalInput,
  field: ChoiceField,
  query: string,
  offset: number,
) {
  const contract = result.schema['x-office-flow'] as
    | {
        version?: number;
        subject?: {
          flowId?: string;
          expectedRevision?: number;
          profileId?: string;
          profileRevision?: number;
          kind?: string;
          role?: string;
        };
        operations?: { readChoices?: string };
        unavailable?: string[];
        steps?: { id: string; type: string }[];
        choices?: {
          field?: string;
          q?: string;
          offset?: number;
          limit?: number;
          nextOffset?: number | null;
          context?: string;
        };
      }
    | undefined;
  const subject = contract?.subject;
  const page = contract?.choices;
  const step = agentStepId(field);
  if (
    contract?.version !== 1 ||
    contract.operations?.readChoices !== 'review' ||
    subject?.flowId !== input.flowId ||
    subject.expectedRevision !== input.expectedRevision ||
    subject.profileId !== input.definition.profileId ||
    subject.kind !== input.definition.kind ||
    !Number.isInteger(subject.profileRevision) ||
    !Array.isArray(contract.unavailable) ||
    (step &&
      !contract.steps?.some(
        ({ id, type }) => id === step && type === 'Agent',
      )) ||
    page?.field !== choiceQueryField(field) ||
    page.q !== query ||
    page.offset !== offset ||
    page.limit !== choicePageSize ||
    (page.nextOffset !== null && page.nextOffset !== offset + choicePageSize)
  )
    throw Error('Invalid choice response');
  const unavailable = contract.unavailable.includes(choiceQueryField(field));
  const sources = unavailable
    ? []
    : result.sources.filter(({ id }) =>
        field === readTablesField
          ? /^(?:profile:|crm:).+$/u.test(id)
          : mappingChoiceField(field)
            ? /^(?:profile:[0-9a-f-]{36}:[0-9a-f-]{36}|crm:[A-Za-z0-9_]+:[A-Za-z0-9_]+)$/u.test(
                id,
              )
            : /^agent:[0-9a-f]{12}$/u.test(id),
      );
  return {
    sources,
    unavailable,
    nextOffset: unavailable ? null : page.nextOffset,
    context: JSON.stringify([
      subject.profileRevision,
      subject.role,
      page.context ?? result.proof,
    ]),
  };
}

function slotFromChoice(value?: string) {
  return /^agent:([0-9a-f]{12})$/u.exec(value ?? '')?.[1];
}

// Project only selectors explicitly confirmed by the operator. Every other
// difference from the returned preview still blocks confirmation.
export function confirmedBindings(
  d: Definition,
  input: FlowProposalInput,
): Definition {
  const selected = new Map(
    [...(input.changes?.steps ?? []), ...(input.changes?.addSteps ?? [])].map(
      (row) => [row.id, row.changes.agent],
    ),
  );
  const transferSlot = slotFromChoice(input.changes?.outputSettings?.transfer);
  if (transferSlot && d.outputSettings)
    d = { ...d, outputSettings: { ...d.outputSettings, transferSlot } };
  const steps = d.steps?.map((step) => {
    const id = slotFromChoice(selected.get(step.id));
    return id && step.type === 'Agent' ? { ...step, agentSlot: id } : step;
  });
  const first = steps?.find((step) => step.type === 'Agent');
  if (first)
    return { ...d, steps, agent: first.agent, agentSlot: first.agentSlot };
  const id = slotFromChoice(input.changes?.agent);
  return id ? { ...d, agentSlot: id } : d;
}
