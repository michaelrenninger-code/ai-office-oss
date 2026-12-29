import { dailyLibraryName } from '../../../shared/office-flow-modules.js';
import { createHash } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import {
  flowModuleKeys,
  type FlowModuleKey,
} from '../../../shared/office-flow-modules.js';
import { bundles, dailyPlans } from './office-daily-library.js';
import { readProfile } from './office-profile.js';
import { inspectOfficeAgentDrafts } from './office-editor-store-agents.js';
import { flowProposalInput } from './office-flow-proposal.js';
import { officeSkills } from './office-steps.js';
import type { Actor } from './authorization.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

// Bundle codes are stable within each library, independent of display names.
const modules: Record<string, FlowModuleKey> = {
  '19': 'acquisition',
  '21': 'acquisition',
  '01': 'orders',
  '03': 'sales',
  '04': 'orders',
  TS: 'orders',
  '13': 'sales',
  '10': 'tasks',
  '11': 'tasks',
  '16': 'contacts',
  '22': 'calendar',
  '25': 'reports',
  '28': 'sales',
  '31': 'orders',
  '34': 'reports',
  '37': 'mail',
  '40': 'tasks',
  '43': 'documents',
  '44': 'general',
};
type Skill = (typeof officeSkills)[number];
const skills: Record<keyof typeof bundles, Record<string, Skill>> = {
  DEMOMETAL: {
    '01': 'Recherche',
    '05': 'Recherche',
    '07': 'Abgleich',
    '08': 'Extraktion',
    '11': 'Formulierung',
    '12': 'Abgleich',
  },
  DEMOPOLY: {
    '19': 'Recherche',
    '21': 'Formulierung',
    '01': 'Extraktion',
    '03': 'Abgleich',
    '04': 'Abgleich',
    '13': 'Abgleich',
    '10': 'Extraktion',
    '16': 'Extraktion',
    '22': 'Abgleich',
    '25': 'Formulierung',
    '28': 'Formulierung',
    '34': 'Abgleich',
    '37': 'Formulierung',
    '40': 'Abgleich',
    '44': 'Abgleich',
  },
};
// Scoped UUIDv8 avoids parallel installs racing into two different records.
// Registry IDs grant no access. Each proposal still requires the live actor,
// current profile, selected agent slot and normal revision-zero confirmation.
function identity(parts: string[]) {
  const h = createHash('sha256')
    .update(JSON.stringify(['office-daily-v1', ...parts]))
    .digest('hex');
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    '8' + h.slice(13, 16),
    'a' + h.slice(17, 20),
    h.slice(20, 32),
  ].join('-');
}
export const dailyQuery = z.strictObject({ profileId: z.uuid() });
export const dailyCatalog = z.object({
  profileId: z.uuid(),
  profileName: z.string(),
  plans: z.array(
    z.object({
      flowId: z.uuid(),
      name: z.string(),
      moduleKey: z.enum(flowModuleKeys),
      kind: z.enum(['workflow', 'automation', 'chat']),
      instructions: z.string(),
      skill: z.enum(officeSkills).optional(),
      existing: z.boolean(),
      choices: z.array(
        z.object({ agent: z.string(), input: flowProposalInput }),
      ),
    }),
  ),
});
export type DailyCatalog = z.infer<typeof dailyCatalog>;

export async function officeDailySetup(
  db: DatabaseManager,
  actor: Actor,
  profileId: string,
): Promise<DailyCatalog> {
  if (actor.origin || actor.via || actor.scope.identity.keyScope)
    throw new CrmError('forbidden', 403);
  const profile = await readProfile(db, actor, profileId);
  const info = profile.model.info;
  if (
    !info ||
    info.private ||
    profile.role !== 'Eigentümer' ||
    !profile.revision
  )
    throw new CrmError('forbidden', 403);
  const profileName = info.name;
  // This picks a starter library only, never a target profile or a grant.
  const library = dailyLibraryName(profileName);
  if (library !== 'DEMOMETAL' && library !== 'DEMOPOLY')
    return { profileId, profileName, plans: [] };
  const q = db.query();
  const saved = await q
    .selectFrom('officeFlowVersions')
    .select(['flowId', 'definition'])
    .where('ownerId', '=', actor.id)
    .execute();
  const used = new Set<string>();
  const titles = new Set<string>();
  for (const row of saved) {
    used.add(String(row.flowId));
    const d = z
      .object({ profileId: z.string(), name: z.string() })
      .safeParse(jsonValue(row.definition)).data;
    if (d?.profileId === profileId) titles.add(d.name.trim().toLowerCase());
  }
  const { agents } = await inspectOfficeAgentDrafts(db, actor, profileId);
  const plans = bundles[library].map(([kind, name, sequence]) => {
    const codes = sequence.split(' ');
    const first = codes[0];
    const moduleKey = library === 'DEMOMETAL' ? 'acquisition' : modules[first];
    const skill = skills[library][first];
    if (!moduleKey || (!skill && kind !== 'automation'))
      throw new CrmError('conflict', 409);
    const instructions = codes
      .map((c) => dailyPlans[library].find((p) => p[0] === c)![2])
      .join(' ');
    const key = [actor.id, profileId, library, first];
    const flowId = identity(key);
    const existing = used.has(flowId) || titles.has(name.trim().toLowerCase());
    const eligible = agents.filter(
      (a) =>
        !a.archived &&
        a.value.Name &&
        a.value.Skills?.split(',').some((s) => s.trim() === skill) &&
        a.value.Aktionen?.split(',').some((s) => s.trim() === 'lesen'),
    );
    const choices = existing
      ? []
      : (kind === 'automation' ? [undefined] : eligible).map((a) => ({
          agent: a?.value.Name ?? '',
          input: flowProposalInput.parse({
            flowId,
            expectedRevision: 0,
            definition: {
              name,
              kind,
              moduleKey,
              isTemplate: true,
              profileId,
              profileName,
              start: kind === 'chat' ? 'dialog' : 'manual',
              event: '',
              goals: ['O1'],
              mapping: [],
              instructions,
            },
            changes: {
              addSteps: [
                {
                  id: identity([...key, 'read']),
                  changes: a
                    ? {
                        type: 'Agent',
                        agent: 'agent:' + a.slot,
                        action: 'Lesen',
                        skills: [skill],
                        instruction: instructions,
                      }
                    : { type: 'Regel', instruction: instructions },
                },
                {
                  id: identity([...key, 'show']),
                  changes: {
                    type: 'Zielaktion',
                    instruction:
                      'Zeige das Ergebnis mit Fundstelle und offenen Fragen. Keine Außenwirkung.',
                  },
                },
              ],
            },
          }),
        }));
    return {
      flowId,
      name,
      kind,
      moduleKey,
      instructions,
      existing,
      skill,
      choices,
    };
  });
  const fresh = await readProfile(db, actor, profileId);
  if (fresh.revision !== profile.revision || fresh.role !== profile.role)
    throw new CrmError('conflict', 409);
  return dailyCatalog.parse({ profileId, profileName, plans });
}
