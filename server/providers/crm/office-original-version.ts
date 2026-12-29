import { createHash } from 'node:crypto';
import type { OriginalCandidate } from './office-original-contract.js';
export function withEvidence(
  row: OriginalCandidate,
  related: OriginalCandidate[],
  fields: Record<string, unknown>,
): OriginalCandidate {
  return {
    ...row,
    fields,
    refs: [...new Set([row, ...related].flatMap((item) => item.refs))],
    version: createHash('sha256')
      .update(
        JSON.stringify(
          [row, ...related].map(({ kind, id, version }) => [kind, id, version]),
        ),
      )
      .digest('hex'),
  };
}
