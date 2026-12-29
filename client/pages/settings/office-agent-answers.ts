import type { OfficeAgentProposalResult } from '../../../server/providers/crm/office-editor-store-agent-proposal.js';

export type Description = Extract<
  OfficeAgentProposalResult,
  { status: 'description' }
>;
export type Field = Description['fields'][number];
export type AgentAnswer = string | string[];
export type AgentAnswers = Record<string, AgentAnswer>;

export function originalAgentAnswer(
  field: Field,
  form: Record<string, string>,
): AgentAnswer {
  return field.kind === 'text'
    ? (form[field.field] ?? '')
    : (field.currentValue ??
        field.defaultValue ??
        (field.kind === 'multiple' ? [] : ''));
}

export function shownAgentAnswer(field: Field, answer: AgentAnswer) {
  if (field.kind === 'text') return String(answer);
  return [answer]
    .flat()
    .map((id) => field.options?.find((option) => option.id === id)?.label)
    .filter(Boolean)
    .join(', ');
}
