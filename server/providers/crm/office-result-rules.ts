import { z } from 'zod';

const keys = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[\p{L}\p{N}][\p{L}\p{N} _./()-]*$/u),
  )
  .max(32)
  .refine(
    (rows) =>
      new Set(rows.map((s) => s.normalize('NFKC').toLowerCase())).size ===
      rows.length,
  );
export const resultRules = z
  .strictObject({ categories: keys, fields: keys })
  .refine((r) => r.categories.length + r.fields.length > 0);
export type ResultRules = z.infer<typeof resultRules>;
const quote = z.string().trim().min(1).max(1000);
const answer = z.strictObject({
  category: z.string().optional(),
  evidence: quote.optional(),
  values: z
    .array(z.strictObject({ field: z.string(), value: quote, quote }))
    .max(32),
});
// Category membership and quotes are structural checks. Semantic correctness
// still requires review. Never interpret a field name as a writable path.
export function validStepResult(
  rules: ResultRules | undefined,
  source: string,
  result: string,
) {
  if (!rules) return true;
  if (result.length > 4000) return false;
  try {
    const r = answer.parse(JSON.parse(result));
    if (
      rules.categories.length
        ? !r.category ||
          !rules.categories.includes(r.category) ||
          !r.evidence ||
          !source.includes(r.evidence)
        : r.category !== undefined || r.evidence !== undefined
    )
      return false;
    return (
      r.values.length === rules.fields.length &&
      rules.fields.every((field) => {
        const rows = r.values.filter((row) => row.field === field);
        return (
          rows.length === 1 &&
          source.includes(rows[0].quote) &&
          rows[0].quote.includes(rows[0].value)
        );
      })
    );
  } catch {
    return false;
  }
}
