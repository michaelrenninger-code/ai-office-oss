import { createHash } from 'node:crypto';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
} from '@nocobase/db';
import { z } from 'zod';
import {
  modelServiceDisablePending,
  serviceRevoked,
} from '../crm-agents/model-services.js';
import { chatModels } from '../crm-agents/office-model-policy.js';
import type { Actor } from './authorization.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const slotId = z.string().regex(/^(?:[a-f0-9]{12})?$/u);
const proof = z.string().regex(/^[a-f0-9]{64}$/u);
const revision = z.number().int().nonnegative();
export const nativeBindingStatus = z.enum([
  'unbound',
  'current',
  'unavailable',
  'revoked',
]);
export const editorModelTask = z.enum([
  'Dokumente',
  'Vertrieb',
  'Chat',
  'Planung',
  'Freigaben',
]);
const alias = z.enum(['Kompakt', 'Standard', 'Analyse', 'Lokal']);
const nativeCandidate = z.strictObject({
  kind: z.literal('native'),
  modelService: z
    .string()
    .regex(/^[^/\s]+$/u)
    .max(64),
  models: z
    .array(
      z.strictObject({
        alias,
        model: z.string().trim().min(1).max(200),
      }),
    )
    .min(1)
    .max(4)
    .refine(
      (models) =>
        new Set(models.map((entry) => entry.alias)).size === models.length,
    ),
  tasks: z
    .array(editorModelTask)
    .min(1)
    .max(5)
    .refine((tasks) => new Set(tasks).size === tasks.length),
});
const target = { profileId: z.uuid(), slot: slotId };
export const nativeProviderInput = z.discriminatedUnion('action', [
  z.strictObject({ ...target, action: z.literal('read') }),
  z.strictObject({
    ...target,
    action: z.literal('check'),
    candidate: nativeCandidate,
  }),
  z.strictObject({
    ...target,
    action: z.literal('replace'),
    candidate: nativeCandidate,
    evidence: proof,
    expectedRevision: revision,
  }),
  z.strictObject({
    ...target,
    action: z.literal('revoke'),
    expectedRevision: revision,
  }),
]);
const binding = z.strictObject({ candidate: nativeCandidate, snapshot: proof });
const registry = z.record(slotId, binding.nullable());
type Candidate = z.infer<typeof nativeCandidate>;
type Binding = z.infer<typeof binding>;
type Task = z.infer<typeof editorModelTask>;

const stream = (owner: string, profileId: string) =>
  digest(['native-provider', owner, profileId]);

// An absent registry leaves the existing manually authorized model path alone.
// A persisted empty or corrupt registry cannot restore access after withdrawal.
export async function nativeProviderRegistry(
  q: QueryAdapter,
  owner: string,
  profileId: string,
) {
  const record = await ledgerHead(q, stream(owner, profileId));
  if (!record) return;
  return {
    revision: record.revision,
    slots:
      record.kind === 'native-provider'
        ? registry.safeParse(record.entry).data
        : undefined,
  };
}

async function nativeSnapshot(q: QueryAdapter, name: string) {
  const row = await q
    .selectFrom('agModelServices')
    .select(['provider', 'enabled', 'createdAt', 'updatedAt', 'models'])
    .where('name', '=', name)
    .executeTakeFirst();
  if (!row?.enabled || (await modelServiceDisablePending(q, name))) return;
  return { provider: row.provider, stamp: digest(row) };
}

// Re-read from the caller's transaction on each use. A service edit, key
// rotation, deleted/recreated service or pending disable invalidates the probe.
export async function currentNativeBinding(q: QueryAdapter, entry: Binding) {
  const snapshot = await nativeSnapshot(q, entry.candidate.modelService);
  return snapshot?.stamp === entry.snapshot;
}

