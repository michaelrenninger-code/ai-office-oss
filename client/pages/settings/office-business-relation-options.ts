import { z } from 'zod';

const namedRecord = { id: z.uuid(), name: z.string().min(1) };
const sources = z.array(
  z
    .object({
      ...namedRecord,
      count: z.number().int().nonnegative(),
      defaults: z.number().int().min(1).max(2).optional(),
    })
    .refine(({ count, defaults }) => count > 0 || Boolean(defaults)),
);
const targets = z.array(z.object(namedRecord));
const optionsSchema = z
  .object({
    sources,
    targets,
    legacyDefaults: z.literal(true).optional(),
    unresolvedRecords: z.number().int().positive().optional(),
    normalizedRecords: z.number().int().positive().optional(),
  })
  .refine(
    (options) =>
      (!options.legacyDefaults ||
        (!options.sources.length &&
          !options.targets.length &&
          !options.unresolvedRecords &&
          !options.normalizedRecords)) &&
      (options.normalizedRecords ?? 0) <=
        options.sources.reduce((count, row) => count + row.count, 0) &&
      new Set(options.sources.map(({ id }) => id)).size ===
        options.sources.length &&
      new Set(options.targets.map(({ id }) => id)).size ===
        options.targets.length,
  );

export type RelationOptions = z.output<typeof optionsSchema>;
export function parseRelationOptions(
  data: unknown,
): RelationOptions | undefined {
  return optionsSchema.safeParse(data).data;
}
