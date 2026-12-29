import { createHash } from 'node:crypto';
import type { Actor } from './authorization.js';
import type { QueryAdapter } from '@nocobase/db';
import { CrmError } from './schema.js';

// Detect changes across native authorization and SQLite transaction entry.
// This guards the original scope, it never creates or expands a grant.
// Compare revision IDs only, without loading grant payloads on every write.
export async function grantSnapshot(q: QueryAdapter, id: string) {
  const user = await q
    .selectFrom('user')
    .select('id')
    .where('id', '=', id)
    .where('disabledAt', 'is', null)
    .where('deletedAt', 'is', null)
    .executeTakeFirst();
  if (!user) throw new CrmError('forbidden', 403);
  const links = await q
    .selectFrom('authorizationPermissionSetAssignments')
    .select(['id', 'subjectId', 'subjectType', 'permissionSetKey'])
    .where('subjectId', 'in', [id, '*'])
    .orderBy('id')
    .execute();
  // Include inherited roles, which need not have a direct assignment.
  const roles = await q
    .selectFrom('authorizationPermissionSets')
    .select(['key', 'revision'])
    .orderBy('key')
    .execute();
  return JSON.stringify([links, roles]);
}

// This opaque cache discriminator conveys no grants. Evidence endpoints
// still authorize each read independently. Day covers UTC mandate expiry.
export async function accessRevision(
  q: QueryAdapter,
  actor: Actor,
  privateMandate: string | null,
  additionalScope?: unknown,
) {
  if (actor.via || actor.origin) throw new CrmError('forbidden', 403);
  const snapshot = await grantSnapshot(q, actor.id);
  return createHash('sha256')
    .update(
      JSON.stringify([
        actor.id,
        new Date().toISOString().slice(0, 10),
        snapshot,
        privateMandate,
        ...(additionalScope === undefined ? [] : [additionalScope]),
      ]),
    )
    .digest('hex');
}

// Capture the authenticated HTTP actor before resolving native capabilities.
// The caller supplies the same connection as the actual write on recheck.
export async function bindGrants(query: QueryAdapter, userId: string) {
  const revision = await grantSnapshot(query, userId);
  return async (current: QueryAdapter) => {
    if (revision !== (await grantSnapshot(current, userId)))
      throw new CrmError('conflict', 409);
  };
}
export type GrantCheck = Awaited<ReturnType<typeof bindGrants>>;
