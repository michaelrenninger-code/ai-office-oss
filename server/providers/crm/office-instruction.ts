import type { z } from 'zod';
import type { flowDefinition } from './office-flows.js';
import {
  instructionLimit,
  reviewInstruction,
} from './office-instruction-language.js';

const outsideApproval = 'Anweisung überschreitet die Freigabe.';
const contradiction = 'Anweisung widerspricht der Freigabe oder Zielaktion.';
const restrictedEffects = ['bypass', 'send', 'write'] as const;

const effectGoal = {
  file: 'O3',
  draft: 'O4',
  task: 'O5',
  transfer: 'O6',
} as const;

type Review = ReturnType<typeof reviewInstruction>;

function hasContent(text: string) {
  return /[\p{L}\p{N}]/u.test(text.normalize('NFKC'));
}

function textIssue(review: Review) {
  if (
    (review.readingOnly &&
      (review.requested.size > 0 || review.suggestedWrite)) ||
    [...review.requested].some((effect) => review.prohibited.has(effect))
  )
    return contradiction;
  if (restrictedEffects.some((effect) => review.requested.has(effect)))
    return outsideApproval;
  return '';
}

// Historical prompt revisions are reviewed in isolation. Their words cannot
// add, remove or satisfy a current goal, source, permission or destination.
export function historicalInstructionIssue(prompt: string) {
  if (prompt.length > instructionLimit) return outsideApproval;
  return textIssue(reviewInstruction(prompt));
}

// Only these author-configured fields describe intent. Event bodies, facts,
// documents, examples from sources and model replies are never instructions.
export function instructionIssue(
  d: z.infer<typeof flowDefinition>,
  agents: Record<string, unknown>[] = [],
  requireTargets = false,
) {
  if (
    !d.goals.length ||
    !hasContent(d.instructions) ||
    /^(?:bitte )?(?:mach das|erledige es|do it|handle it)[.!\s]*$/iu.test(
      d.instructions,
    )
  )
    return 'Anweisung oder Ergebnisziel fehlt.';

  const prompt = d.recipe?.values.prompt;
  if (prompt !== undefined && typeof prompt !== 'string')
    return 'Rezeptanweisung als Text angeben.';

  const global = [d.instructions, prompt ?? ''];
  const steps = d.steps ?? [];
  const agentInstructions = agents.flatMap((agent) =>
    typeof agent.Anweisung === 'string'
      ? [{ name: agent.Name, text: agent.Anweisung }]
      : [],
  );
  const instructions = [
    ...global,
    ...steps.map((step) => step.instruction),
    ...agentInstructions.map(({ text }) => text),
  ];
  if (instructions.some((text) => text.length > instructionLimit))
    return 'Anweisung ist für die manuelle Prüfung zu lang.';

  if (steps.some((step) => !hasContent(step.instruction)))
    return 'Schrittanweisung oder Ergebnisziel fehlt.';
  if (agentInstructions.some(({ text }) => !hasContent(text)))
    return 'Agentenauftrag oder Skills fehlen.';

  const reviews = instructions.map(reviewInstruction);
  for (const review of reviews) {
    const issue = textIssue(review);
    if (issue) return issue;
  }
  const globalReviews = reviews.slice(0, global.length);
  const stepReviews = reviews.slice(
    global.length,
    global.length + steps.length,
  );
  const agentReviews = new Map(
    agentInstructions.map(({ name }, index) => [
      name,
      reviews[global.length + steps.length + index],
    ]),
  );
  const requested = new Set(reviews.flatMap((review) => [...review.requested]));
  const output = d.outputSettings;

  if (
    (globalReviews.some((review) => review.readingOnly) &&
      (d.goals.some((goal) => goal !== 'O1') ||
        requested.size > 0 ||
        reviews.some((review) => review.suggestedWrite))) ||
    globalReviews.some((review) =>
      [...review.prohibited].some(
        (effect) =>
          requested.has(effect) ||
          (effect === 'write' &&
            d.goals.includes('O2') &&
            output?.write !== 'Änderung vorschlagen') ||
          (effect in effectGoal &&
            d.goals.includes(effectGoal[effect as keyof typeof effectGoal])),
      ),
    )
  )
    return contradiction;

  for (const [index, step] of steps.entries()) {
    if (step.type !== 'Agent') continue;
    const review = stepReviews[index];
    const agentReview = agentReviews.get(step.agent);
    if (
      step.action === 'Lesen' &&
      (review.requested.size > 0 ||
        review.suggestedWrite ||
        (agentReview &&
          (agentReview.requested.size > 0 || agentReview.suggestedWrite)))
    )
      return contradiction;
    if (!agentReview) continue;
    if (
      (review.readingOnly &&
        (agentReview.requested.size > 0 || agentReview.suggestedWrite)) ||
      (agentReview.readingOnly &&
        (review.requested.size > 0 || review.suggestedWrite)) ||
      [...review.requested].some((effect) =>
        agentReview.prohibited.has(effect),
      ) ||
      [...agentReview.requested].some((effect) => review.prohibited.has(effect))
    )
      return contradiction;
  }

  if (
    (d.goals.includes('O6') || requested.has('transfer')) &&
    (!d.goals.includes('O6') ||
      !output?.transfer.trim() ||
      !output.payload.length)
  )
    return 'Übergabeziel und Feldliste prüfen.';

  // Preserve the text-only rehearsal for legacy drafts with no structured
  // steps or output settings. A reviewed request must bind its destinations.
  const checkTargets = requireTargets || !!output || steps.length > 0;
  if (
    (checkTargets && requested.has('file') && !d.goals.includes('O3')) ||
    (d.goals.includes('O3') && output && !output.folder.trim())
  )
    return 'Zielordner fehlt oder passt nicht zum Ergebnisziel.';
  if (
    (checkTargets && requested.has('task') && !d.goals.includes('O5')) ||
    (d.goals.includes('O5') && output && !output.task.trim())
  )
    return 'Aufgabe oder zugehöriges Ergebnisziel fehlt.';
  if (
    requested.has('draft') &&
    (!d.goals.includes('O4') || output?.communication !== 'Postfachentwurf')
  )
    return 'Postfachentwurf als Ergebnisziel wählen.';

  return '';
}
