import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { flowDefinition } from './office-flows.js';
import { officeKnowledgePlan } from './office-knowledge-access.js';
import { digest, sha256 } from './office-knowledge-sources.js';

export const storedKnowledgeBinding = z.strictObject({
  version: z.literal(1),
  activationSequence: z.number().int().positive(),
  definitionDigest: digest,
  plan: officeKnowledgePlan,
});
type Binding = z.infer<typeof storedKnowledgeBinding>;
const manifest = z.strictObject({
  version: z.literal(1),
  bindings: z.array(storedKnowledgeBinding).max(100),
});
const maxBytes = 1024 * 1024;

export function knowledgeBindingId(
  ownerId: string,
  flowId: string,
  revision: number,
) {
  return sha256(
    JSON.stringify(['office-knowledge-binding', ownerId, flowId, revision]),
  );
}

export function knowledgeDefinitionDigest(
  definition: z.infer<typeof flowDefinition>,
) {
  return sha256(JSON.stringify(flowDefinition.parse(definition)));
}

export function matchesKnowledgeBinding(
  entry: Binding,
  scope: { ownerId: string; flowId: string; revision: number },
) {
  return (
    entry.plan.ownerId === scope.ownerId &&
    entry.plan.flowId === scope.flowId &&
    entry.plan.revision === scope.revision
  );
}

// This operator-managed file is a deployment setting. Requests cannot supply
// its path, source list, mandate or permission settings. Read it on each
// authorization so replacing it or removing a pin also revokes old links.
export async function provisionedKnowledgeBinding(
  path: string,
  scope: Parameters<typeof matchesKnowledgeBinding>[1],
  single = false,
) {
  if (!isAbsolute(path)) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(maxBytes)) return;
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const read = await file.read(
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (!read.bytesRead) break;
      offset += read.bytesRead;
    }
    const after = await file.stat({ bigint: true });
    if (
      offset > maxBytes ||
      BigInt(offset) !== before.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs
    )
      return;
    const configured = manifest.safeParse(
      JSON.parse(bytes.subarray(0, offset).toString('utf8')),
    );
    if (
      !configured.success ||
      (single && configured.data.bindings.length !== 1)
    )
      return;
    const matches = configured.data.bindings.filter((entry) =>
      matchesKnowledgeBinding(entry, scope),
    );
    if (matches.length !== 1) return;
    return {
      entry: matches[0],
      generation: [
        String(before.ino),
        String(before.mtimeNs),
        String(before.ctimeNs),
      ],
    };
  } finally {
    await file.close();
  }
}