async function localProbe(
  q: QueryAdapter,
  agents: Agents,
  candidate: Candidate,
) {
  const name = candidate.modelService;
  try {
    const before = await nativeSnapshot(q, name);
    if (!before) return;
    const offers = await chatModels(agents);
    const provider = agents.models.providers
      .list()
      .find(
        (entry) =>
          entry.name === before.provider && entry.kinds.includes('chat'),
      );
    if (!provider) return;
    for (const model of new Set(candidate.models.map((entry) => entry.model))) {
      const offer = offers.find(
        (entry) =>
          entry.modelService === name &&
          entry.model === model &&
          entry.provider === provider.name,
      );
      if (!offer) return;
      const connection = await agents.models.services.connectionFor(
        offer,
        'chat',
      );
      if (
        connection.provider !== provider.name ||
        !(connection.baseUrl || provider.defaultBaseUrl) ||
        (provider.keyRequired && !connection.apiKey)
      )
        return;
    }
    const after = await nativeSnapshot(q, name);
    if (after?.stamp === before.stamp && !serviceRevoked(agents, name))
      return before.stamp;
  } catch {
    // Native errors may carry private connection details.
    return;
  }
}

export async function archivedNativeProviderSlots(
  q: QueryAdapter,
  owner: string,
  profileId: string,
) {
  const row = await q
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', owner)
    .where('key', '=', 'office.r14.' + profileId + '.archive.1.1')
    .executeTakeFirst();
  return z.record(slotId, z.string()).safeParse(jsonValue(row?.value)).data;
}

type NativeInput = z.infer<typeof nativeProviderInput>;
export async function manageNativeProvider(
  db: DatabaseManager,
  actor: Actor,
  input: NativeInput,
  agents: Agents | undefined,
) {
  const { profileId, slot } = input;
  const session = actor.scope?.identity;
  if (
    session?.principal.type !== 'user' ||
    session.principal.id !== actor.id ||
    session.keyScope ||
    !(await actor.scope.can({
      resource: { type: 'settings', id: 'agents.services' },
      action: 'read',
    }))
  )
    throw new CrmError('forbidden', 403);

  const owned = (q: QueryAdapter) =>
    q
      .selectFrom('officeProfileData')
      .select('profileId')
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', profileId)
      .executeTakeFirst();
  const q = db.query();
  if (!(await owned(q))) throw new CrmError('forbidden', 403);
  const initial =
    input.action === 'read'
      ? await nativeProviderRegistry(q, actor.id, profileId)
      : undefined;
  const candidate =
    'candidate' in input ? input.candidate : initial?.slots?.[slot]?.candidate;
  // The native service uses its own database connection. Probe before opening
  // a write transaction and compare the resulting revision inside it.
  const probed =
    agents && candidate && (await localProbe(q, agents, candidate));
  const currentProbe = async (q: QueryAdapter) =>
    probed &&
    candidate &&
    agents &&
    !serviceRevoked(agents, candidate.modelService) &&
    (await nativeSnapshot(q, candidate.modelService))?.stamp === probed
      ? probed
      : undefined;

  try {
    return await db.transaction(async ({ query: q }) => {
      if (!(await owned(q))) throw new CrmError('forbidden', 403);
      const current = await nativeProviderRegistry(q, actor.id, profileId);
      const revision = current?.revision ?? 0;
      const slots = current?.slots ?? {};
      if (current && !current.slots) throw new CrmError('conflict', 409);
      const previous = slots[slot];
      const result = (valid: boolean, models: string[] = []) => ({
        revision,
        valid,
        available: valid && !!models.length,
        models,
      });
      const archived =
        (await archivedNativeProviderSlots(q, actor.id, profileId))?.[slot] ===
        '1';

      if (input.action === 'read') {
        const active =
          previous &&
          !archived &&
          initial?.revision === revision &&
          (await currentProbe(q)) === previous.snapshot;
        const bindingStatus = previous
          ? active
            ? 'current'
            : 'unavailable'
          : previous === null
            ? 'revoked'
            : 'unbound';
        const models = active
          ? previous.candidate.models.map((m) => m.alias)
          : [];
        return {
          ...result(!!active, models),
          bound: !!previous,
          bindingStatus,
          selection: previous?.candidate,
        };
      }
      if (input.action !== 'check' && input.expectedRevision !== revision)
        throw new CrmError('conflict', 409);

      const key = stream(actor.id, profileId);
      if (input.action === 'revoke') {
        if (!previous) throw new CrmError('conflict', 409);
        await appendLedger(q, key, revision + 1, 'native-provider', {
          ...slots,
          [slot]: null,
        });
        return {
          ...result(false),
          revision: revision + 1,
          bound: false,
          bindingStatus: 'revoked' as const,
        };
      }

      const { candidate } = input;
      const snapshot = !archived && (await currentProbe(q));
      const aliases = candidate.models.map((entry) => entry.alias);
      const evidence =
        snapshot && digest([key, slot, revision, candidate, snapshot]);
      if (input.action === 'check')
        return evidence
          ? { ...result(true, aliases), evidence }
          : result(false);
      if (!snapshot || input.evidence !== evidence)
        throw new CrmError('conflict', 409);
      await appendLedger(q, key, revision + 1, 'native-provider', {
        ...slots,
        [slot]: { candidate, snapshot },
      });
      return {
        ...result(true, aliases),
        revision: revision + 1,
        bound: true,
        bindingStatus: 'current' as const,
        selection: candidate,
      };
    });
  } catch (error) {
    if (
      isUniqueConstraintViolation(error) ||
      (error instanceof Error && isUniqueConstraintViolation(error.cause))
    )
      throw new CrmError('conflict', 409);
    throw error;
  }
}

