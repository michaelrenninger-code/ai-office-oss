import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { profileRightsKey } from './office-grants.js';
import { returnDigest } from './office-return-store.js';
import { jsonValue } from './values.js';

const sourceGrant = z.object({
  'Rolle der Testperson': z.enum(['Leser', 'Team', 'Eigentümer']),
  'Aktionen je Profil': z.string(),
});

// Real sources always need an explicit profile grant. The legacy fallback
// for opening the profile editor conveys no authority to read originals.
export async function crmOriginalGrant(
  q: QueryAdapter,
  actorId: string,
  profileId: string,
  ...required: string[]
) {
  const row = await q
    .selectFrom('userPreferences')
    .select(['value', 'updatedAt'])
    .where('userId', '=', actorId)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
  const grant = sourceGrant.safeParse(jsonValue(row?.value)).data;
  if (!grant) return;
  const actions = new Set(
    grant['Aktionen je Profil'].split(',').map((value) => value.trim()),
  );
  if (['Tabelle lesen', ...required].every((action) => actions.has(action)))
    return returnDigest(grant, row?.updatedAt);
}

const activeBinding = z.object({
  id: z.uuid(),
  scope: z.string().min(1),
  draft: z.literal(false),
});

// Treat the active profile binding as part of the proof. A profile can be
// deactivated or rebound without changing its table model or source grants.
export async function crmOriginalBinding(
  q: QueryAdapter,
  actorId: string,
  profileId: string,
) {
  const row = await q
    .selectFrom('officeProfileBindings as binding')
    .innerJoin('officeAcqMandates as mandate', 'binding.scope', 'mandate.id')
    .select([
      'binding.scope',
      'binding.revision',
      'binding.config',
      'mandate.ownerId as mandateOwner',
      'mandate.slug as mandateSlug',
    ])
    .where('binding.id', '=', profileId)
    .where('binding.ownerId', '=', actorId)
    .executeTakeFirst();
  if (!row) return;
  const config = activeBinding.safeParse(jsonValue(row.config)).data;
  if (!config || config.id !== profileId || config.scope !== row.scope) return;
  return {
    scope: config.scope,
    stamp: returnDigest(
      row.config,
      row.revision,
      row.mandateOwner,
      row.mandateSlug,
    ),
  };
}
