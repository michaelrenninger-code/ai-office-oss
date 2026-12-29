import {
  chatGrantId,
  chatAuthorization,
  attachmentRights,
  nativeRevision,
  permitsChat,
} from './office-chat-destination.js';
import { chatTargets } from './office-chat.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { AppAuthorization } from '@nocobase/app-plugin-authorization/server';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
} from '@nocobase/db';
import { z } from 'zod';
import type { CrmModelService } from '../../config/ai.js';
import {
  configuredModelServiceDisabled,
  modelServiceDisablePending,
} from '../crm-agents/model-services.js';
import {
  chatModels,
  manualTextDestination,
  modelKeyOf,
  officeModelPolicy,
  officeModelPolicyId,
  type OfficeModelPolicy,
} from '../crm-agents/office-model-policy.js';
import { mandateAccess, mandateOptions } from './acquisition-access.js';
import { crmActor, requireCapability } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import {
  modelAuthorizationId,
  officeModelAuthorization,
} from './office-model-turn.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const identity = z.strictObject({
  personId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/u),
  mandateId: z
    .string()
    .regex(/^(?:[a-f0-9]{64}|personal:[A-Za-z0-9][A-Za-z0-9._:@-]{0,127})$/u),
  profileId: z.union([z.uuid(), z.literal('new-profile')]),
});
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u);
const amount = z.string().regex(/^(0|[1-9][0-9]{0,17})$/u);
const priceRate = z.string().regex(/^(0|[1-9][0-9]{0,11})$/u);
const authorization = officeModelAuthorization.extend({
  ...identity.shape,
  price: officeModelAuthorization.shape.price.extend({
    modelId: z
      .string()
      .max(160)
      .regex(/^[a-z0-9][a-z0-9-]{0,47}\/[A-Za-z0-9][A-Za-z0-9._:@/-]*$/u),
    version: label,
    input: priceRate,
    output: priceRate,
    tools: priceRate,
  }),
  limits: z.strictObject({
    day: amount,
    mandate: amount,
    profile: amount,
    person: amount,
    run: amount,
  }),
});
const commandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    version: z.literal(1),
    purpose: z
      .enum(['developer-plan', 'profile-plan', 'office-chat'])
      .optional(),
    action: z.literal('set'),
    textAttachment: z.literal(true).optional(),
    destination: z.strictObject({ provider: label.max(32), region: label }),
    authorization,
  }),
  z.strictObject({
    version: z.literal(1),
    purpose: z
      .enum(['developer-plan', 'profile-plan', 'office-chat'])
      .optional(),
    action: z.literal('revoke'),
    target: identity,
  }),
]);
type Setup = z.infer<typeof commandSchema>;
type Target = z.infer<typeof identity>;
type Grant = z.infer<typeof officeModelAuthorization>;
type Price = Grant['price'];
type Setting = { id: string; value: unknown; updatedAt: unknown };
type Subject = {
  grantRevision: string;
  profileRevision: unknown;
  mandateOwner: unknown;
  bindingRevision?: unknown;
};

const editorPolicyId = officeModelPolicyId('editor');
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const setupJournal = hash(['office-model-setup-v1', 'sequence']);
const authorizationId = (target: Target, purpose?: Setup['purpose']) =>
  purpose === 'office-chat'
    ? chatGrantId(target.personId, target)
    : modelAuthorizationId(
        { ...target, runId: 'setup', operationId: 'setup' },
        purpose,
      );
// Matches the existing reservation ledger's immutable model/version stream.
const priceStream = (price: Price) =>
  hash(['office-cost-v1', 'price', price.modelId, price.version]);
const settings = (q: QueryAdapter) =>
  q.selectFrom<Setting>('crmSettings').select(['id', 'value', 'updatedAt']);
const setting = (q: QueryAdapter, id: string) =>
  settings(q).where('id', '=', id).executeTakeFirst<Setting>();
const boundedInventory = 1000;

export class OfficeModelSetupError extends Error {
  constructor(
    readonly code:
      | 'INVALID_SETUP'
      | 'SUBJECT_UNAVAILABLE'
      | 'MODEL_UNAVAILABLE'
      | 'POLICY_CONFLICT'
      | 'FOREIGN_AUTHORIZATION'
      | 'PRICE_CONFLICT'
      | 'INVENTORY_LIMIT'
      | 'SETUP_CONFLICT',
  ) {
    super(code);
  }
}

