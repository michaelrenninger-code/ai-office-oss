import { requireProfileMandate } from './office-profile-mandate.js';
import { assertProfileOwner } from './office-profile-owner.js';
import { setTimeout } from 'node:timers/promises';
import { UserPreferenceError } from '@nocobase/app-plugin-users/server';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server/tokens';
import {
  ApiError,
  executeIdempotentMutation,
  mutationDigest,
  mutationReceiptCollection,
} from '@nocobase/app-server/router';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
} from '@nocobase/db';
import type { Application } from '@nocobase/app-server/application';
import { z } from 'zod';
import { requireCapability, type Actor } from './authorization.js';
import type { GrantCheck } from './grant-snapshot.js';
import {
  agentImpact,
  officeAgentImpact,
  officeAgentUses,
  officeAgentUsesByBinding,
  officeAgentUsesFor,
} from './office-editor-store-agent-impact.js';
import {
  officeAgentHistoryVersion,
  readAgentHistory,
  recordAgentVersion,
  restoredAgentDraft,
} from './office-editor-store-agent-history.js';
import { nativeAgentCatalog } from './office-editor-provider-native.js';
import { invalidAgentDraftField } from './office-editor-store-agent-definition.js';
import { fenceFlow } from './office-editor-ledger.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const marker = '__officeAgentRevision';
const slotSchema = z.string().regex(/^[a-f0-9]{12}$/u);
const stamp = z.string().regex(/^[a-f0-9]{64}$/u);
const storedValues = z.record(z.string(), z.string());
const agentValues = storedValues.refine(
  (value) => !Object.hasOwn(value, marker),
);
const profileId = z.union([z.uuid().toLowerCase(), z.literal('personal')]);
export const officeAgentQuery = z.strictObject({ profileId });
export const officeAgentOperationQuery = officeAgentQuery.extend({
  slot: slotSchema,
});
const common = {
  profileId,
  slot: slotSchema,
  expectedUserId: z.string().min(1),
  reviewedImpact: stamp.optional(),
};
export const officeAgentSaveCommand = z.strictObject({
  ...common,
  action: z.literal('save'),
  expected: stamp.nullable(),
  value: agentValues,
  modelStamp: stamp.optional(),
  source: z.strictObject({ slot: slotSchema, stamp }).optional(),
  restoration: z
    .strictObject({
      slot: slotSchema,
      revision: z.number().int().positive(),
      stamp,
      headStamp: stamp,
    })
    .optional(),
});
export const officeAgentCommand = z.discriminatedUnion('action', [
  officeAgentSaveCommand,
  z.strictObject({ ...common, action: z.literal('archive'), expected: stamp }),
]);
export const officeAgentReceipt = z.strictObject({
  slot: slotSchema,
  revision: z.number().int().positive(),
  stamp,
});
const storedReceipt = officeAgentReceipt.extend({ profileId });
const operation = 'officeAgents.change';

export const officeAgentSnapshot = officeAgentReceipt.extend({
  archived: z.boolean(),
  value: storedValues,
  impact: officeAgentImpact,
  history: z.array(officeAgentHistoryVersion),
});
type Snapshot = Omit<z.infer<typeof officeAgentSnapshot>, 'impact' | 'history'>;
type Command = z.infer<typeof officeAgentCommand>;

const prefixFor = (id: string) => 'office.r14.' + id + '.1.0.';
const archiveFor = (id: string) => 'office.r14.' + id + '.archive.1.0';

async function readAgents(q: QueryAdapter, owner: string, id: string) {
  const prefix = prefixFor(id);
  const archiveKey = archiveFor(id);
  const rows = await q
    .selectFrom('userPreferences')
    .select(['id', 'key', 'value', 'updatedAt'])
    .where('userId', '=', owner)
    .where((eb) =>
      eb.or([eb('key', '=', archiveKey), eb('key', 'like', prefix + '%')]),
    )
    .orderBy('key')
    .execute();
  // The legacy preference API accepted arbitrary JSON for the archive key.
  // Read each marker independently and preserve unrelated entries when writing.
  const archive =
    z
      .record(z.string(), z.unknown())
      .safeParse(jsonValue(rows.find((row) => row.key === archiveKey)?.value))
      .data ?? {};
  const agents: Snapshot[] = [];
  for (const row of rows) {
    if (typeof row.key !== 'string' || !row.key.startsWith(prefix)) continue;
    const slot = slotSchema.safeParse(row.key.slice(prefix.length)).data;
    const values = storedValues.safeParse(jsonValue(row.value)).data;
    if (!slot || !values) continue;
    const rawRevision = Number(values[marker]);
    const revision =
      Number.isSafeInteger(rawRevision) && rawRevision >= 1 ? rawRevision : 1;
    const archived = archive[slot] === '1';
    const value = { ...values };
    delete value[marker];
    agents.push({
      slot,
      revision,
      archived,
      value,
      stamp: mutationDigest([
        row.id,
        row.updatedAt instanceof Date
          ? row.updatedAt.toISOString()
          : String(row.updatedAt),
        values,
        archived,
      ]),
    });
  }
  return { agents, archive };
}

