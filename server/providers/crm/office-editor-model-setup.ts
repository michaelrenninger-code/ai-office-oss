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
  modelKeyOf,
  officeModelPolicy,
  officeModelPolicyId,
  type OfficeModelPolicy,
} from '../crm-agents/office-model-policy.js';
import { mandateAccess } from './acquisition-access.js';
import { crmActor } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { officeTables } from './office-audit.js';
import {
  editorCountryModelAuthorization,
  editorCountryModelAuthorizationId,
} from './office-editor-model-country.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import {
  OfficeModelSetupError,
  parseOfficeModelSetup,
} from './office-model-setup.js';
import {
  modelAuthorizationId,
  officeModelAuthorization,
} from './office-model-turn.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const modelId = z
  .string()
  .max(160)
  .regex(/^[a-z0-9][a-z0-9-]{0,47}\/[A-Za-z0-9][A-Za-z0-9._:@/-]*$/u);
const ceiling = z.string().regex(/^(0|[1-9][0-9]{0,17})$/u);
const identity = z.strictObject({
  personId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/u),
  mandateId: z.string().regex(/^[a-f0-9]{64}$/u),
  profileId: z.uuid(),
});
const revokePlan = z.strictObject({
  version: z.literal(1),
  action: z.literal('revoke'),
  target: identity,
  expected: z.strictObject({
    modelId,
    priceVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u),
    ceiling,
  }),
});
type NativePlan = ReturnType<typeof parseOfficeModelSetup>;
type Plan = Extract<NativePlan, { action: 'set' }> | z.infer<typeof revokePlan>;
type Target = z.infer<typeof identity>;
type Grant = z.infer<typeof officeModelAuthorization>;
type Authorization = z.infer<typeof editorCountryModelAuthorization>;
type Setting = { id: string; value: unknown; updatedAt: unknown };
type Context = {
  db: DatabaseManager;
  authorization: Pick<AppAuthorization, 'for'>;
  agents?: Agents;
  configured?: Record<string, CrmModelService>;
  targetDatabase: readonly unknown[];
};
const sharedPolicyId = officeModelPolicyId('editor');
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Both administration commands can edit the policy and pin a tariff.
const sharedSetupJournal = hash(['office-model-setup-v1', 'sequence']);
const priceStream = (price: Grant['price']) =>
  hash(['office-cost-v1', 'price', price.modelId, price.version]);
const settings = (q: QueryAdapter) =>
  q.selectFrom<Setting>('crmSettings').select(['id', 'value', 'updatedAt']);
const setting = (q: QueryAdapter, id: string) =>
  settings(q).where('id', '=', id).executeTakeFirst<Setting>();

function fail(code: OfficeModelSetupError['code']): never {
  throw new OfficeModelSetupError(code);
}

function costs({ price, maximum }: Grant) {
  return {
    modelId: price.modelId,
    priceVersion: price.version,
    ceiling: (
      BigInt(price.input) * BigInt(maximum.input) +
      BigInt(price.output) * BigInt(maximum.output)
    ).toString(),
  };
}

export function parseOfficeEditorModelSetup(input: unknown): Plan {
  if (
    input &&
    typeof input === 'object' &&
    'action' in input &&
    input.action === 'revoke'
  ) {
    const plan = revokePlan.safeParse(input);
    if (!plan.success) fail('INVALID_SETUP');
    return plan.data;
  }
  const plan = parseOfficeModelSetup(input);
  if (plan.action !== 'set' || plan.authorization.price.tools !== '0')
    fail('INVALID_SETUP');
  return plan;
}

