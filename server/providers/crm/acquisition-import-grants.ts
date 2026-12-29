import type { QueryAdapter } from '@nocobase/db';
import { importTarget } from './acquisition-access.js';
import type { Actor } from './authorization.js';
import { CrmError } from './schema.js';

export async function reviewedImportTarget(
  q: QueryAdapter,
  actor: Actor,
  slug: string,
  privateId: string,
  sample: boolean,
) {
  const target = await importTarget(q, actor, slug, privateId, sample);
  const [authorized, versions] = target.assignments;
  // The authorization plugin reuses the assignment ID when the same role
  // is granted again. Include when the current assignment was created, so
  // an old, unconfirmed review cannot cross a revoke-and-regrant.
  const assignments = await q
    .selectFrom('authorizationPermissionSetAssignments')
    .select(['id', 'permissionSetKey', 'createdAt'])
    .where('subjectType', '=', 'user')
    .where('subjectId', '=', actor.id)
    .orderBy('permissionSetKey')
    .execute();
  if (
    assignments.length !== authorized.length ||
    assignments.some(
      ({ id, permissionSetKey }, index) =>
        id !== authorized[index].id ||
        permissionSetKey !== authorized[index].permissionSetKey,
    )
  )
    throw new CrmError('conflict', 409);
  return { ...target, assignments: [assignments, versions] };
}
