import type { QueryAdapter } from '@nocobase/db';
import { exampleFlows } from './office-example-flows.js';
import { CrmError } from './schema.js';

// Private legacy profiles can predate the directory. Synthetic starter
// profiles have stable IDs shared by independent, owner-scoped copies.
export async function assertProfileOwner(
  query: QueryAdapter,
  ownerId: string,
  profileId: string,
) {
  if (
    profileId === 'personal' ||
    exampleFlows.some((row) => row.definition.profileId === profileId)
  )
    return;
  const profiles = query
    .selectFrom('officeProfileData')
    .select('ownerId')
    .where('profileId', '=', profileId);
  if (
    !(await profiles.where('ownerId', '=', ownerId).executeTakeFirst()) &&
    (await profiles.where('ownerId', '!=', ownerId).executeTakeFirst())
  )
    throw new CrmError('forbidden', 403);
}