async function subject(
  q: QueryAdapter,
  target: Target,
  actor: ReturnType<typeof crmActor>,
) {
  const grants = await grantSnapshot(q, actor.id);
  const access = await mandateAccess(q, actor);
  const mandate = access.read.find(
    ({ id, ownerId }) => id === target.mandateId && ownerId === actor.id,
  );
  const profile = await q
    .selectFrom('officeProfileData')
    .select('revision')
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', target.profileId)
    .executeTakeFirst();
  if (
    !mandate ||
    !Number.isSafeInteger(Number(profile?.revision)) ||
    Number(profile?.revision) < 1
  )
    fail('SUBJECT_UNAVAILABLE');
  return {
    grants,
    profileRevision: profile?.revision,
    mandateOwner: mandate.ownerId,
  };
}

function nativeRevision(q: QueryAdapter, name: string) {
  return q
    .selectFrom('agModelServices')
    .select(['name', 'provider', 'enabled', 'updatedAt', 'createdAt'])
    .where('name', '=', name)
    .executeTakeFirst();
}

async function verifyNative(
  { db, agents, configured }: Context,
  desired: Extract<Plan, { action: 'set' }>,
) {
  const id = desired.authorization.price.modelId;
  const name = id.slice(0, id.indexOf('/'));
  if (!agents || configuredModelServiceDisabled(configured, name))
    fail('MODEL_UNAVAILABLE');
  try {
    const q = db.query();
    if (await modelServiceDisablePending(q, name)) fail('MODEL_UNAVAILABLE');
    const native = await nativeRevision(q, name);
    const offers = (await chatModels(agents)).filter(
      (model) => modelKeyOf(model) === id,
    );
    if (
      !native?.enabled ||
      native.provider !== desired.destination.provider ||
      offers.length !== 1 ||
      offers[0].provider !== native.provider
    )
      fail('MODEL_UNAVAILABLE');
    const connection = await agents.models.services.connectionFor(
      offers[0],
      'chat',
    );
    const providers = agents.models.providers
      .list()
      .filter(
        (provider) =>
          provider.name === native.provider && provider.kinds.includes('chat'),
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
      !isDeepStrictEqual(native, await nativeRevision(q, name)) ||
      (await modelServiceDisablePending(q, name))
    )
      fail('SETUP_CONFLICT');
    return native;
  } catch (error) {
    if (error instanceof OfficeModelSetupError) throw error;
    return fail('MODEL_UNAVAILABLE');
  }
}

function countryPolicy(
  row: Setting | undefined,
  desired: Authorization,
): OfficeModelPolicy | undefined {
  const key = desired.grant.price.modelId;
  const rule = {
    key,
    ...desired.destination,
    contexts: ['editor-country'],
    dataTypes: ['text'],
    tools: [],
  };
  if (!row) {
    return {
      version: 1,
      primary: key,
      fallbacks: [],
      regions: [rule.region],
      grants: [rule],
    };
  }
  const policy = officeModelPolicy.safeParse(jsonValue(row.value)).data;
  if (!policy) fail('POLICY_CONFLICT');
  const sameModel = policy.grants.filter((grant) => grant.key === key);
  const existing = sameModel.filter((grant) =>
    grant.contexts.includes('editor-country'),
  );
  const listed = [policy.primary, ...policy.fallbacks].includes(key);
  if (existing.length) {
    if (
      existing.length !== 1 ||
      !listed ||
      !policy.regions.includes(rule.region) ||
      !isDeepStrictEqual(existing[0], rule)
    )
      fail('POLICY_CONFLICT');
    return;
  }
  // Listing a dormant model or admitting a previously disabled region can
  // activate existing rules for other operations. Leave those rules alone.
  if (
    (!listed && sameModel.length) ||
    (!policy.regions.includes(rule.region) &&
      policy.grants.some(({ region }) => region === rule.region))
  )
    fail('POLICY_CONFLICT');
  return {
    ...policy,
    fallbacks: listed ? policy.fallbacks : [...policy.fallbacks, key],
    regions: [...new Set([...policy.regions, rule.region])],
    grants: [...policy.grants, rule],
  };
}

