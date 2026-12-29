import { modelServiceDisablePending } from '../crm-agents/model-services.js';
import { z } from 'zod';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { ChatTarget } from './office-chat.js';
import { profileRightsKey } from './office-grants.js';
import { officeModelAuthorization } from './office-model-turn.js';
import { jsonValue } from './values.js';
import { createHash } from 'node:crypto';
import {
  modelKeyOf,
  officeModelPolicy,
  chatModels,
  officeModelPolicyId,
  resolveOfficeModels,
} from '../crm-agents/office-model-policy.js';
function hash(...values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}
// A developer, editor or audit grant cannot authorize conversational data.
export function chatGrantId(
  owner: string,
  target: Pick<ChatTarget, 'profileId' | 'mandateId'>,
) {
  return hash('office-chat', owner, target.mandateId, target.profileId);
}

export const chatAuthorization = z.strictObject({
  authorization: officeModelAuthorization,
  provider: z.string().min(1),
  region: z.string().min(1),
  nativeStamp: z.string().regex(/^[a-f0-9]{64}$/),
  textAttachment: z.boolean(),
});
export function permitsChat(
  policyRow: { value: unknown } | undefined,
  approval: z.infer<typeof chatAuthorization>,
  attachment: boolean,
  projectEvidence = false,
  projectMailEvidence = false,
) {
  if (!policyRow) return !projectEvidence && !projectMailEvidence;
  const policy = officeModelPolicy.safeParse(jsonValue(policyRow.value)).data;
  const key = approval.authorization.price.modelId;
  return (
    !!policy &&
    [policy.primary, ...policy.fallbacks].includes(key) &&
    policy.regions.includes(approval.region) &&
    policy.grants.some(
      (g) =>
        g.key === key &&
        g.provider === approval.provider &&
        g.region === approval.region &&
        g.contexts.includes('office-chat') &&
        g.dataTypes.includes('text') &&
        (!attachment || g.dataTypes.includes('document')) &&
        (!projectEvidence || g.dataTypes.includes('crm')) &&
        (!projectMailEvidence || g.dataTypes.includes('mail')),
    )
  );
}

export async function nativeRevision(q: QueryAdapter, name: string) {
  // Native model services do not expose their revision through the catalog.
  // Read only revision metadata. Never read or hash credential fields here.
  return q
    .selectFrom('agModelServices')
    .select(['name', 'provider', 'enabled', 'updatedAt', 'createdAt'])
    .where('name', '=', name)
    .executeTakeFirst();
}

export async function attachmentRights(
  q: QueryAdapter,
  owner: string,
  profileId: string,
) {
  const rights = await q
    .selectFrom('userPreferences')
    .select(['value', 'updatedAt'])
    .where('userId', '=', owner)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
  const grant = z
    .object({
      'Rolle der Testperson': z.enum(['Leser', 'Team', 'Eigentümer']),
      'Aktionen je Profil': z.string(),
    })
    .safeParse(jsonValue(rights?.value)).data;
  if (!grant) return;
  if (
    !grant['Aktionen je Profil']
      .split(',')
      .some((key) => key.trim() === 'Anhänge')
  )
    return;
  return rights;
}
export async function chatPolicy(
  db: Pick<DatabaseManager, 'query'>,
  owner: string,
  target: Pick<ChatTarget, 'profileId' | 'mandateId'>,
  withAttachment: boolean,
  projectEvidence = false,
  projectMailEvidence = false,
) {
  const rights = withAttachment
    ? await attachmentRights(db.query(), owner, target.profileId)
    : undefined;
  if (withAttachment && !rights) return;
  const setting = (key: string) =>
    db
      .query()
      .selectFrom<{ value: unknown; updatedAt: unknown }>('crmSettings')
      .select(['value', 'updatedAt'])
      .where('id', '=', key)
      .executeTakeFirst<{ value: unknown; updatedAt: unknown }>();
  const grantRow = await setting(chatGrantId(owner, target));
  const approval = chatAuthorization.safeParse(jsonValue(grantRow?.value)).data;
  if (!approval || (withAttachment && !approval.textAttachment)) return;
  const grant = approval.authorization;
  if (
    grant.personId !== owner ||
    grant.mandateId !== target.mandateId ||
    grant.profileId !== target.profileId
  )
    return;
  const policy = await setting(officeModelPolicyId('assistant'));
  if (
    !permitsChat(
      policy,
      approval,
      withAttachment,
      projectEvidence,
      projectMailEvidence,
    )
  )
    return;
  const name = grant.price.modelId.split('/')[0];
  const native = await nativeRevision(db.query(), name);
  if (
    !native?.enabled ||
    native.provider !== approval.provider ||
    hash(native) !== approval.nativeStamp ||
    (await modelServiceDisablePending(db.query(), name))
  )
    return;
  return { grant, grantRow, policy, rights, provider: approval.provider };
}
export async function chatDestination(
  db: DatabaseManager,
  agents: Agents,
  owner: string,
  target: Pick<ChatTarget, 'profileId' | 'mandateId'>,
  withAttachment: boolean,
  projectEvidence = false,
  projectMailEvidence = false,
) {
  const approved = await chatPolicy(
    db,
    owner,
    target,
    withAttachment,
    projectEvidence,
    projectMailEvidence,
  );
  if (!approved) return;
  const { grant } = approved;
  const offers = (await chatModels(agents)).filter(
    (m) => modelKeyOf(m) === grant.price.modelId,
  );
  if (offers.length !== 1 || offers[0].provider !== approved.provider) return;
  const selection = await resolveOfficeModels(agents, db, {
    task: 'assistant',
    context: 'office-chat',
    tools: [],
    dataTypes: [
      'text',
      ...(withAttachment ? ['document'] : []),
      ...(projectEvidence ? ['crm'] : []),
      ...(projectMailEvidence ? ['mail'] : []),
    ],
    allowed: [grant.price.modelId],
  });
  if (selection.status !== 'allowed') return;
  const model = selection.models[0];
  if (modelKeyOf(model) !== grant.price.modelId) return;
  return { model, ...approved };
}
