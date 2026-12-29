import { commercialScope } from './office-profile-selection.js';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { originals } from './office-native-records.js';
import { profileVisibility } from './office-profile-mandate.js';
import { CrmError, type Entity } from './schema.js';
import { jsonValue } from './values.js';

const marker = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1),
  scope: z.string().min(1),
  draft: z.literal(false),
  personalOnly: z.literal(false).optional(),
  companies: z.array(z.string()),
  contacts: z.array(z.string()),
});

// The directory is scoped to the signed-in person. Never fall back to a
// global list if the last visible assignment was revoked or is incomplete.
export async function crmDirectory(q: QueryAdapter, actor: Actor) {
  const rows = await q
    .selectFrom('officeProfileBindings')
    .select(['id', 'scope', 'config', 'revision'])
    .where('ownerId', '=', actor.id)
    .orderBy('id')
    .execute();
  if (!rows.length) return undefined;
  const visible = await profileVisibility(q, actor);
  const profiles = rows.flatMap((row) => {
    const p = marker.safeParse(jsonValue(row.config)).data;
    if (!p || p.id !== row.id || p.scope !== row.scope || !visible(p.id))
      return [];
    return [{ id: p.id, name: p.name, mandate: p.scope }];
  });
  return {
    profiles,
    single: rows.length === 1 && profiles.length === 1,
    revision: rows.map((r) => [r.id, r.revision, r.scope]),
  };
}

export async function crmReadActor(
  q: QueryAdapter,
  actor: Actor,
  requested?: string,
): Promise<Actor> {
  const directory = await crmDirectory(q, actor);
  if (!directory && requested === undefined) return actor;
  const chosen =
    requested === undefined && directory?.single
      ? directory.profiles[0]
      : directory?.profiles.find((p) => p.id === requested);
  if (requested !== undefined && !chosen) throw new CrmError('forbidden', 403);
  const cache = new Map<Entity, Promise<string[]>>();
  // Use the unmodified actor inside originals: it independently verifies
  // the native grant and mandate before reducing it to this profile's IDs.
  return {
    ...actor,
    recordProfileId: chosen?.id,
    async crmSharedMaster(company) {
      if (!chosen || typeof company !== 'string') return true;
      const linked = await commercialScope(
        q,
        actor,
        { mandate: chosen.mandate, profileId: chosen.id },
        [company],
        [],
      );
      return linked.shared.has(company);
    },
    crmRecordIds(kind) {
      const existing = cache.get(kind);
      if (existing) return existing;
      if (!chosen || kind === 'leads') return Promise.resolve([]);
      const ids = originals(
        q,
        actor,
        { mandate: chosen.mandate, profileId: chosen.id },
        kind,
        undefined,
        undefined,
        true, // Include only follow-ups with an explicit same-profile link.
      ).then((rows) => [...rows.keys()]);
      cache.set(kind, ids);
      return ids;
    },
  };
}