async function inspectOtherGrants(
  q: QueryAdapter,
  grant: Grant,
  targetId: string,
  addsPolicy: boolean,
) {
  const rows = await settings(q)
    .where('id', 'like', '_'.repeat(64))
    .where('id', '!=', targetId)
    .orderBy('id')
    .limit(1001)
    .execute<Setting>();
  if (rows.length > 1000) fail('INVENTORY_LIMIT');
  for (const row of rows) {
    const value = jsonValue(row.value);
    const country =
      editorCountryModelAuthorization.safeParse(value).data?.grant;
    const dedicated =
      country && editorCountryModelAuthorizationId(country) === row.id
        ? country
        : undefined;
    const manual = officeModelAuthorization.safeParse(value).data;
    const ordinary =
      manual &&
      ([undefined, 'developer-plan', 'profile-plan'] as const).some(
        (purpose) =>
          modelAuthorizationId(
            {
              ...manual,
              runId: 'setup',
              operationId: 'setup',
            },
            purpose,
          ) === row.id,
      )
        ? manual
        : undefined;
    const other = dedicated ?? ordinary;
    if (!other || other.price.modelId !== grant.price.modelId) continue;
    if (dedicated && addsPolicy) fail('FOREIGN_AUTHORIZATION');
    if (
      other.price.version === grant.price.version &&
      !isDeepStrictEqual(other.price, grant.price)
    )
      fail('PRICE_CONFLICT');
  }
}

async function writeSetting(
  q: QueryAdapter,
  id: string,
  value: unknown,
  previous?: Setting,
) {
  const data = {
    value: JSON.stringify(value),
    updatedAt: new Date().toISOString(),
  };
  if (!previous) {
    await q
      .insertInto('crmSettings')
      .values({ id, ...data })
      .execute();
    return;
  }
  const result = await q
    .updateTable('crmSettings')
    .set(data)
    .where('id', '=', id)
    .where('updatedAt', '=', previous.updatedAt)
    .execute();
  if (result.updatedCount !== 1) fail('SETUP_CONFLICT');
}

export type OfficeEditorModelSetupResult = {
  action: Plan['action'];
  status: 'preview' | 'applied' | 'unchanged';
  approval: string;
  terms: (ReturnType<typeof costs> & { limits: Grant['limits'] }) | undefined;
  effects: {
    authorization: 'set' | 'revoke' | 'unchanged';
    editorPolicy: 'extend' | 'unchanged';
    price: 'pin' | 'unchanged';
  };
};

