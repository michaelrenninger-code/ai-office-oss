// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  agentsToken,
  type Agents,
} from '@nocobase/app-plugin-agents/server/tokens';
import {
  authorizationToken,
  type AppAuthorization,
} from '@nocobase/app-plugin-authorization/server';
import { bindAppCommand, runAppCommand } from '@nocobase/app-testing/cli';
import {
  createDatabaseManager,
  databaseManagerToken,
  InMemoryCollectionMetadataStore,
  type Row,
} from '@nocobase/db';
import { sqlite, sqliteDriver } from '@nocobase/db-sqlite';
import { ServiceContainer } from '@nocobase/service-provider';
import { afterEach, expect, it, vi } from 'vitest';
import OfficeModelSetup from '../../cli/commands/office-model-setup.js';
import bindings from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import mandates from '../../database/main/migrations/202612240001_office_acquisition.js';
import {
  officeModelPolicyId,
  resolveOfficeModels,
} from '../../server/providers/crm-agents/office-model-policy.js';
import { previewOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import { officeModelSetup } from '../../server/providers/crm/office-model-setup.js';
import {
  modelAuthorizationId,
  officeModelAuthorization,
} from '../../server/providers/crm/office-model-turn.js';
import { jsonValue } from '../../server/providers/crm/values.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

const personId = 'synthetic-person';
const other = 'synthetic-other';
const mandateId = 'a'.repeat(64);
const otherMandate = 'b'.repeat(64);
const modelId = 'local/text-proposal';
const editor = officeModelPolicyId('editor');
const now = '2026-12-26T14:00:00.000Z';
const scope = (profileId: string, person = personId, mandate = mandateId) => ({
  personId: person,
  mandateId: mandate,
  profileId,
  runId: 'synthetic-run',
  operationId: 'synthetic-operation',
});

async function fixture() {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  cleanup.push(() => db.destroy());
  await db.connect();
  const builder = db.builder();
  for (const migration of [profiles, ledger, mandates, bindings])
    await migration.up({ builder } as never);
  for (const [table, fields] of Object.entries({
    user: ['id', 'disabledAt', 'deletedAt'],
    authorizationPermissionSetAssignments: [
      'id',
      'subjectId',
      'subjectType',
      'permissionSetKey',
    ],
    authorizationPermissionSets: ['key', 'revision'],
    crmSettings: ['id', 'value', 'updatedAt'],
    agModelServices: ['name', 'provider', 'enabled', 'createdAt', 'updatedAt'],
  })) {
    await builder.createCollection(table, (collection) => {
      for (const field of fields) {
        if (table === 'agModelServices' && field === 'enabled')
          collection.boolean(field);
        else collection.string(field);
      }
      collection.primary(
        table === 'agModelServices'
          ? 'name'
          : table === 'authorizationPermissionSets'
            ? 'key'
            : 'id',
      );
    });
  }
  const q = db.query();
  const insert = (table: string, value: Row) =>
    q.insertInto(table).values(value).execute();
  const profileId = randomUUID();
  const otherProfile = randomUUID();
  await insert('authorizationPermissionSets', { key: 'root', revision: '1' });
  for (const [id, mandate, profile] of [
    [personId, mandateId, profileId],
    [other, otherMandate, otherProfile],
  ]) {
    await insert('user', { id });
    await insert('authorizationPermissionSetAssignments', {
      id: randomUUID(),
      subjectType: 'user',
      subjectId: id,
      permissionSetKey: 'root',
    });
    await insert('officeAcqMandates', {
      id: mandate,
      ownerId: id,
      slug: id,
      label: 'Synthetic mandate',
      programIndustries: '[]',
    });
    await insert('officeProfileData', {
      ownerId: id,
      profileId: profile,
      revision: 1,
      model: '{}',
    });
  }
  await insert('agModelServices', {
    name: 'local',
    provider: 'ollama',
    enabled: true,
    createdAt: now,
    updatedAt: now,
  });
  const putSetting = (id: string, value: unknown) =>
    insert('crmSettings', { id, value: JSON.stringify(value), updatedAt: now });
  await putSetting('business', { untouched: true });
  await putSetting(officeModelPolicyId('assistant'), { untouched: true });

  const plan = {
    version: 1,
    action: 'set',
    destination: { provider: 'ollama', region: 'local-test' },
    authorization: {
      enabled: true,
      personId,
      mandateId,
      profileId,
      price: { modelId, version: 'v1', input: '2', output: '3', tools: '0' },
      maximum: { input: 4000, output: 100 },
      timeoutMs: 2000,
      limits: {
        day: '30000',
        mandate: '30000',
        profile: '30000',
        person: '30000',
        run: '30000',
      },
    },
  };
  const foreign = {
    ...plan,
    authorization: {
      ...plan.authorization,
      personId: other,
      mandateId: otherMandate,
      profileId: otherProfile,
    },
  };
  const target = { personId, mandateId, profileId };
  const id = modelAuthorizationId(scope(profileId));
  const otherId = modelAuthorizationId(
    scope(otherProfile, other, otherMandate),
  );
  const catalog = vi.fn(async () => ({
    services: [
      {
        name: 'local',
        provider: 'ollama',
        models: [{ kind: 'chat', value: 'text-proposal' }],
      },
    ],
  }));
  const connectionFor = vi.fn(async () => ({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:12345',
    apiKey: null,
  }));
  const external = vi.fn(() => {
    throw new Error('Unexpected model invocation or service mutation');
  });
  const agents = {
    models: {
      gateway: { catalog, languageModel: external },
      providers: {
        list: () => [
          {
            name: 'ollama',
            kinds: ['chat'],
            defaultBaseUrl: null,
            keyRequired: false,
          },
        ],
      },
      services: { connectionFor, check: external, update: external },
    },
  } as unknown as Agents;
  let manage = true;
  const authorization: Pick<AppAuthorization, 'for'> = {
    for: (actorIdentity) =>
      ({
        identity: actorIdentity,
        can: async () => manage,
      }) as unknown as ReturnType<AppAuthorization['for']>,
  };
  const context = {
    db,
    agents,
    authorization,
    targetDatabase: ['synthetic-isolated'],
  };
  const executable = (input: unknown = plan, confirmed?: string) =>
    officeModelSetup(context, input, confirmed);
  const read = async (id: string) =>
    jsonValue(
      (
        await q
          .selectFrom('crmSettings')
          .select('value')
          .where('id', '=', id)
          .executeTakeFirst()
      )?.value,
    );
  return {
    db,
    q,
    id,
    otherId,
    plan,
    foreign,
    target,
    context,
    external,
    connectionFor,
    catalog,
    execute: executable,
    putSetting,
    read,
    profileId,
    settings: () =>
      q.selectFrom('crmSettings').selectAll().orderBy('id').execute(),
    ledger: () =>
      q
        .selectFrom('officeEditorLedger')
        .selectAll()
        .orderBy('stream')
        .orderBy('revision')
        .execute(),
    revokeManage: () => {
      manage = false;
    },
  };
}

it('previews without writes and applies the exact file once, with runtime-readable policy and price', async () => {
  const f = await fixture();
  const before = await f.settings();
  const preview = await f.execute();
  expect(preview).toMatchObject({
    status: 'preview',
    effects: { authorization: 'set', editorPolicy: 'extend', price: 'pin' },
  });
  expect(await f.settings()).toEqual(before);
  expect(await f.ledger()).toEqual([]);
  expect(await f.execute(f.plan, preview.approval)).toMatchObject({
    status: 'applied',
  });
  const applied = await f.settings();
  const established = await f.ledger();
  expect((await f.execute(f.plan, preview.approval)).status).toBe('unchanged');
  expect(await f.settings()).toEqual(applied);
  expect(await f.ledger()).toEqual(established);
  expect(applied.filter(({ id }) => id !== f.id && id !== editor)).toEqual(
    before,
  );

  const grant = officeModelAuthorization.parse(await f.read(f.id));
  expect(grant).toEqual(f.plan.authorization);
  expect(
    await resolveOfficeModels(f.context.agents, f.db, {
      task: 'editor',
      context: 'manual',
      dataTypes: ['crm', 'text'],
      tools: [],
    }),
  ).toEqual({
    status: 'allowed',
    models: [{ modelService: 'local', model: 'text-proposal' }],
  });
  const budget = {
    ...scope(f.profileId),
    price: grant.price,
    limits: grant.limits,
    maximum: { ...grant.maximum, tools: 0, retries: 0 },
  };
  expect(await previewOfficeCost(f.db, budget)).toBe('8300');
  expect(
    await previewOfficeCost(f.db, {
      ...budget,
      price: { ...grant.price, input: '1' },
    }),
  ).toBeNull();
  expect(f.external).not.toHaveBeenCalled();
});

it('binds confirmation to its file, database, native service revision and existing subject rights', async () => {
  const f = await fixture();
  const preview = await f.execute();
  const changed = {
    ...f.plan,
    authorization: { ...f.plan.authorization, timeoutMs: 3000 },
  };
  await expect(f.execute(changed, preview.approval)).rejects.toMatchObject({
    code: 'SETUP_CONFLICT',
  });
  await expect(
    officeModelSetup(
      { ...f.context, targetDatabase: ['different'] },
      f.plan,
      preview.approval,
    ),
  ).rejects.toMatchObject({ code: 'SETUP_CONFLICT' });
  await f.q
    .updateTable('agModelServices')
    .set({ updatedAt: '2026-12-26T14:01:00.000Z' })
    .where('name', '=', 'local')
    .execute();
  await expect(f.execute(f.plan, preview.approval)).rejects.toMatchObject({
    code: 'SETUP_CONFLICT',
  });
  const renewed = await f.execute();
  f.revokeManage();
  await expect(f.execute(f.plan, renewed.approval)).rejects.toMatchObject({
    code: 'SUBJECT_UNAVAILABLE',
  });
  expect(await f.read(f.id)).toBeUndefined();
  expect(await f.ledger()).toEqual([]);
});

it('rejects wildcard identities, mismatched profiles and mandates, ambiguous or revoked services and unbounded prices', async () => {
  const f = await fixture();
  const change = (patch: Record<string, unknown>) => ({
    ...f.plan,
    authorization: { ...f.plan.authorization, ...patch },
  });
  for (const input of [
    { ...f.plan, unexpected: 'REDACTION_CANARY' },
    change({ personId: '*' }),
    change({
      price: { ...f.plan.authorization.price, input: '1000000000000' },
    }),
    change({ limits: { ...f.plan.authorization.limits, run: '1' } }),
  ])
    await expect(f.execute(input)).rejects.toMatchObject({
      code: 'INVALID_SETUP',
    });
  for (const input of [
    change({ profileId: f.foreign.authorization.profileId }),
    change({ mandateId: otherMandate }),
  ])
    await expect(f.execute(input)).rejects.toMatchObject({
      code: 'SUBJECT_UNAVAILABLE',
    });
  const offers = await f.catalog();
  f.catalog.mockResolvedValueOnce({
    services: [...offers.services, ...offers.services],
  });
  await expect(f.execute()).rejects.toMatchObject({
    code: 'MODEL_UNAVAILABLE',
  });
  await expect(
    officeModelSetup(
      { ...f.context, configured: { Local: { enabled: false } } },
      f.plan,
    ),
  ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
  await f.q
    .updateTable('agModelServices')
    .set({ enabled: false })
    .where('name', '=', 'local')
    .execute();
  await expect(f.execute()).rejects.toMatchObject({
    code: 'MODEL_UNAVAILABLE',
  });
  expect(await f.ledger()).toEqual([]);
});

it('does not activate a foreign dormant authorization or replace an existing destination', async () => {
  const f = await fixture();
  await f.putSetting(f.otherId, f.foreign.authorization);
  const before = await f.settings();
  await expect(f.execute()).rejects.toMatchObject({
    code: 'FOREIGN_AUTHORIZATION',
  });
  expect(await f.settings()).toEqual(before);
  expect(await f.ledger()).toEqual([]);

  const legacy = {
    version: 1,
    primary: modelId,
    fallbacks: [],
    regions: ['other-region'],
    grants: [
      {
        key: modelId,
        provider: 'ollama',
        region: 'other-region',
        contexts: ['manual'],
        dataTypes: ['crm', 'text'],
        tools: [],
      },
    ],
  };
  await f.putSetting(editor, legacy);
  await expect(f.execute()).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
  expect(await f.read(editor)).toEqual(legacy);
  expect(await f.read(f.otherId)).toEqual(f.foreign.authorization);
});

it('adds an explicit manual fallback while keeping another model and authorization intact', async () => {
  const f = await fixture();
  const priorModel = 'prior/allowed-model';
  const priorPolicy = {
    version: 1,
    primary: priorModel,
    fallbacks: [],
    regions: ['prior-region'],
    grants: [
      {
        key: priorModel,
        provider: 'ollama',
        region: 'prior-region',
        contexts: ['manual'],
        dataTypes: ['crm', 'text', 'document'],
        tools: [],
      },
    ],
  };
  const foreign = {
    ...f.foreign.authorization,
    price: { ...f.foreign.authorization.price, modelId: priorModel },
  };
  await f.putSetting(editor, priorPolicy);
  await f.putSetting(f.otherId, foreign);
  const preview = await f.execute();
  await f.execute(f.plan, preview.approval);
  expect(await f.read(editor)).toEqual({
    ...priorPolicy,
    fallbacks: [modelId],
    regions: ['prior-region', 'local-test'],
    grants: [
      ...priorPolicy.grants,
      {
        key: modelId,
        provider: 'ollama',
        region: 'local-test',
        contexts: ['manual'],
        dataTypes: ['crm', 'text'],
        tools: [],
      },
    ],
  });
  expect(await f.read(f.otherId)).toEqual(foreign);
});

it('revokes only the named row after account closure and preserves the price and foreign authorization', async () => {
  const f = await fixture();
  const initial = await f.execute();
  await f.execute(f.plan, initial.approval);
  const other = await f.execute(f.foreign);
  await f.execute(f.foreign, other.approval);
  const revoke = { version: 1, action: 'revoke', target: f.target };
  await f.q
    .updateTable('user')
    .set({ disabledAt: now })
    .where('id', '=', personId)
    .execute();
  const preview = await f.execute(revoke);
  expect(preview.effects).toEqual({
    authorization: 'revoke',
    editorPolicy: 'unchanged',
    price: 'unchanged',
  });
  expect(await f.read(f.id)).toEqual(f.plan.authorization);
  const policy = await f.read(editor);
  await f.execute(revoke, preview.approval);
  expect(await f.read(f.id)).toBeUndefined();
  expect(await f.read(f.otherId)).toEqual(f.foreign.authorization);
  expect(await f.read(editor)).toEqual(policy);
  expect((await f.execute(revoke, preview.approval)).status).toBe('unchanged');

  await f.q
    .updateTable('user')
    .set({ disabledAt: null })
    .where('id', '=', personId)
    .execute();
  const reprice = (version: string) => ({
    ...f.plan,
    authorization: {
      ...f.plan.authorization,
      price: { ...f.plan.authorization.price, version, input: '1' },
    },
  });
  await expect(f.execute(reprice('v1'))).rejects.toMatchObject({
    code: 'PRICE_CONFLICT',
  });
  await expect(f.execute(f.plan, initial.approval)).rejects.toMatchObject({
    code: 'SETUP_CONFLICT',
  });
  const next = await f.execute(reprice('v2'));
  expect((await f.execute(reprice('v2'), next.approval)).status).toBe(
    'applied',
  );
});

it('serializes competing additions and keeps the losing confirmation from increasing scope', async () => {
  const f = await fixture();
  const first = await f.execute();
  const second = await f.execute(f.foreign);
  const results = await Promise.allSettled([
    f.execute(f.plan, first.approval),
    f.execute(f.foreign, second.approval),
  ]);
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const failure = results.find((result) => result.status === 'rejected');
  expect(failure).toMatchObject({ reason: { code: 'SETUP_CONFLICT' } });
  expect(
    (await Promise.all([f.read(f.id), f.read(f.otherId)])).filter(Boolean),
  ).toHaveLength(1);
  expect((await f.ledger()).map(({ kind }) => kind).sort()).toEqual([
    'cost-price',
    'model-setup',
    'model-setup-confirmation',
  ]);
});

it('executes the real CLI with a default preview and a confirmed readback, refusing malformed files without boot or leaks', async () => {
  const f = await fixture();
  const directory = await mkdtemp(join(tmpdir(), 'office-model-setup-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'plan.json');
  const link = join(directory, 'link.json');
  await writeFile(path, JSON.stringify(f.plan), { mode: 0o600 });
  await symlink(path, link);
  const container = new ServiceContainer();
  container.instance(databaseManagerToken, f.db);
  container.instance(agentsToken, f.context.agents);
  container.instance(
    authorizationToken,
    f.context.authorization as AppAuthorization,
  );
  const app = {
    container,
    config: new Map([
      [
        'database',
        {
          default: 'main',
          connections: { main: sqlite({ filename: ':memory:' }) },
          drivers: { sqlite: sqliteDriver },
        },
      ],
    ]),
    paths: { deploymentRootDir: directory, storageDir: directory },
    registerProviders: vi.fn(),
    start: vi.fn(() => {
      throw new Error('Unexpected boot');
    }),
    shutdown: async () => {},
  };
  const Bound = bindAppCommand(OfficeModelSetup, {
    rootDir: directory,
    id: 'app:office-model-setup',
    loadRuntime: async () =>
      ({ env: {}, scope: { destroy: async () => {} } }) as never,
    createApp: () => app as never,
  });
  const cli = (extra: string[] = [], file = path) =>
    runAppCommand(Bound, ['--file', file, '--json', ...extra]);
  expect((await cli([], link)).json()).toMatchObject({
    ok: false,
    error: { code: 'INVALID_SETUP' },
  });
  expect(app.registerProviders).not.toHaveBeenCalled();
  const preview = await cli();
  expect(preview.error).toBeUndefined();
  expect(preview.json()).toMatchObject({
    ok: true,
    status: 'success-noop',
    result: { status: 'preview' },
  });
  expect(await f.read(f.id)).toBeUndefined();
  const confirmation = (preview.result as { approval: string }).approval;
  expect(
    (await cli(['--dry-run', '--confirm', confirmation])).json(),
  ).toMatchObject({ ok: false, error: { code: 'INVALID_USAGE' } });
  expect((await cli(['--confirm', confirmation])).json()).toMatchObject({
    ok: true,
    result: { status: 'applied' },
  });
  expect(await f.read(f.id)).toEqual(f.plan.authorization);
  expect(app.start).not.toHaveBeenCalled();
  expect(f.external).not.toHaveBeenCalled();

  await writeFile(
    path,
    JSON.stringify(f.plan).replace(
      '"personId":',
      '"person\\u0049d":"synthetic-other","personId":',
    ),
  );
  expect((await cli()).json()).toMatchObject({
    ok: false,
    error: { code: 'INVALID_SETUP' },
  });

  await writeFile(
    path,
    JSON.stringify({ ...f.plan, unexpected: 'REDACTION_CANARY' }),
  );
  const invalid = await cli();
  expect(invalid.exitCode).toBe(2);
  expect(invalid.json()).toMatchObject({
    ok: false,
    error: { code: 'INVALID_SETUP' },
  });
  expect(invalid.stdout + invalid.stderr).not.toContain('REDACTION_CANARY');
  expect(await f.read(f.id)).toEqual(f.plan.authorization);
});

it('binds preview, grant and revocation separately to developer planning', async () => {
  const f = await fixture();
  const proposal = { ...f.plan, purpose: 'developer-plan' };
  await expect(f.execute(proposal)).rejects.toThrow();
  await f.q
    .insertInto('officeProfileBindings')
    .values({
      id: f.profileId,
      ownerId: personId,
      scope: mandateId,
      revision: 1,
      config: '{}',
    })
    .execute();
  const id = modelAuthorizationId(scope(f.profileId), 'developer-plan');
  const manual = await f.execute();
  const preview = await f.execute(proposal);
  expect(preview.approval).not.toBe(manual.approval);
  await expect(f.execute(proposal, manual.approval)).rejects.toThrow();
  expect(await f.read(id)).toBeUndefined();
  await f.execute(proposal, preview.approval);
  expect(await f.read(id)).toEqual(f.plan.authorization);
  expect(await f.read(f.id)).toBeUndefined();
  await f.execute(f.plan, (await f.execute()).approval);
  const revoke = {
    version: 1,
    action: 'revoke',
    target: f.target,
    purpose: 'developer-plan',
  };
  await f.execute(revoke, (await f.execute(revoke)).approval);
  expect(await f.read(id)).toBeUndefined();
  expect(await f.read(f.id)).toEqual(f.plan.authorization);
  expect(f.external).not.toHaveBeenCalled();
});

it('limits personal developer grants to the owner of an unbound profile', async () => {
  const f = await fixture();
  const authorization = {
    ...f.plan.authorization,
    mandateId: 'personal:' + personId,
  };
  const proposal = { ...f.plan, purpose: 'developer-plan', authorization };
  await expect(f.execute({ ...f.plan, authorization })).rejects.toThrow();
  await expect(
    f.execute({
      ...proposal,
      authorization: { ...authorization, mandateId: 'personal:' + other },
    }),
  ).rejects.toThrow();
  const preview = await f.execute(proposal);
  await f.execute(proposal, preview.approval);
  expect(
    await f.read(
      modelAuthorizationId(
        { ...scope(f.profileId), mandateId: authorization.mandateId },
        'developer-plan',
      ),
    ),
  ).toEqual(authorization);
  expect(f.external).not.toHaveBeenCalled();
});

it('separates new profile planning from every existing profile and supports revocation', async () => {
  const f = await fixture();
  const purpose = 'profile-plan';
  const authorization = { ...f.plan.authorization, profileId: 'new-profile' };
  const proposal = { ...f.plan, purpose, authorization };
  await expect(f.execute({ ...f.plan, purpose })).rejects.toThrow();
  await expect(
    f.execute({ ...proposal, purpose: 'developer-plan' }),
  ).rejects.toThrow();
  await expect(
    f.execute({
      ...proposal,
      authorization: { ...authorization, mandateId: 'personal:' + personId },
    }),
  ).rejects.toThrow();
  const id = modelAuthorizationId(scope('new-profile'), purpose);
  const preview = await f.execute(proposal);
  expect(await f.read(id)).toBeUndefined();
  await f.execute(proposal, preview.approval);
  expect(await f.read(id)).toEqual(authorization);
  expect(await f.read(f.id)).toBeUndefined();
  const revoke = {
    version: 1,
    action: 'revoke',
    purpose,
    target: { ...f.target, profileId: 'new-profile' },
  };
  await f.execute(revoke, (await f.execute(revoke)).approval);
  expect(await f.read(id)).toBeUndefined();
  expect(f.external).not.toHaveBeenCalled();
});