function fail(code: OfficeModelSetupError['code']): never {
  throw new OfficeModelSetupError(code);
}

export function parseOfficeModelSetup(input: unknown): Setup {
  const result = commandSchema.safeParse(input);
  if (!result.success) fail('INVALID_SETUP');
  const target =
    result.data.action === 'set'
      ? result.data.authorization
      : result.data.target;
  if (
    (result.data.purpose === 'profile-plan') !==
    (target.profileId === 'new-profile')
  )
    fail('INVALID_SETUP');
  if (
    target.mandateId.startsWith('personal:') &&
    (result.data.purpose !== 'developer-plan' ||
      target.mandateId !== 'personal:' + target.personId)
  )
    fail('INVALID_SETUP');
  if (result.data.action === 'set') {
    if (result.data.textAttachment && result.data.purpose !== 'office-chat')
      fail('INVALID_SETUP');
    const { price, maximum, limits } = result.data.authorization;
    const cost =
      BigInt(price.input) * BigInt(maximum.input) +
      BigInt(price.output) * BigInt(maximum.output);
    if (Object.values(limits).some((limit) => BigInt(limit) < cost))
      fail('INVALID_SETUP');
  }
  return result.data;
}

type Context = {
  db: DatabaseManager;
  authorization: Pick<AppAuthorization, 'for'>;
  agents?: Agents;
  configured?: Record<string, CrmModelService>;
  targetDatabase: readonly unknown[];
};

async function subjectIn(
  q: QueryAdapter,
  target: Target,
  actor: ReturnType<typeof crmActor>,
  purpose?: Setup['purpose'],
): Promise<Subject> {
  const grantRevision = await grantSnapshot(q, target.personId);
  // The creation grant covers only free-text planning before a profile exists.
  // Never reuse a grant from an existing profile or an unbound personal scope.
  let profileRevision: unknown = null;
  if (purpose !== 'profile-plan') {
    const profile = await q
      .selectFrom('officeProfileData')
      .select('revision')
      .where('ownerId', '=', target.personId)
      .where('profileId', '=', target.profileId)
      .executeTakeFirst();
    if (
      !profile ||
      !Number.isSafeInteger(Number(profile.revision)) ||
      Number(profile.revision) < 1
    )
      fail('SUBJECT_UNAVAILABLE');
    profileRevision = profile.revision;
  }
  let bindingRevision;
  if (purpose === 'office-chat') {
    const room = (await chatTargets({ query: () => q }, actor)).find(
      (r) =>
        r.choice.kind === 'general' &&
        r.profileId === target.profileId &&
        r.mandateId === target.mandateId,
    );
    if (!room) fail('SUBJECT_UNAVAILABLE');
    bindingRevision = room.choice.id;
  }
  if (purpose === 'developer-plan') {
    const binding = await q
      .selectFrom('officeProfileBindings')
      .select(['scope', 'revision', 'ownerId'])
      .where('id', '=', target.profileId)
      .executeTakeFirst();
    if (
      binding
        ? binding.ownerId !== actor.id || binding.scope !== target.mandateId
        : target.mandateId !== 'personal:' + actor.id
    )
      fail('SUBJECT_UNAVAILABLE');
    if (!binding)
      return {
        grantRevision,
        profileRevision,
        mandateOwner: actor.id,
      };
    bindingRevision = binding.revision;
  }
  const access = await mandateAccess(q, actor);
  const mandate = access.read.find(({ id }) => id === target.mandateId);
  if (!mandate) fail('SUBJECT_UNAVAILABLE');
  const held = mandateOptions(mandate).map(
    ({ value }) =>
      access.assignments.filter(
        ({ permissionSetKey }) => permissionSetKey === value,
      ).length,
  );
  if (
    held.some((count) => count > 1) ||
    (held[2] && (held[0] || held[1] || mandate.ownerId === actor.id))
  )
    fail('SUBJECT_UNAVAILABLE');
  return {
    grantRevision,
    profileRevision,
    mandateOwner: mandate.ownerId,
    ...(purpose && { bindingRevision }),
  };
}

