import { z } from 'zod';
const reference = z.string().trim().min(1).max(256);
const explanation = z.string().trim().min(1).max(1000);
export const optionSchema = z.strictObject({
  id: reference,
  label: explanation,
  consequence: explanation,
  recommendation: explanation.optional(),
});
const details = {
  id: reference,
  revision: z.number().int().nonnegative(),
  prompt: explanation,
  reason: explanation,
};
const options = z.array(optionSchema).min(1).max(100);
export const questionSchema = z
  .discriminatedUnion('mode', [
    z.strictObject({ ...details, mode: z.literal('direct'), options }),
    z.strictObject({
      ...details,
      mode: z.literal('selection'),
      options,
      min: z.number().int().positive(),
      max: z.number().int().positive(),
      optionalText: z.boolean(),
    }),
    z.strictObject({ ...details, mode: z.literal('open') }),
  ])
  .refine((question) => {
    if (question.mode === 'open') return true;
    if (
      new Set(question.options.map((option) => option.id)).size !==
      question.options.length
    )
      return false;
    return (
      question.mode === 'direct' ||
      (question.min <= question.max && question.max <= question.options.length)
    );
  });

export const runAnswer = z.strictObject({
  profileId: reference,
  subject: z.literal('run'),
  subjectId: reference,
  stepId: reference,
  questionId: reference,
  revision: z.number().int().positive(),
  answerId: z.uuid(),
  optionIds: z.array(reference).max(100),
  text: z.string().trim().min(1).max(2000).optional(),
});
export function validRunAnswer(
  question: z.infer<typeof questionSchema>,
  raw: unknown,
  run: import('./office-b-contract.js').OfficeRun,
  stepId: string,
) {
  const answer = runAnswer.safeParse(raw).data;
  if (
    !answer ||
    answer.profileId !== run.binding.profileId ||
    answer.subjectId !== run.runId ||
    answer.stepId !== stepId ||
    answer.questionId !== question.id ||
    answer.revision !== question.revision
  )
    return;
  const ids = answer.optionIds;
  if (question.mode === 'open')
    return !ids.length && answer.text ? answer : undefined;
  if (
    new Set(ids).size !== ids.length ||
    ids.some((id) => !question.options.some((o) => o.id === id))
  )
    return;
  if (question.mode === 'direct')
    return ids.length === 1 && !answer.text ? answer : undefined;
  return ids.length >= question.min &&
    ids.length <= question.max &&
    (question.optionalText || !answer.text)
    ? answer
    : undefined;
}
