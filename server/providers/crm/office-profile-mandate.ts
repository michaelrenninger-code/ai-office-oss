import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { mandateAccess } from './acquisition-access.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

// Personal and legacy profiles have no C binding. A bound profile, however,
// must still be readable in its original mandate even on a receipt replay.
// Keep this snapshot local to one lookup, never across steps or requests.
export async function profileVisibility(
  q: QueryAdapter,
  actor: Actor,
  id?: string,
  directory?: Map<string, boolean>,
) {
  const bindings = q
    .selectFrom('officeProfileBindings')
    .select(['id', 'ownerId', 'scope', 'config']);
  const rows = await (
    id === undefined
      ? bindings.where('ownerId', '=', actor.id)
      : bindings.where('id', '=', id)
  ).execute();
  const blocked = new Set<string>();
  if (rows.length) {
    const allowed = new Set(
      actor.origin ||
        actor.via ||
        !(await actor.scope.can({
          resource: { type: 'page', id: 'home' },
          action: 'access',
        }))
        ? []
        : (await mandateAccess(q, actor)).read.map((row) => String(row.id)),
    );
    for (const row of rows) {
      const p = jsonValue(row.config);
      const inactive =
        !p || typeof p !== 'object' || !('draft' in p) || p.draft !== false;
      directory?.set(String(row.id), inactive);
      if (
        (inactive && !directory) ||
        row.ownerId !== actor.id ||
        !allowed.has(String(row.scope)) ||
        !p ||
        typeof p !== 'object' ||
        !('id' in p) ||
        !('scope' in p) ||
        p.id !== row.id ||
        p.scope !== row.scope
      )
        blocked.add(String(row.id));
    }
  }
  return (profileId: string) => !blocked.has(profileId);
}

export async function requireProfileMandate(
  q: QueryAdapter,
  actor: Actor,
  id: string,
) {
  if (!(await profileVisibility(q, actor, id))(id))
    throw new CrmError('forbidden', 403);
}

export async function businessScopeId(
  query: QueryAdapter,
  actor: Actor,
  profileId: string,
) {
  const binding = await query
    .selectFrom('officeProfileBindings')
    .select('scope')
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  return typeof binding?.scope === 'string' ? binding.scope : null;
}
