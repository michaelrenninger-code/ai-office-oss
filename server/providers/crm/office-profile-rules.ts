import { z } from 'zod';

export const ruleKinds = [
  'term',
  'language',
  'salutation',
  'unit',
  'currency',
  'number',
  'knowledge',
] as const;
export const scopes = [
  'general',
  'organization',
  'personal',
  'customer',
] as const;
export const formats = [
  '1,234.56',
  '1.234,56',
  '1 234,56',
  '1’234.56',
  '1234.56',
  '1234,56',
] as const;
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const customerKey = z
  .string()
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}_.:/-]{0,127}$/u);
const rule = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(ruleKinds),
    key: line(100),
    value: line(1000),
    source: line(200),
    scope: z.enum(scopes),
    customerId: z.union([customerKey, z.literal('')]),
    priority: z.number().int().min(0).max(99),
    approved: z.boolean(),
    until: z.union([z.iso.date(), z.literal('')]),
  })
  .refine((r) => (r.scope === 'customer') === Boolean(r.customerId), {
    path: ['customerId'],
  })
  .refine(
    ({ kind, value }) => {
      if (kind === 'knowledge') return true;
      if (value.length > 160) return false;
      switch (kind) {
        case 'language':
          try {
            return (
              Intl.getCanonicalLocales(value).length === 1 &&
              Intl.NumberFormat.supportedLocalesOf(value).length === 1
            );
          } catch {
            return false;
          }
        case 'number':
          return formats.some((f) => f === value);
        case 'currency':
          return (
            /^[A-Z]{3}$/.test(value) &&
            Intl.supportedValuesOf('currency').includes(value)
          );
        case 'unit':
          return value.length <= 40 && /[\p{L}%‰°µ]/u.test(value);
        default:
          return true;
      }
    },
    { path: ['value'] },
  );
export type ProfileRule = z.infer<typeof rule>;
function slot(r: ProfileRule) {
  // Case matters for symbols such as mW and MW.
  return JSON.stringify([r.kind, r.key.normalize('NFC')]);
}
export const profileRules = z
  .array(rule)
  .max(100)
  .superRefine((rows, ctx) => {
    const ids = new Set<string>(),
      ranks = new Set<string>();
    rows.forEach((r, i) => {
      const rank = JSON.stringify([slot(r), r.scope, r.customerId, r.priority]);
      if (ids.has(r.id) || ranks.has(rank))
        ctx.addIssue({
          code: 'custom',
          path: [i, 'priority'],
          message: 'Duplicate rule or rank',
        });
      ids.add(r.id);
      ranks.add(rank);
    });
  });

// Pure preview for already scoped data. Callers executing work must use resolveOfficeProfileRules.
export function previewRules(
  rows: ProfileRule[],
  customerId: string | null,
  day: string,
  knowledge: boolean,
) {
  const selected = new Map<string, ProfileRule>();
  for (const r of rows) {
    if (
      !r.approved ||
      (r.until && r.until < day) ||
      (r.scope === 'customer' && r.customerId !== customerId) ||
      (r.kind === 'knowledge' && !knowledge)
    )
      continue;
    const old = selected.get(slot(r));
    if (
      !old ||
      scopes.indexOf(r.scope) > scopes.indexOf(old.scope) ||
      (r.scope === old.scope && r.priority > old.priority)
    )
      selected.set(slot(r), r);
  }
  return [...selected.values()];
}
