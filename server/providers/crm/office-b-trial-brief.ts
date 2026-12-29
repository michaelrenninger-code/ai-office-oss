import type { z } from 'zod';
import type { agentFormulaInputs } from './office-formula-agent.js';
import type { flowDefinition } from './office-flows.js';
import { compileOfficeStepInstruction } from './office-step-instruction.js';
import { officeSkills } from './office-steps.js';
import { matchesAgent, type agentInventory } from './office-editor-check.js';

type Inventory = NonNullable<Awaited<ReturnType<typeof agentInventory>>>;
type Definition = z.infer<typeof flowDefinition>;
type FormulaInputs = z.infer<typeof agentFormulaInputs>;

export type TrialSource = { kind: 'Beleg' | 'Wert'; content: string };
export type TrialBrief = {
  stepId: string;
  slot: string;
  skills: (typeof officeSkills)[number][];
  role: string;
  task: string;
  contract?: { categories: string[]; fields: string[]; format: string };
  goal: string;
  action: 'Lesen';
  format?: NonNullable<Definition['outputSettings']>['format'];
  source: TrialSource;
  formulaInputs?: FormulaInputs;
};

// Only the isolated runner has a model port. Never place agent preferences,
// mailbox contents, credentials or other application data in the test packet.
export function bindTrialBrief(
  d: Definition,
  inventory: Inventory,
  s: NonNullable<Definition['steps']>[number],
  source: TrialSource,
  formulaInputs?: FormulaInputs,
): TrialBrief | undefined {
  if (d.kind === 'automation' || s.type !== 'Agent') return;
  const choices = inventory.agents.filter(({ slot, a }) =>
    matchesAgent(s, a.Name, slot),
  );
  if (
    choices.length !== 1 ||
    !s.agentSlot ||
    s.action !== 'Lesen' ||
    s.pdf ||
    !s.scope.includes(source.kind)
  )
    return;
  const { a, slot } = choices[0];
  const role = a.Anweisung;
  const allowed =
    typeof a.Skills === 'string'
      ? a.Skills.split(',').map((k) => k.trim())
      : [];
  const skills = s.skills ?? officeSkills.filter((k) => allowed.includes(k));
  if (
    typeof role !== 'string' ||
    !role.trim() ||
    !skills.length ||
    skills.some((skill) => !allowed.includes(skill))
  )
    return;
  const successor = s.routes?.next
    ? d.steps?.find((step) => step.id === s.routes?.next)
    : undefined;
  return {
    stepId: s.id,
    slot,
    skills,
    role,
    task: s.instruction,
    ...(s.resultRules && {
      contract: {
        ...structuredClone(s.resultRules),
        format:
          'JSON only. Return values as an array of {field,value,quote} for exactly the required fields. Each original quote must contain the verbatim value. If categories exist include category and evidence (verbatim source excerpt). Otherwise omit both. No other keys.',
      },
    }),
    goal: compileOfficeStepInstruction(
      source.kind,
      s.skills,
      successor?.type === 'Entscheidung' &&
        successor.rule === 'Eindeutiger Treffer',
    ),
    action: s.action,
    format: d.outputSettings?.format,
    source,
    ...(formulaInputs &&
      s.scope.includes('Wert') && {
        formulaInputs: structuredClone(formulaInputs),
      }),
  };
}

export function trialBriefs(
  d: Definition,
  inventory: Inventory,
  evidence: string,
  formulaInputs?: FormulaInputs,
) {
  const steps = d.steps?.filter((s) => s.type === 'Agent') ?? [];
  if (!steps.length || !evidence.trim() || d.kind === 'automation') return;
  if (
    d.steps?.at(-1)?.type !== 'Zielaktion' ||
    steps.length + 1 !== d.steps.length
  )
    return;
  const briefs: TrialBrief[] = [];
  for (const [index, s] of steps.entries()) {
    const source: TrialSource =
      index === 0
        ? { kind: 'Beleg', content: evidence }
        : { kind: 'Wert', content: '' };
    const brief = bindTrialBrief(d, inventory, s, source, formulaInputs);
    if (!brief) return;
    briefs.push(brief);
  }
  return briefs;
}
export type IsolatedReviewer = (
  brief: TrialBrief,
) => Promise<{ stepId: string; text: string; matches?: number }>;