async function verifyNative(
  context: Context,
  desired: Extract<Setup, { action: 'set' }>,
) {
  const { agents, db, configured } = context;
  const modelId = desired.authorization.price.modelId;
  const name = modelId.slice(0, modelId.indexOf('/'));
  if (!agents || configuredModelServiceDisabled(configured, name))
    fail('MODEL_UNAVAILABLE');
  try {
    const query = db.query();
    // The setup process registers native services without running startup.
    // Its fresh Agents instance cannot see another process's in-memory deny.
    if (await modelServiceDisablePending(query, name))
      fail('MODEL_UNAVAILABLE');
    const first = await nativeRevision(query, name);
    const offers = (await chatModels(agents)).filter(
      (model) => modelKeyOf(model) === modelId,
    );
    if (
      !first?.enabled ||
      first.provider !== desired.destination.provider ||
      offers.length !== 1 ||
      offers[0].provider !== first.provider
    )
      fail('MODEL_UNAVAILABLE');
    // Native local connection resolution checks the stored destination and
    // decryptability when a credential is required. No SDK call or probe.
    const connection = await agents.models.services.connectionFor(
      offers[0],
      'chat',
    );
    const providers = agents.models.providers
      .list()
      .filter(
        (provider) =>
          provider.name === first.provider && provider.kinds.includes('chat'),
      );
    const [provider] = providers;
    if (
      providers.length !== 1 ||
      connection.provider !== provider.name ||
      !(connection.baseUrl || provider.defaultBaseUrl) ||
      (provider.keyRequired && !connection.apiKey)
    )
      fail('MODEL_UNAVAILABLE');
    if (
      !isDeepStrictEqual(first, await nativeRevision(query, name)) ||
      (await modelServiceDisablePending(query, name))
    )
      fail('SETUP_CONFLICT');
    return first;
  } catch (error) {
    if (error instanceof OfficeModelSetupError) throw error;
    return fail('MODEL_UNAVAILABLE');
  }
}

function policyFor(
  row: Setting | undefined,
  desired: Extract<Setup, { action: 'set' }>,
) {
  const {
    destination,
    authorization: { price },
  } = desired;
  const manual = {
    key: price.modelId,
    ...destination,
    contexts: ['manual'],
    dataTypes: ['crm', 'text'],
    tools: [],
  };
  if (!row) {
    return {
      version: 1,
      primary: price.modelId,
      fallbacks: [],
      regions: [destination.region],
      grants: [manual],
    } satisfies OfficeModelPolicy;
  }
  const parsed = officeModelPolicy.safeParse(jsonValue(row.value));
  if (!parsed.success) fail('POLICY_CONFLICT');
  const policy = parsed.data;
  if (
    [policy.primary, ...policy.fallbacks].includes(price.modelId) ||
    policy.grants.some(({ key }) => key === price.modelId)
  ) {
    if (
      !isDeepStrictEqual(
        manualTextDestination(policy, price.modelId),
        destination,
      )
    )
      fail('POLICY_CONFLICT');
    return undefined;
  }
  return {
    ...policy,
    fallbacks: [...policy.fallbacks, price.modelId],
    regions: [...new Set([...policy.regions, destination.region])],
    grants: [...policy.grants, manual],
  };
}

async function checkOtherAuthorizations(
  q: QueryAdapter,
  grant: Grant,
  targetId: string,
  addsPolicy: boolean,
) {
  // Personal authorization ids are SHA-256 text. The length filter skips
  // ordinary settings, and the bound fails closed rather than truncating.
  const rows = await settings(q)
    .where('id', 'like', '_'.repeat(64))
    .where('id', '!=', targetId)
    .orderBy('id')
    .limit(boundedInventory + 1)
    .execute();
  if (rows.length > boundedInventory) fail('INVENTORY_LIMIT');
  for (const row of rows) {
    const local = chatAuthorization.safeParse(jsonValue(row.value)).data
      ?.authorization;
    const other =
      local ?? officeModelAuthorization.safeParse(jsonValue(row.value)).data;
    if (
      !other ||
      (local
        ? authorizationId(other, 'office-chat') !== row.id
        : authorizationId(other) !== row.id &&
          authorizationId(other, 'developer-plan') !== row.id &&
          authorizationId(other, 'profile-plan') !== row.id) ||
      other.price.modelId !== grant.price.modelId
    )
      continue;
    if (addsPolicy && !local) fail('FOREIGN_AUTHORIZATION');
    if (
      other.price.version === grant.price.version &&
      !isDeepStrictEqual(other.price, grant.price)
    )
      fail('PRICE_CONFLICT');
  }
}

