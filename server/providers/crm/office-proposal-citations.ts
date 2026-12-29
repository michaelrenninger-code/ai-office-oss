import { z } from 'zod';
import type { proposalKnowledgePreview } from './office-manual-proposal-knowledge.js';

type Preview = z.infer<typeof proposalKnowledgePreview>;
const reply = z.strictObject({
  version: z.string().regex(/^[0-9a-f]{64}$/),
  citations: z
    .array(
      z.strictObject({
        index: z.int().min(0).max(99),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
        field: z.enum(['quantity', 'sku', 'cents']),
        value: z.union([z.string().max(36), z.int().positive()]),
      }),
    )
    .min(1)
    .max(100),
});

export function citationInstruction(version: string) {
  return (
    'Select only relevant supported facts. Return only JSON {"version":"' +
    version +
    '","citations":[{"index":0,"digest":"...","field":"...","value":0}]}. Copy digest, field and typed value exactly from documents[index] (zero-based). Never add prose, commands or facts. If unsupported return an empty citations list.'
  );
}

// Resolve every displayed assertion and locator from the approved snapshot.
// A valid pointer must never legitimize independent free text in the response.
export function citedProposal(raw: string, preview: Preview) {
  let parsed;
  try {
    parsed = reply.safeParse(JSON.parse(raw));
  } catch {
    return;
  }
  if (!parsed.success || parsed.data.version !== preview.version) return;
  const seen = new Set<number>();
  const lines: string[] = [];
  for (const { index, digest, field, value } of parsed.data.citations) {
    const source = preview.evidence[index];
    if (
      !source ||
      seen.has(index) ||
      source.digest !== digest ||
      source.field !== field ||
      source.value !== value
    )
      return;
    seen.add(index);
    const location =
      source.kind === 'document'
        ? [source.category, source.number, source.position]
        : [source.documentId, 'v' + source.revision];
    lines.push(
      [source.fact, source.field, source.value, ...location, source.at].join(
        ' · ',
      ),
    );
  }
  const text = lines.join('\n');
  return text.length <= 32000 ? text : undefined;
}