// Only narrows a model already authorized by the caller's task/region policy
// and private cost grant. Include the result in that caller's consent snapshot.
export async function scopedNativeEditorBinding(
  q: QueryAdapter,
  owner: string,
  profileId: string,
  modelId: string,
  task: Task,
  additional: Task[] = [],
): Promise<string | undefined> {
  const current = await nativeProviderRegistry(q, owner, profileId);
  if (!current) return '';
  const archived = await archivedNativeProviderSlots(q, owner, profileId);
  const matching = [];
  for (const [slot, entry] of Object.entries(current.slots ?? {})) {
    if (!entry || archived?.[slot] === '1') continue;
    const { candidate } = entry;
    if (
      [task, ...additional].every((required) =>
        candidate.tasks.includes(required),
      ) &&
      candidate.models.some(
        ({ model }) => candidate.modelService + '/' + model === modelId,
      ) &&
      (await currentNativeBinding(q, entry))
    )
      matching.push([slot, entry]);
  }
  if (matching.length) return digest([current.revision, matching]);
}

// Resolve only model classes, never exposing service configuration to the editor.
// A class with two different backing models requires an explicit provider edit.
export async function nativeAgentCatalog(
  q: QueryAdapter,
  owner: string,
  profileId: string,
) {
  const registry = await nativeProviderRegistry(q, owner, profileId);
  if (!registry) return;
  const archived = await archivedNativeProviderSlots(q, owner, profileId);
  const matches = new Map<string, Set<string>>();
  for (const [slot, entry] of Object.entries(registry.slots ?? {})) {
    if (
      !entry ||
      archived?.[slot] === '1' ||
      !(await currentNativeBinding(q, entry))
    )
      continue;
    for (const { alias, model } of entry.candidate.models) {
      const ids = matches.get(alias) ?? new Set<string>();
      ids.add(entry.candidate.modelService + '/' + model);
      matches.set(alias, ids);
    }
  }
  const aliases = [...matches]
    .filter(([, ids]) => ids.size === 1)
    .map(([name]) => name)
    .sort();
  return {
    stamp: digest([owner, profileId, registry.revision, aliases]),
    aliases,
  };
}
