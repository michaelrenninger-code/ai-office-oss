import type { QueryAdapter } from '@nocobase/db';
import { type Actor, conditions, requireCapability } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { canInspectManualImpact } from './office-manual-context.js';
import {
  manualImpactLinks,
  preferenceImpactProfile,
} from './office-manual-impact-store.js';
import { CrmError } from './schema.js';

export type Impact = {
  coverage: 'unknown' | 'partial' | 'complete';
  items: { id: string; title: string }[];
};
const unknown = (): Impact => ({ coverage: 'unknown', items: [] });
const unavailable = (error: unknown) =>
  error instanceof CrmError && [401, 403, 404, 409].includes(error.status);

// Capture native authorization before opening the write transaction. The
// returned reader never consults native authorization outside the supplied
// query, and takes its candidate set and grant fence from that query.
export async function preparePreferenceImpact(
  q: QueryAdapter,
  actor: Actor,
  key: string,
): Promise<(tx: QueryAdapter) => Promise<Impact>> {
  const identity = actor.scope?.identity;
  const empty = async () => unknown();
  if (
    !preferenceImpactProfile(key) ||
    !actor.id ||
    actor.origin ||
    actor.via ||
    actor.quiet ||
    identity?.principal?.type !== 'user' ||
    identity.principal.id !== actor.id ||
    identity.keyScope
  )
    return empty;

  // Ignore precomputed capabilities and decisions supplied by the caller.
  const reader: Actor = {
    id: actor.id,
    locale: actor.locale,
    scope: actor.scope,
  };
  try {
    const grants = await grantSnapshot(q, actor.id);
    await requireCapability(reader, 'manage', 'settings');
    const companies = await conditions(reader, 'companies', 'read');
    const contacts = await conditions(reader, 'contacts', 'read').catch(
      (error: unknown) => {
        if (!unavailable(error)) throw error;
      },
    );
    reader.capabilities = { 'settings.manage': true };

    return async (tx) => {
      try {
        if ((await grantSnapshot(tx, reader.id)) !== grants) return unknown();
        const linked = await manualImpactLinks(tx, reader.id, key);
        const items: Impact['items'] = [];
        for (const candidate of linked) {
          const access =
            candidate.context.entity === 'contacts' ? contacts : companies;
          if (!access) continue;
          try {
            if (
              await canInspectManualImpact(
                tx,
                reader,
                candidate,
                access,
                companies,
              )
            )
              items.push({
                id: candidate.runId,
                title: `Vorgang ${candidate.runId.slice(0, 8)} · Ablaufrevision ${candidate.revision}`,
              });
          } catch (error) {
            if (!unavailable(error)) throw error;
          }
          if (items.length === 20) break;
        }
        if (!items.length || (await grantSnapshot(tx, reader.id)) !== grants)
          return unknown();
        // Historical runs and uncaptured preference uses cannot be enumerated.
        return { coverage: 'partial', items };
      } catch (error) {
        if (!unavailable(error)) throw error;
        return unknown();
      }
    };
  } catch (error) {
    if (!unavailable(error)) throw error;
    return empty;
  }
}

export async function inspectPreferenceImpact(
  q: QueryAdapter,
  actor: Actor,
  key: string,
): Promise<Impact> {
  const inspect = await preparePreferenceImpact(q, actor, key);
  return inspect(q);
}
