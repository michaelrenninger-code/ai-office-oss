import { z } from 'zod';

export const caseCopySearchSize = 4;
const copyHash = z.hash('sha256');
export const caseCopyReference = z.strictObject({
  rowId: z.uuid(),
  fileId: z.uuid(),
  version: copyHash,
  digest: copyHash.optional(),
});
export const caseCopySearchBatch = z
  .array(caseCopyReference)
  .min(1)
  .max(caseCopySearchSize)
  .refine(
    (references) =>
      new Set(references.map((reference) => reference.rowId)).size ===
      references.length,
  );
export const caseCopyProof = caseCopyReference.extend({
  digest: copyHash,
  name: z.string().min(1).max(500),
  pages: z.array(z.number().int().positive()).min(1).max(20),
});

export type CaseCopyReference = z.infer<typeof caseCopyReference>;
export type CaseCopySearchProof = z.infer<typeof caseCopyProof>;