async function authorize(actor: Actor) {
  if (!actor.id || actor.origin || actor.via)
    throw new CrmError('forbidden', 403);
  await requireCapability(actor, 'manage', 'settings');
}

// The proposal path reads this exact personal draft inventory and uses the
// same settings capability. It does not expose the inventory to a producer.
export async function inspectOfficeAgentDrafts(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profile: string,
) {
  await authorize(actor);
  await requireProfileMandate(db.query(), actor, profile);
  return readAgents(db.query(), actor.id, profile);
}

export const agentCatalog = z.object({
  agents: z.array(officeAgentSnapshot),
  models: z.object({ stamp, aliases: z.array(z.string()) }).optional(),
});

export async function listOfficeAgents(
  db: DatabaseManager,
  actor: Actor,
  id: string,
) {
  const q = db.query();
  const { agents } = await inspectOfficeAgentDrafts(db, actor, id);
  const [uses, history] = await Promise.all([
    officeAgentUsesByBinding(q, actor.id, id, agents),
    readAgentHistory(q, actor.id, id),
  ]);
  return agents.map((agent) => ({
    ...agent,
    impact: agentImpact(officeAgentUsesFor(uses, agent)),
    history: history.get(agent.slot) ?? [],
  }));
}

export function validateOfficeAgentDraft(
  value: Record<string, string>,
  slot: string,
  agents: readonly Snapshot[],
) {
  const invalid = invalidAgentDraftField(
    value,
    agents.find((agent) => agent.slot === slot)?.value,
  );
  if (invalid) throw new CrmError('invalidInput', 400, invalid);
  if (
    agents.some(
      (agent) =>
        !agent.archived &&
        agent.slot !== slot &&
        agent.value.Name?.trim() === value.Name.trim(),
    )
  )
    throw new CrmError('invalidInput', 400, 'Name');
}

export async function confirmedOfficeAgentChange(
  db: DatabaseManager,
  actor: Actor,
  subject: z.infer<typeof officeAgentOperationQuery>,
  key: string,
) {
  await authorize(actor);
  await requireProfileMandate(db.query(), actor, subject.profileId);
  const row = await db
    .query()
    .selectFrom(mutationReceiptCollection)
    .select('result')
    .where('id', '=', mutationDigest([actor.id, operation, key]))
    .where('expiresAt', '>', new Date())
    .executeTakeFirst();
  const result = storedReceipt.safeParse(jsonValue(row?.result)).data;
  if (result?.profileId !== subject.profileId || result.slot !== subject.slot)
    return null;
  return { slot: result.slot, revision: result.revision, stamp: result.stamp };
}

function conflict(): never {
  throw new CrmError('conflict', 409);
}

function restorationConflict(): never {
  throw new ApiError({
    status: 'ABORTED',
    domain: 'crm',
    reason: 'OFFICE_AGENT_RESTORE_CHANGED',
    message:
      'Review the current source before restoring an Office agent draft.',
  });
}

async function validateRestoration(
  q: QueryAdapter,
  owner: string,
  input: Extract<Command, { action: 'save' }>,
  agents: Snapshot[],
) {
  const requested = input.restoration;
  if (!requested) return;
  if (
    input.source ||
    input.expected !== null ||
    !restoredAgentDraft.safeParse(input.value).success
  )
    throw new CrmError('invalidInput', 400);
  const head = agents.find((agent) => agent.slot === requested.slot);
  if (!head || head.stamp !== requested.headStamp) restorationConflict();
  const versions =
    (await readAgentHistory(q, owner, input.profileId, head.slot)).get(
      head.slot,
    ) ?? [];
  const previous = versions.find(
    (version) =>
      version.revision === requested.revision &&
      version.stamp === requested.stamp,
  );
  const archivedHead =
    head.archived &&
    head.revision === requested.revision &&
    head.stamp === requested.stamp;
  if (!previous && !archivedHead) restorationConflict();

  const name = input.value.Name?.trim().toLowerCase();
  const uses = await officeAgentUses(q, owner, input.profileId, [
    ...agents,
    { value: { Name: input.value.Name } },
  ]);
  if (
    name &&
    ([...agents, ...versions].some(
      ({ value }) => value.Name?.trim().toLowerCase() === name,
    ) ||
      [...uses.keys()].some(
        (boundName) => boundName.trim().toLowerCase() === name,
      ))
  ) {
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      domain: 'crm',
      reason: 'OFFICE_AGENT_RESTORE_NAME_RESERVED',
      message:
        'Use a new name that is not reserved by an Office agent or flow.',
    });
  }
}

