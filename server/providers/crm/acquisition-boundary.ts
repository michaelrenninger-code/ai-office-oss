import type { QueryAdapter } from '@nocobase/db';
import { jsonValue } from './values.js';

// Planning a first draft cannot take the current mandate offline. Once it
// has ever gone live, archiving or rolling back cannot restore unscoped reads.
export function protectsMandate(row: { status: unknown; history: unknown }) {
  if (row.status !== 'draft') return true;
  const history = jsonValue(row.history);
  return (
    !Array.isArray(history) ||
    !history.length ||
    history.some(
      (entry: unknown) =>
        !entry ||
        typeof entry !== 'object' ||
        !('status' in entry) ||
        entry.status !== 'draft',
    )
  );
}

// The profile-neutral workspace predates project selection. A local profile
// and its saved binding count once. Missing or private bindings cannot supply
// a company mandate. Limit both scans independently for large installations.
export async function legacyAcquisitionScope(
  q: QueryAdapter,
  owner: string,
  profileId?: string,
) {
  const bindings = await q
    .selectFrom('officeProfileBindings')
    .select(['id', 'config'])
    .where('ownerId', '=', owner)
    .limit(2)
    .execute();
  if (bindings.length > 1) return 'blocked';
  const profiles = await q
    .selectFrom('officeProfileData')
    .select('profileId')
    .where('ownerId', '=', owner)
    .limit(2)
    .execute();
  const ids = new Set([
    ...bindings.map((x) => x.id),
    ...profiles.map((x) => x.profileId),
  ]);
  if (!ids.size) return 'empty';
  if (
    ids.size > 1 ||
    !bindings.length ||
    (profileId && profileId !== bindings[0].id)
  )
    return 'blocked';
  const config = jsonValue(bindings[0].config);
  if (
    !config ||
    typeof config !== 'object' ||
    !('id' in config) ||
    config.id !== bindings[0].id ||
    ('personalOnly' in config && config.personalOnly)
  )
    return 'blocked';
  return 'single';
}