async function saveSetting(
  q: QueryAdapter,
  id: string,
  value: unknown,
  previous: Setting | undefined,
) {
  const data = {
    value: JSON.stringify(value),
    updatedAt: new Date().toISOString(),
  };
  if (previous) {
    const changed = await q
      .updateTable('crmSettings')
      .set(data)
      .where('id', '=', id)
      .where('updatedAt', '=', previous.updatedAt)
      .execute();
    if (changed.updatedCount !== 1) fail('SETUP_CONFLICT');
  } else {
    await q
      .insertInto('crmSettings')
      .values({ id, ...data })
      .execute();
  }
}

export type OfficeModelSetupResult = {
  action: Setup['action'];
  status: 'preview' | 'applied' | 'unchanged';
  approval: string;
  effects: {
    authorization: 'set' | 'revoke' | 'unchanged';
    editorPolicy: 'extend' | 'unchanged';
    price: 'pin' | 'unchanged';
  };
};

export async function officeModelSetup(
  context: Context,
  input: unknown,
  confirmed?: string,
): Promise<OfficeModelSetupResult> {
  const desired = parseOfficeModelSetup(input);
  const target =
    desired.action === 'set' ? desired.authorization : desired.target;
  const targetId = authorizationId(target, desired.purpose);
  const chat = desired.purpose === 'office-chat';
  const intent = hash(desired);
  const { db } = context;
  let subject: Subject | undefined;
  let native: Awaited<ReturnType<typeof verifyNative>> | undefined;
  const actor = crmActor(context.authorization, { id: target.personId });
  if (desired.action === 'set') {
    try {
      subject = await subjectIn(db.query(), target, actor, desired.purpose);
      // The server operator approves this plan. A chat recipient only needs the
      // existing profile and home grants, never administrative capabilities.
      if (!chat) await requireCapability(actor, 'manage', 'settings');
    } catch (error) {
      if (error instanceof CrmError) fail('SUBJECT_UNAVAILABLE');
      throw error;
    }
    native = await verifyNative(context, desired);
  }
  try {
    return await db.transaction(async ({ query: q }) => {
      // Read the sequence before reading mutable inputs. A concurrent setup
      // must then either precede these reads or collide on the successor.
      const head =
        confirmed === undefined ? undefined : await ledgerHead(q, setupJournal);
      // A revoked grant leaves no settings row. Version that absence per
      // recipient so restoring after a second withdrawal requires a fresh
      // preview without invalidating unrelated recipients' approvals.
      const journal = chat
        ? hash(['office-chat-setup-v1', targetId])
        : undefined;
      const version = journal
        ? ((await ledgerHead(q, journal))?.revision ?? 0)
        : undefined;
      const row = await setting(q, targetId);
      const previousChat = chat
        ? chatAuthorization.safeParse(jsonValue(row?.value)).data
        : undefined;
      const oldGrant = chat
        ? previousChat?.authorization
        : officeModelAuthorization.safeParse(jsonValue(row?.value)).data;
      if (
        desired.action === 'set' &&
        row &&
        (!oldGrant || authorizationId(oldGrant, desired.purpose) !== targetId)
      )
        fail('SETUP_CONFLICT');
      const grant =
        desired.action === 'set' ? desired.authorization : undefined;
      const price =
        grant?.price ??
        (oldGrant && authorizationId(oldGrant, desired.purpose) === targetId
          ? oldGrant.price
          : undefined);
      const stream = price && priceStream(price);
      const pinned = stream ? await ledgerHead(q, stream) : undefined;
      if (
        grant &&
        pinned &&
        (pinned.kind !== 'cost-price' ||
          !isDeepStrictEqual(pinned.entry, grant.price))
      )
        fail('PRICE_CONFLICT');
      if (
        grant &&
        oldGrant &&
        priceStream(oldGrant.price) === stream &&
        !isDeepStrictEqual(oldGrant.price, grant.price)
      )
        fail('PRICE_CONFLICT');

      const policyRow = grant
        ? await setting(
            q,
            chat ? officeModelPolicyId('assistant') : editorPolicyId,
          )
        : undefined;
      const nextChat =
        chat && desired.action === 'set'
          ? chatAuthorization.parse({
              authorization: desired.authorization,
              ...desired.destination,
              nativeStamp: hash([native]),
              textAttachment: !!desired.textAttachment,
            })
          : undefined;
      if (nextChat) {
        if (!permitsChat(policyRow, nextChat, nextChat.textAttachment))
          fail('POLICY_CONFLICT');
        if (
          nextChat.textAttachment &&
          !(await attachmentRights(q, target.personId, target.profileId))
        )
          fail('SUBJECT_UNAVAILABLE');
      }
      const policy =
        desired.action === 'set' && !chat
          ? policyFor(policyRow, desired)
          : undefined;
      if (grant) {
        if (
          !isDeepStrictEqual(
            subject,
            await subjectIn(q, target, actor, desired.purpose),
          ) ||
          !native ||
          !isDeepStrictEqual(
            native,
            await nativeRevision(q, String(native.name)),
          ) ||
          (await modelServiceDisablePending(q, String(native.name)))
        )
          fail('SETUP_CONFLICT');
        await checkOtherAuthorizations(q, grant, targetId, !!policy);
      }
      if (!grant && stream && !pinned && oldGrant)
        await checkOtherAuthorizations(q, oldGrant, targetId, false);
      const effects: OfficeModelSetupResult['effects'] = {
        authorization: grant
          ? (
              chat
                ? isDeepStrictEqual(previousChat, nextChat)
                : isDeepStrictEqual(oldGrant, grant)
            )
            ? 'unchanged'
            : 'set'
          : row
            ? 'revoke'
            : 'unchanged',
        editorPolicy: policy ? 'extend' : 'unchanged',
        price: stream && !pinned ? 'pin' : 'unchanged',
      };
      const unchanged = Object.values(effects).every(
        (effect) => effect === 'unchanged',
      );
      const approval = hash([
        'office-model-setup-v1',
        context.targetDatabase,
        intent,
        ...(chat ? [version] : []),
        row,
        policyRow,
        pinned,
        subject,
        native,
      ]);
      if (confirmed === undefined)
        return { action: desired.action, status: 'preview', approval, effects };
      const receiptStream = hash([
        'office-model-setup-v1',
        'confirmation',
        confirmed,
      ]);
      const receipt = await ledgerHead(q, receiptStream);
      if (receipt) {
        if (
          receipt.kind !== 'model-setup-confirmation' ||
          !isDeepStrictEqual(receipt.entry, { intent }) ||
          !unchanged
        )
          fail('SETUP_CONFLICT');
        return {
          action: desired.action,
          status: 'unchanged',
          approval: confirmed,
          effects,
        };
      }
      if (approval !== confirmed) fail('SETUP_CONFLICT');
      if (unchanged)
        return {
          action: desired.action,
          status: 'unchanged',
          approval,
          effects,
        };

      // One shared successor fences concurrent setup commands, including
      // additions to the policy and assessments of dormant authorizations.
      await appendLedger(
        q,
        setupJournal,
        (head?.revision ?? 0) + 1,
        'model-setup',
        { approval },
      );
      if (journal && version !== undefined)
        await appendLedger(q, journal, version + 1, 'model-setup', {
          approval,
        });
      if (stream && price && effects.price === 'pin')
        await appendLedger(q, stream, 1, 'cost-price', price);
      if (policy) await saveSetting(q, editorPolicyId, policy, policyRow);
      if (effects.authorization === 'set')
        await saveSetting(q, targetId, nextChat ?? grant, row);
      if (effects.authorization === 'revoke' && row) {
        const deleted = await q
          .deleteFrom('crmSettings')
          .where('id', '=', targetId)
          .where('updatedAt', '=', row.updatedAt)
          .execute();
        if (deleted.deletedCount !== 1) fail('SETUP_CONFLICT');
      }
      await appendLedger(q, receiptStream, 1, 'model-setup-confirmation', {
        intent,
      });
      return { action: desired.action, status: 'applied', approval, effects };
    });
  } catch (error) {
    if (
      error instanceof CrmError ||
      isUniqueConstraintViolation(error) ||
      [
        '40001',
        '40P01',
        'ER_LOCK_DEADLOCK',
        'SQLITE_BUSY',
        'SQLITE_BUSY_SNAPSHOT',
      ].includes((error as NodeJS.ErrnoException)?.code ?? '')
    )
      fail('SETUP_CONFLICT');
    throw error;
  }
}
