import { profileVisibility } from './office-profile-mandate.js';
import { trialRules } from './office-flow-rules.js';
import { z } from 'zod';
import type { DatabaseManager } from '@nocobase/db';
import type { Actor } from './authorization.js';
import type { flowDefinition } from './office-flows.js';
import { jsonValue } from './values.js';
// Preserve the manual editor's authorized configuration catalog. Its synthetic
// draft preview is separate from permission to read records or run a flow.
// This fallback is never persisted and cannot authorize a data source or action.
const designOnlyRights = Object.freeze({
  'Rolle der Testperson': 'Leser',
  'Aktionen je Profil': '',
});
export function permittedPreview(
  d: z.infer<typeof flowDefinition>,
  rights: unknown,
) {
  const grant = z
    .object({
      'Rolle der Testperson': z.enum(['Leser', 'Team', 'Eigentümer']),
      'Aktionen je Profil': z.string(),
    })
    .safeParse(rights);
  if (!grant.success) return false;
  const access = new Set(grant.data['Aktionen je Profil'].split(/,\s*/));
  if (
    d.sourceSettings?.offerMinimumCents !== undefined &&
    ['Tabelle lesen', 'Mailtext', 'Preis'].some((key) => !access.has(key))
  )
    return false;
  const check = d.businessCheck?.id;
  if (
    check &&
    (!access.has('Tabelle lesen') ||
      (check === 'np-antwort' && !access.has('Preis')) ||
      (['np-batch', 'np-calloff'].includes(check) && !access.has('Anhänge')) ||
      ([
        'akquise-ruecklauf',
        'demometal-employer',
        'demometal-follow-up',
        'demometal-project',
        'np-antwort',
      ].includes(check) &&
        !access.has('Mailtext')))
  )
    return false;
  const actions = {
    O1: '',
    O2: 'Tabelle ändern',
    O3: 'Datei ablegen',
    O4: 'Entwurf',
    O5: 'Aufgabe',
    O6: 'Weitergabe',
  };
  const reader = grant.data['Rolle der Testperson'] === 'Leser';
  if (d.goals.some((g) => g !== 'O1' && (reader || !access.has(actions[g]))))
    return false;
  if (
    (d.mapping.length ||
      d.sourceSettings?.readTables.length ||
      d.sourceSettings?.formulaFields?.length) &&
    !access.has('Tabelle lesen')
  )
    return false;
  const mail =
    d.sourceSettings?.origin === 'E-Mail' ||
    /Mail|Antwort fehlt/u.test(d.event) ||
    d.recipe?.values.startKind === 'E-Mail' ||
    /postfach|mailtext/iu.test(d.instructions);
  if (
    mail &&
    (d.sourceSettings?.parts.length
      ? d.sourceSettings.parts
      : ['Mailtext']
    ).some((p) => !access.has(p))
  )
    return false;
  if (
    d.steps?.some((step) => step.scope.includes('Mailtext')) &&
    !access.has('Mailtext')
  )
    return false;
  if (
    (d.documentSkill ||
      /anhänge|anhang|\bpdf\b/iu.test(d.instructions) ||
      d.steps?.some((t) => t.scope.includes('Anhang'))) &&
    !access.has('Anhänge')
  )
    return false;
  if (d.mapping.length && (reader || !access.has('Tabelle ändern')))
    return false;
  if (d.steps?.some((step) => step.pdf) && !access.has('Wissen')) return false;
  return true;
}

export async function profilePermits(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  d: z.infer<typeof flowDefinition>,
  sample?: string,
  activate = false,
  draftPreview = false,
  selectingRules = false,
) {
  if (!(await profileVisibility(db.query(), actor, d.profileId))(d.profileId))
    return false;
  if (d.ruleIds?.length) {
    try {
      await trialRules(
        db,
        actor,
        d,
        (draftPreview || selectingRules) && !activate,
      );
    } catch {
      return false;
    }
  }
  const row = await db
    .query()
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(d.profileId))
    .executeTakeFirst();
  if (!row)
    return (
      (!d.businessCheck || draftPreview) &&
      !sample &&
      !activate &&
      (draftPreview || permittedPreview(d, designOnlyRights))
    );
  const rights = jsonValue(row.value);
  if (!permittedPreview(d, rights)) return false;
  if (!activate) return true;
  const access = rights as Record<string, string>;
  return (
    access['Rolle der Testperson'] !== 'Leser' &&
    access['Aktionen je Profil'].split(/,\s*/).includes('Freigeben')
  );
}

export function documentAccess(rights: unknown) {
  const input = z
    .object({
      'Rolle der Testperson': z.enum(['Leser', 'Team', 'Eigentümer']),
      'Aktionen je Profil': z.string(),
    })
    .safeParse(rights);
  if (!input.success) return;
  const grants = new Set(
    input.data['Aktionen je Profil'].split(',').map((v) => v.trim()),
  );
  if (!grants.has('Anhänge') || !grants.has('Tabelle lesen')) return;
  return {
    prices: grants.has('Preis'),
    role: input.data['Rolle der Testperson'],
    actions: input.data['Aktionen je Profil'],
  };
}
export const profileRightsKey = (profileId: string) =>
  'office.r14.' + profileId + '.5.0';

export async function readDocumentGrant(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
) {
  const row = await db
    .query()
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
  const access = documentAccess(row && jsonValue(row.value));
  // The Users service stores JSON as text. Keep the original value for
  // conditional writes that must stop if the preference changes.
  return access && row ? { access, value: row.value } : undefined;
}

export async function archiveAccess(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
) {
  return (await readDocumentGrant(db, actor, profileId))?.access;
}

type DocumentAccess = NonNullable<ReturnType<typeof documentAccess>>;
export function canConfirmOrder(
  access: DocumentAccess | undefined,
): access is DocumentAccess & { role: 'Team' | 'Eigentümer' } {
  if (!access || access.role === 'Leser') return false;
  const actions = new Set(access.actions.split(',').map((v) => v.trim()));
  return ['Mailtext', 'Tabelle ändern', 'Freigeben'].every((a) =>
    actions.has(a),
  );
}

export async function orderConfirmationGrant(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  currentRole: string,
) {
  const grant = await readDocumentGrant(db, actor, profileId);
  if (
    typeof grant?.value === 'string' &&
    canConfirmOrder(grant.access) &&
    grant.access.role === currentRole
  )
    return { value: grant.value, role: grant.access.role };
}
