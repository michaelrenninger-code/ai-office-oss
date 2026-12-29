import { z } from 'zod';
import { officeStep } from './office-steps.js';

const instruction = officeStep.shape.instruction;
// A compact alternative to model-written edges for one common workflow.
// Only the text comes from the model. The same link and audit checks still run.
const matchPlan = z.strictObject({
  name: z.string().trim().min(1),
  instructions: instruction.optional(),
  matchPlan: z.strictObject({
    count: instruction,
    none: instruction,
    one: instruction,
    many: instruction,
    result: instruction,
  }),
});

export function expandMatchPlan(value: unknown, enabled: boolean) {
  if (!enabled) return value;
  const parsed = matchPlan.safeParse(value);
  if (!parsed.success) return value;
  const { name, instructions, matchPlan: m } = parsed.data;
  if (new Set([m.none, m.one, m.many]).size !== 3)
    throw Error('Indistinguishable match branches');
  return {
    name,
    ...(instructions && { instructions }),
    append: [
      {
        key: 'count',
        type: 'Agent',
        instruction: m.count,
        to: { next: 'choice' },
      },
      {
        key: 'choice',
        type: 'Entscheidung',
        instruction: 'Wie viele eindeutige Treffer liegen vor?',
        rule: 'Eindeutiger Treffer',
        yes: 'Weiter',
        no: 'Weiter',
        many: 'Weiter',
        unknown: 'Rückfrage',
        to: { yes: 'one', no: 'none', many: 'many' },
      },
      {
        key: 'none',
        type: 'Rückfrage',
        instruction: m.none,
        to: { next: 'result' },
      },
      { key: 'one', type: 'Agent', instruction: m.one, to: { next: 'result' } },
      {
        key: 'many',
        type: 'Rückfrage',
        instruction: m.many,
        to: { next: 'result' },
      },
      { key: 'result', type: 'Zielaktion', instruction: m.result },
    ],
  };
}
