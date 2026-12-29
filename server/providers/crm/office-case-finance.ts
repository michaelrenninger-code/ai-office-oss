import { z } from 'zod';
import { validDay } from './office-fall-time.js';

const text = z.string().trim().min(1).max(500);
const date = text.refine(validDay);
const integer = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine(Number.isSafeInteger);

export const claimFields = {
  creditor: text.optional(),
  reminderStage: text.optional(),
  collection: z.enum(['1', '0']).optional(),
  consequenceQuote: z
    .string()
    .min(1)
    .max(500)
    .refine((value) => !!value.trim())
    .optional(),
};
export const caseFinance = z
  .object({
    ...claimFields,
    currency: z.string().regex(/^[A-Z]{3}$/),
    priceBasis: text,
    scenario: text,
    minor: integer.optional(),
    kind: z.enum(['invoice', 'payment', 'credit', 'claim', 'reminder']),
    receivableId: text.optional(),
    disputed: z.enum(['0', '1']).optional(),
    dueDay: date.optional(),
    assigned: z.enum(['0', '1']),
    truck: text.optional(),
    overlap: text.optional(),
    period: text,
    from: date,
    until: date,
    reference: z.string(),
  })
  .refine(
    (value) =>
      value.kind === 'reminder' ||
      (!value.reminderStage && value.collection !== '1'),
  );
export function isCaseFinanceBinding(binding: string | undefined) {
  return (
    !!binding?.startsWith('case.') &&
    Object.hasOwn(caseFinance.shape, binding.slice('case.'.length))
  );
}