export async function officeEditorModelSetup(
  context: Context,
  input: unknown,
  confirmed?: string,
): Promise<OfficeEditorModelSetupResult> {
  const plan = parseOfficeEditorModelSetup(input);
  const { db } = context;
  const target = plan.action === 'set' ? plan.authorization : plan.target;
  const id = editorCountryModelAuthorizationId(target);
  const actor = crmActor(context.authorization, { id: target.personId });
  const wanted: Authorization | undefined =
    plan.action === 'set'
      ? { version: 1, destination: plan.destination, grant: plan.authorization }
      : undefined;
  try {
    const initialSubject = wanted && (await subject(db.query(), target, actor));
    if (
      wanted &&
      !(await officeTables(actor)).some(
        ({ entity, read }) =>
          entity === 'companies' && read.includes('country'),
      )
    )
      fail('SUBJECT_UNAVAILABLE');
    const native =
      plan.action === 'set' ? await verifyNative(context, plan) : undefined;
    const intent = hash(plan);
    return await db.transaction(async ({ query: q }) => {
      const journal =
        confirmed === undefined
          ? undefined
          : await ledgerHead(q, sharedSetupJournal);
      const old = await setting(q, id);
      const existing = editorCountryModelAuthorization.safeParse(
        jsonValue(old?.value),
      ).data;
      if (
        old &&
        (!existing || editorCountryModelAuthorizationId(existing.grant) !== id)
      )
        fail('SETUP_CONFLICT');
      if (
        plan.action === 'revoke' &&
        existing &&
        !isDeepStrictEqual(costs(existing.grant), plan.expected)
      )
        fail('SETUP_CONFLICT');
      const policyRow = wanted && (await setting(q, sharedPolicyId));
      const nextPolicy = wanted && countryPolicy(policyRow, wanted);
      const grant = wanted?.grant;
      const tariffKey = grant && priceStream(grant.price);
      const pinned = tariffKey ? await ledgerHead(q, tariffKey) : undefined;
      if (grant) {
        if (
          !native ||
          !isDeepStrictEqual(initialSubject, await subject(q, target, actor)) ||
          !isDeepStrictEqual(
            native,
            await nativeRevision(q, String(native.name)),
          ) ||
          (await modelServiceDisablePending(q, String(native.name)))
        )
          fail('SETUP_CONFLICT');
        if (
          (pinned &&
            (pinned.kind !== 'cost-price' ||
              !isDeepStrictEqual(pinned.entry, grant.price))) ||
          (existing &&
            priceStream(existing.grant.price) === tariffKey &&
            !isDeepStrictEqual(existing.grant.price, grant.price))
        )
          fail('PRICE_CONFLICT');
        await inspectOtherGrants(q, grant, id, !!nextPolicy);
      }
      const effects: OfficeEditorModelSetupResult['effects'] = {
        authorization: wanted
          ? isDeepStrictEqual(wanted, existing)
            ? 'unchanged'
            : 'set'
          : old
            ? 'revoke'
            : 'unchanged',
        editorPolicy: nextPolicy ? 'extend' : 'unchanged',
        price: tariffKey && !pinned ? 'pin' : 'unchanged',
      };
      const unchanged = Object.values(effects).every(
        (effect) => effect === 'unchanged',
      );
      const reviewed = grant ?? existing?.grant;
      const terms = reviewed && { ...costs(reviewed), limits: reviewed.limits };
      const approval = hash([
        'office-editor-model-setup-v1',
        context.targetDatabase,
        intent,
        old,
        policyRow,
        pinned,
        initialSubject,
        native,
      ]);
      const result = { action: plan.action, approval, effects, terms } as const;
      if (confirmed === undefined) return { ...result, status: 'preview' };
      const receiptKey = hash([
        'office-editor-model-setup-confirmation-v1',
        confirmed,
      ]);
      const receipt = await ledgerHead(q, receiptKey);
      if (receipt) {
        if (
          receipt.kind !== 'model-setup-confirmation' ||
          !isDeepStrictEqual(receipt.entry, { intent }) ||
          !unchanged
        )
          fail('SETUP_CONFLICT');
        return { ...result, approval: confirmed, status: 'unchanged' };
      }
      if (confirmed !== approval) fail('SETUP_CONFLICT');
      if (unchanged) return { ...result, status: 'unchanged' };
      await appendLedger(
        q,
        sharedSetupJournal,
        (journal?.revision ?? 0) + 1,
        'model-setup',
        { approval },
      );
      if (nextPolicy)
        await writeSetting(q, sharedPolicyId, nextPolicy, policyRow);
      if (tariffKey && grant && effects.price === 'pin')
        await appendLedger(q, tariffKey, 1, 'cost-price', grant.price);
      if (effects.authorization === 'set')
        await writeSetting(q, id, wanted, old);
      if (effects.authorization === 'revoke' && old) {
        const deleted = await q
          .deleteFrom('crmSettings')
          .where('id', '=', id)
          .where('updatedAt', '=', old.updatedAt)
          .execute();
        if (deleted.deletedCount !== 1) fail('SETUP_CONFLICT');
      }
      await appendLedger(q, receiptKey, 1, 'model-setup-confirmation', {
        intent,
      });
      return { ...result, status: 'applied' };
    });
  } catch (error) {
    if (error instanceof CrmError) fail('SUBJECT_UNAVAILABLE');
    if (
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
