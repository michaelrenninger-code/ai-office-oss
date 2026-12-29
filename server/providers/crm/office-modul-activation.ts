import type { flowDefinition } from './office-flows.js';
import { jsonValue } from './values.js';
import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import type { previewReport } from './office-preview.js';

type ObservePreference = (key: string) => void;

// A receipt binds the active revision to this profile's approval policy,
// accounts and senders. Include the absence of a setting and archived slots.
export async function policyStamp(
  query: QueryAdapter,
  owner: string,
  profileId: string,
  observe?: ObservePreference,
) {
  const prefix = 'office.r14.' + profileId + '.';
  const rows = await query
    .selectFrom('userPreferences')
    .select(['key', 'value', 'updatedAt'])
    .where('userId', '=', owner)
    .where('key', 'like', prefix + '%')
    .orderBy('key', 'asc')
    .execute();
  return grantDigest(
    rows
      .filter(
        (row) =>
          typeof row.key === 'string' &&
          /^(?:archive\.)?(?:2\.[01]|3\.0|5\.0|7\.[01])(?:\.|$)/u.test(
            row.key.slice(prefix.length),
          ),
      )
      .map((row) => {
        if (typeof row.key === 'string') observe?.(row.key);
        return [row.key, row.updatedAt, row.value];
      }),
  );
}
// Follow parent keys and explicit relationships, including cycles. Store
// IDs and revisions only, never source content or personal display names.
async function dependencies(
  query: QueryAdapter,
  owner: string,
  profileId: string,
  roots: string[],
) {
  if (!roots.length) return {};
  const row = await query
    .selectFrom('officeProfileData')
    .select('model')
    .where('ownerId', '=', owner)
    .where('profileId', '=', profileId)
    .executeTakeFirst();
  const { profileModel } = await import('./office-profile.js');
  const model = profileModel.safeParse(jsonValue(row?.model));
  if (!model.success) return null;
  const { tables, tableRevisions } = model.data;
  const ids = new Map(tables.map((t) => [t.id, t]));
  const names = new Map(tables.map((t) => [t.name, t.id]));
  const result: Record<string, number> = {};
  const pending = new Set(roots);
  for (const id of pending) {
    const table = ids.get(id);
    if (!table) return null;
    result[id] = tableRevisions?.[id] ?? 0;
    if (table.parent) pending.add(table.parent);
    for (const f of table.fields) {
      if (f.archived || f.type !== 'Beziehung' || !f.options) continue;
      const linked = f.options.relationTableId ?? names.get(f.options.relation);
      if (linked) pending.add(linked);
    }
  }
  return result;
}
const receipt = z.strictObject({
  profileId: z.uuid(),
  revision: z.number().int().positive(),
  sequence: z.number().int().positive(),
  requiresGrant: z.boolean(),
  policyStamp: z.string().optional(),
  dependencies: z.record(z.uuid(), z.number().int().nonnegative()).optional(),
  grantStamp: z.string().optional(),
  positive: z.literal(true),
  foreign: z.literal(true),
  ambiguous: z.literal(true),
  duplicate: z.literal(true),
  empty: z.literal(true),
  revoked: z.literal(true),
  acknowledged: z.array(z.string()),
});
type Activation = Pick<
  z.infer<typeof receipt>,
  'profileId' | 'revision' | 'sequence'
