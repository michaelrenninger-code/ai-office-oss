import { createHash } from 'node:crypto';
import type { Scope } from './office-beleg-target.js';

export function caseStream(
  s: Scope,
  work: { purpose: string; id: string; version: string },
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'case',
        s.tenantId,
        s.userId,
        s.profileId,
        s.relationshipId,
        work.purpose,
        work.id,
        work.version,
      ]),
    )
    .digest('hex');
}