export async function changeOfficeAgent(
  app: Application,
  db: DatabaseManager,
  actor: Actor,
  input: Command,
  key: string,
  checkGrants: GrantCheck,
) {
  if (input.expectedUserId !== actor.id) conflict();
  const prefs = app.container.resolve(userPreferencesServiceToken);
  const permitted = async () => {
    await authorize(actor);
    await checkGrants(db.query());
    await requireProfileMandate(db.query(), actor, input.profileId);
  };
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await executeIdempotentMutation({
        connection: db.connection(),
        principal: actor.id,
        operation,
        input,
        key,
        authorize: permitted,
        authorizeReplay: permitted,
        execute: async (transaction) => {
          const q = transaction.query;
          await checkGrants(q);
          await requireProfileMandate(q, actor, input.profileId);
          await assertProfileOwner(q, actor.id, input.profileId);
          // Agent definitions and the shared archive affect saved flow bindings.
          await fenceFlow(q, actor.id, 'profile:' + input.profileId);
          const { agents, archive } = await readAgents(
            q,
            actor.id,
            input.profileId,
          );
          const current = agents.find((agent) => agent.slot === input.slot);
          if (
            (current?.stamp ?? null) !== input.expected ||
            current?.archived ||
            archive[input.slot] === '1'
          )
            conflict();

          if (current) {
            const uses = await officeAgentUsesByBinding(
              q,
              actor.id,
              input.profileId,
              agents,
            );
            const impact = agentImpact(officeAgentUsesFor(uses, current));
            if (
              (input.reviewedImpact || impact.uses.length) &&
              input.reviewedImpact !== impact.stamp
            ) {
              throw new ApiError({
                status: 'ABORTED',
                domain: 'crm',
                reason: 'OFFICE_AGENT_IMPACT_CHANGED',
                message:
                  'Review the current Office flow references before confirming this agent change.',
              });
            }
          }
          let value: z.infer<typeof storedValues>;
          if (input.action === 'save') {
            await validateRestoration(q, actor.id, input, agents);
            if (input.source) {
              const source = agents.find(
                (agent) => agent.slot === input.source?.slot,
              );
              if (
                current ||
                !source ||
                source.archived ||
                source.stamp !== input.source.stamp
              )
                conflict();
            }
            value = input.value;
            validateOfficeAgentDraft(value, input.slot, agents);
            const models = await nativeAgentCatalog(
              q,
              actor.id,
              input.profileId,
            );
            if (models?.stamp !== input.modelStamp) conflict();
            if (models && !models.aliases.includes(value.Modell))
              throw new CrmError('invalidInput', 400, 'Modell');
          } else {
            if (!current) conflict();
            value = current.value;
            await prefs.set(
              actor.id,
              archiveFor(input.profileId),
              {
                ...archive,
                [input.slot]: '1',
              },
              transaction,
            );
          }
          if (current)
            await recordAgentVersion(q, actor.id, input.profileId, current);
          await prefs.set(
            actor.id,
            prefixFor(input.profileId) + input.slot,
            {
              ...value,
              [marker]: String((current?.revision ?? 0) + 1),
            },
            transaction,
          );
          const saved = (
            await readAgents(q, actor.id, input.profileId)
          ).agents.find((agent) => agent.slot === input.slot);
          if (!saved) throw new Error('Missing agent after save.');
          return {
            profileId: input.profileId,
            slot: saved.slot,
            revision: saved.revision,
            stamp: saved.stamp,
          };
        },
      });
      const { slot, revision, stamp } = result.data;
      return { slot, revision, stamp };
    } catch (error) {
      if (error instanceof UserPreferenceError)
        throw new CrmError('invalidInput', 400);
      const code =
        error instanceof Error && 'code' in error ? String(error.code) : '';
      const contention =
        isUniqueConstraintViolation(error) ||
        (error instanceof Error && isUniqueConstraintViolation(error.cause)) ||
        [
          '40001',
          '40P01',
          'ER_LOCK_DEADLOCK',
          'SQLITE_BUSY',
          'SQLITE_BUSY_SNAPSHOT',
        ].includes(code);
      if (!contention) throw error;
      if (attempt === 3) conflict();
      await setTimeout(10 * (attempt + 1));
    }
  }
}