> & {
  flowId: string;
};
function stream(owner: string, flowId: string) {
  return createHash('sha256')
    .update(JSON.stringify(['activation', owner, flowId]))
    .digest('hex');
}
function grantDigest(value: unknown) {
  return createHash('sha256')
    .update(JSON.stringify(value ?? null))
    .digest('hex');
}
function dependencyRoots(definition: z.infer<typeof flowDefinition>) {
  return [
    ...(definition.sourceSettings?.readTables ?? [])
      .filter((key) => key.startsWith('profile:'))
      .map((key) => key.slice(8)),
    ...(definition.sourceSettings?.formulaFields ?? []).map(
      ({ tableId }) => tableId,
    ),
    ...definition.mapping.flatMap((m) =>
      [m.binding?.table, m.sourceBinding?.table].filter(
        (id): id is string => !!id,
      ),
    ),
  ];
}
// A historical activation has no recorded table revisions. Keep unrelated
// definitions usable. Once a relevant table changes, require fresh checks.
async function legacyDependenciesCurrent(
  query: QueryAdapter,
  owner: string,
  activation: Activation,
) {
  const row = await query
    .selectFrom('officeFlowVersions')
    .select('definition')
    .where('ownerId', '=', owner)
    .where('flowId', '=', activation.flowId)
    .where('revision', '=', activation.revision)
    .executeTakeFirst();
  const { flowDefinition: schema } = await import('./office-flows.js');
  const definition = schema.safeParse(jsonValue(row?.definition));
  if (!definition.success || definition.data.profileId !== activation.profileId)
    return false;
  const current = await dependencies(
    query,
    owner,
    activation.profileId,
    dependencyRoots(definition.data),
  );
  return (
    !!current && Object.values(current).every((revision) => revision === 0)
  );
}
export async function recordActivation(
  query: QueryAdapter,
  owner: string,
  activation: Activation,
  checks: z.infer<typeof previewReport>,
  acknowledged: string[],
  definition: z.infer<typeof flowDefinition>,
) {
  const { profileId, revision, sequence, flowId } = activation;
  const grant = await query
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', owner)
    .where('key', '=', 'office.r14.' + profileId + '.5.0')
    .executeTakeFirst();
  const roots = dependencyRoots(definition);
  const entry = receipt.parse({
    dependencies: await dependencies(query, owner, profileId, roots),
    profileId,
    revision,
    sequence,
    policyStamp: await policyStamp(query, owner, profileId),
    requiresGrant: !!grant,
    grantStamp: grant ? grantDigest(grant.value) : undefined,
    acknowledged,
    positive: checks.ok,
    foreign: checks.foreign,
    ambiguous: checks.ambiguous,
    duplicate: checks.duplicate,
    empty: checks.empty,
    revoked: checks.revoked,
  });
  await appendLedger(
    query,
    stream(owner, flowId),
    sequence,
    'activation',
    entry,
  );
}
export async function activationCurrent(
  query: QueryAdapter,
  owner: string,
  activation: Activation,
  observe?: ObservePreference,
) {
  const head = await ledgerHead(query, stream(owner, activation.flowId));
  // Older activations predate receipts and still undergo the current profile checks.
  if (!head) return legacyDependenciesCurrent(query, owner, activation);
  const entry = receipt.safeParse(head.entry);
  if (
    !entry.success ||
    head.kind !== 'activation' ||
    head.revision !== activation.sequence ||
    entry.data.sequence !== activation.sequence ||
    entry.data.profileId !== activation.profileId ||
    entry.data.revision !== activation.revision
  )
    return false;
  if (
    entry.data.policyStamp &&
    entry.data.policyStamp !==
      (await policyStamp(query, owner, activation.profileId, observe))
  )
    return false;
  const recorded = entry.data.dependencies;
  if (recorded) {
    const current = await dependencies(
      query,
      owner,
      activation.profileId,
      Object.keys(recorded),
    );
    if (
      !current ||
      Object.keys(current).length !== Object.keys(recorded).length ||
      Object.entries(recorded).some(
        ([id, revision]) => current[id] !== revision,
      )
    )
      return false;
  }
  if (!recorded && !(await legacyDependenciesCurrent(query, owner, activation)))
    return false;
  if (!entry.data.requiresGrant) return true;
  const grant = await query
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', owner)
    .where('key', '=', 'office.r14.' + activation.profileId + '.5.0')
    .executeTakeFirst();
  return (
    !!grant &&
    (!entry.data.grantStamp ||
      grantDigest(grant.value) === entry.data.grantStamp)
  );
}

export async function requiresPriorGrant(
  query: QueryAdapter,
  owner: string,
  flowId: string,
  profileId: string,
) {
  const head = await ledgerHead(query, stream(owner, flowId));
  if (!head) return false;
  const parsed = receipt.safeParse(head.entry);
  return (
    !parsed.success ||
    parsed.data.profileId !== profileId ||
    parsed.data.requiresGrant
  );
}
