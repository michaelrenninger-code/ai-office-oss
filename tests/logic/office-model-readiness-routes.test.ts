import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { Application } from '@nocobase/app-server/application';
import { generateApiDocument } from '@nocobase/app-server/router';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
  type Row,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono, type MiddlewareHandler } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  manualRequest,
  officeManualContext,
} from '../../server/providers/crm/office-manual-context.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { recordActivation } from '../../server/providers/crm/office-modul-activation.js';
import { CrmError } from '../../server/providers/crm/schema.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerOfficeModelReadinessRoutes } from '../../server/routes/office-model-readiness.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const db of databases.splice(0)) await db.destroy();
});
const owner = 'synthetic-owner';
const other = 'synthetic-other';
const path = '/systemSettings/officeModelReadiness';
const modelId = 'local/offer';

async function fixture(installAgents = true) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(db);
  await db.connect();
  const builder = db.builder();
  for (const migration of [
    bindingSchema,
    versions,
    profiles,
    states,
    ledger,
    acquisition,
  ])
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
    userPreferences: ['userId', 'key', 'value', 'updatedAt'],
    crmCompanies: ['id', 'name', 'city', 'ownerId', 'updatedAt'],
    crmSettings: ['id', 'value', 'updatedAt'],
  }))
    await builder.createCollection(table, (collection) => {
      for (const field of fields) collection.string(field);
    });

  const q = db.query();
  const insert = (table: string, value: Row) =>
    q.insertInto(table).values(value).execute();
  const companyId = randomUUID();
  const profileId = randomUUID();
  const flowId = randomUUID();
  const operationId = randomUUID();
  const mandateId = 'a'.repeat(64);
  const now = new Date().toISOString();
  for (const id of [owner, other]) await insert('user', { id });
  await insert('authorizationPermissionSets', { key: 'root', revision: '1' });
  await insert('authorizationPermissionSetAssignments', {
    id: randomUUID(),
    subjectType: 'user',
    subjectId: owner,
    permissionSetKey: 'root',
  });
  await insert('officeAcqMandates', {
    id: mandateId,
    slug: 'synthetic',
    ownerId: owner,
    label: 'Synthetic mandate',
    programIndustries: '[]',
  });
  await insert('crmCompanies', {
    id: companyId,
    name: 'SYNTHETIC_COMPANY_CANARY',
    city: 'SYNTHETIC_CITY_CANARY',
    ownerId: owner,
    updatedAt: now,
  });
  await insert('officeAcqMembers', {
    id: randomUUID(),
    companyId,
    mandateId,
    externalId: 'synthetic-company',
    industry: 'Test',
  });
  await insert('officeProfileData', {
    ownerId: owner,
    profileId,
    revision: 1,
    model: JSON.stringify({
      info: { name: 'Synthetic', kind: 0, private: false },
      tables: [],
      receipts: [],
    }),
  });
  const definition = flowDefinition.parse({
    profileId,
    profileName: 'Synthetic',
    name: 'Synthetic review',
    instructions: 'SYNTHETIC_INSTRUCTION_CANARY',
    goals: ['O1'],
    kind: 'automation',
    event: '',
    mapping: [],
    start: 'manual',
    sourceSettings: {
      akLabel: '',
      akView: '9',
      akChat: false,
      origin: 'Tabelle',
      view: 'Auswahl',
      secondary: false,
      depth: 1,
      readTables: ['crm:crmCompanies'],
      parts: [],
      before: '',
      after: '',
      time: '09:00',
      repeat: 'Einmalig',
      wait: 1,
      conditions: [],
      logic: 'Alle',
      filter: '',
      except: '',
    },
  });
  const version = { flowId, profileId, revision: 1, sequence: 1 };
  await insert('officeFlowVersions', {
    id: randomUUID(),
    ownerId: owner,
    flowId,
    revision: 1,
    definition: JSON.stringify(definition),
    savedAt: now,
  });
  await insert('officeFlowStates', {
    ownerId: owner,
    flowId,
    revision: 1,
    sequence: 1,
    state: 'active',
    changedAt: now,
  });
  await insert('userPreferences', {
    userId: owner,
    key: 'office.r14.' + profileId + '.5.0',
    updatedAt: now,
    value: JSON.stringify({
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Tabelle lesen',
    }),
  });
  await recordActivation(
    q,
    owner,
    version,
    {
      ok: true,
      foreign: true,
      ambiguous: true,
      duplicate: true,
      empty: true,
      revoked: true,
    } as never,
    [],
    definition,
  );

  let manager = true;
  let alive = true;
  const authorization: Parameters<typeof crmActor>[0] = {
    for: (identity) =>
      ({
        identity,
        can: async () => manager,
        authorize: async () => ({
          effect: 'conditional',
          conditions: {
            type: 'database',
            fields: ['id', 'updatedAt', 'name', 'city'],
            scope: true,
          },
        }),
      }) as unknown as ReturnType<Parameters<typeof crmActor>[0]['for']>,
  };
  const request = manualRequest.parse({
    ...version,
    start: 'manual',
    startView: 9,
    context: { entity: 'companies', id: companyId },
    fields: ['name', 'city'],
    goals: ['O1'],
    selection: { mode: 'marked', ids: [companyId] },
    payload: 'SYNTHETIC_PAYLOAD_CANARY',
    operationId,
  });
  const { receipt } = await officeManualContext(
    db,
    crmActor(authorization, { id: owner }),
    { action: 'start', request },
  );
  const command = {
    action: 'propose' as const,
    request,
    runId: receipt.runId,
    expectedRevision: receipt.revision,
  };
  const budgetId = modelAuthorizationId({
    personId: owner,
    mandateId,
    profileId,
    runId: receipt.runId,
    operationId: receipt.runId,
  });
  const destination = {
    key: modelId,
    provider: 'ollama',
    region: 'local-test',
    contexts: ['manual'],
    dataTypes: ['text', 'crm'],
    tools: [],
  };
  const policy = {
    version: 1,
    primary: modelId,
    fallbacks: [],
    regions: ['local-test'],
    grants: [destination],
  };
  const budget = {
    enabled: true,
    personId: owner,
    mandateId,
    profileId,
    price: { modelId, version: 'v1', input: '2', output: '5', tools: '0' },
    maximum: { input: 4000, output: 800 },
    timeoutMs: 1000,
    limits: {
      day: '30000',
      mandate: '30000',
      profile: '30000',
      person: '30000',
      run: '30000',
    },
  };
  const policyId = officeModelPolicyId('editor');
  for (const [id, value] of [
    [policyId, policy],
    [budgetId, budget],
  ] as const)
    await insert('crmSettings', {
      id,
      value: JSON.stringify(value),
      updatedAt: now,
    });
  const update = (id: string, value: unknown) =>
    q
      .updateTable('crmSettings')
      .set({ value: JSON.stringify(value) })
      .where('id', '=', id)
      .execute();

  const catalogEntries = [
    {
      name: 'local',
      provider: 'ollama',
      models: [{ value: 'offer', kind: 'chat' }],
    },
  ];
  const catalog = vi.fn(async () => ({ services: catalogEntries }));
  const connection = {
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:10001/private-endpoint',
    apiKey: null,
  };
  const connectionFor = vi.fn(async () => connection);
  const forbidden = vi.fn(() => {
    throw new Error('Unexpected provider call or mutation');
  });
  const agents = {
    models: {
      gateway: { catalog, languageModel: forbidden },
      providers: {
        list: () => [
          {
            name: 'ollama',
            defaultBaseUrl: null,
            kinds: ['chat'],
            keyRequired: false,
          },
        ],
      },
      services: {
        connectionFor,
        check: forbidden,
        create: forbidden,
        update: forbidden,
        models: forbidden,
      },
    },
  };
  function browser(headers: Headers): CrmEnv['Variables']['auth'] {
    const id = headers.get('cookie')?.split('=')[1];
    if (!alive || (id !== owner && id !== other)) return null;
    return { user: { id }, session: { id: 'session-' + id } } as NonNullable<
      CrmEnv['Variables']['auth']
    >;
  }
  const session: MiddlewareHandler<CrmEnv> = async (c, next) => {
    const auth = browser(c.req.raw.headers);
    if (!auth) throw new CrmError('unauthorized', 401);
    c.set('auth', auth);
    await next();
  };
  const authorize: MiddlewareHandler<CrmEnv> = async (c, next) => {
    c.set('authz', crmActor(authorization, c.get('auth')!.user).scope);
    await next();
  };
  const container = new ServiceContainer();
  container.instance(crmToken, { database: db } as never);
  container.instance(authenticationToken, {
    required: () => session,
    getSession: browser,
  } as never);
  container.instance(authorizationToken, {
    ...authorization,
    middleware: () => authorize,
  } as never);
  if (installAgents) container.instance(agentsToken, agents as never);
  const router = new Hono<CrmEnv>().onError(crmErrorHandler);
  registerOfficeModelReadinessRoutes({ container } as Application, router);

  return {
    command,
    document: () =>
      generateApiDocument(router as unknown as Hono, {
        info: { title: 'Synthetic readiness', version: '1' },
      }),
    connection,
    connectionFor,
    catalog,
    forbidden,
    budget,
    destination,
    policy,
    settings: () =>
      q.selectFrom('crmSettings').selectAll().orderBy('id').execute(),
    ledger: () =>
      q
        .selectFrom('officeEditorLedger')
        .selectAll()
        .orderBy('stream')
        .execute(),
    updateBudget: (value: unknown) => update(budgetId, value),
    updatePolicy: (value: unknown) => update(policyId, value),
    revokeManager: () => {
      manager = false;
    },
    revokeSession: () => {
      alive = false;
    },
    send: (
      headers: Record<string, string> = { cookie: 'synthetic=' + owner },
      input: unknown = command,
    ) =>
      router.request(path, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      }),
  };
}

async function evidence(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const text = await response.text();
  expect(text).not.toMatch(
    /SYNTHETIC_\w+_CANARY|private-endpoint|native-error-canary|synthetic-owner|local\/offer/,
  );
  return JSON.parse(text).data;
}

it('reads the real manual proposal policy and budget without exposing records or writing a reservation', async () => {
  const api = await fixture();
  const settings = await api.settings();
  const ledger = await api.ledger();
  expect(await evidence(await api.send())).toEqual({
    status: 'configured',
    checkedAt: expect.any(String),
    declaredRegion: 'local-test',
    priceVersion: 'v1',
    dataTypes: ['crm', 'text'],
    tools: [],
    budget: 'withinLimitsAtCheck',
    providerProof: 'unverified',
  });
  expect(await api.settings()).toEqual(settings);
  expect(await api.ledger()).toEqual(ledger);
  expect(api.forbidden).not.toHaveBeenCalled();
  expect(api.connectionFor).toHaveBeenCalledWith(
    { modelService: 'local', model: 'offer' },
    'chat',
  );
});

it('blocks missing services, disabled offers and an unresolvable connection', async () => {
  const absent = await fixture(false);
  expect(await evidence(await absent.send())).toMatchObject({
    status: 'blocked',
    reason: 'servicesUnavailable',
  });
  const api = await fixture();
  api.catalog.mockResolvedValueOnce({ services: [] });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'modelUnavailable',
  });
  api.connectionFor.mockRejectedValueOnce(new Error('native-error-canary'));
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'connectionUnavailable',
  });
  expect(api.forbidden).not.toHaveBeenCalled();
});

it('blocks an ambiguous policy, a withdrawn grant and an exhausted run limit', async () => {
  const api = await fixture();
  await api.updatePolicy({
    ...api.policy,
    grants: [api.destination, api.destination],
  });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'destinationPolicy',
  });
  await api.updatePolicy({
    ...api.policy,
    grants: [{ ...api.destination, dataTypes: ['text'] }],
  });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'destinationPolicy',
  });
  await api.updatePolicy(api.policy);
  await api.updateBudget({ ...api.budget, enabled: false });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'modelGrant',
  });
  await api.updateBudget({
    ...api.budget,
    limits: { ...api.budget.limits, run: '0' },
  });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'budgetCheck',
  });
  expect(api.connectionFor).not.toHaveBeenCalled();
});

it('discards a result if the native connection rotates mid-check and never verifies the replacement by calling it', async () => {
  const api = await fixture();
  api.connectionFor
    .mockResolvedValueOnce(api.connection)
    .mockResolvedValueOnce({
      ...api.connection,
      baseUrl: 'http://127.0.0.1:10002/private-endpoint',
    });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'changed',
  });
  api.connectionFor.mockResolvedValue({
    ...api.connection,
    baseUrl: 'http://127.0.0.1:10002/private-endpoint',
  });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'configured',
    providerProof: 'unverified',
  });
  expect(api.forbidden).not.toHaveBeenCalled();

  api.connectionFor
    .mockResolvedValueOnce(api.connection)
    .mockImplementationOnce(async () => {
      await api.updateBudget({ ...api.budget, enabled: false });
      return api.connection;
    });
  expect(await evidence(await api.send())).toMatchObject({
    status: 'blocked',
    reason: 'changed',
  });
});

it('rejects foreign runs, credentials, malformed commands and access revoked before readback', async () => {
  const api = await fixture();
  expect(
    await evidence(await api.send({ cookie: 'synthetic=' + other })),
  ).toMatchObject({ status: 'blocked', reason: 'runUnavailable' });
  expect(api.catalog).not.toHaveBeenCalled();
  for (const [headers, status] of [
    [{}, 401],
    [
      {
        cookie: 'synthetic=' + owner,
        'x-api-key': 'synthetic-nonbrowser-marker',
      },
      403,
    ],
  ] as const) {
    const response = await api.send(headers);
    expect(response.status).toBe(status);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  }
  expect(
    (await api.send(undefined, { ...api.command, confirm: true })).status,
  ).toBe(400);
  api.connectionFor.mockImplementationOnce(async () => {
    api.revokeManager();
    return api.connection;
  });
  const during = await api.send();
  expect(during.status).toBe(403);
  expect(await during.json()).not.toHaveProperty('data');
  expect((await api.send()).status).toBe(403);
  api.revokeSession();
  expect((await api.send()).status).toBe(401);
});

it('documents the isolated POST and never echoes rejected request content', async () => {
  const api = await fixture();
  const document = await api.document();
  const endpoint = document.paths?.['/api' + path]?.post;
  expect(endpoint).toMatchObject({
    operationId: 'inspectPersonalOfficeModelReadiness',
    security: [{ cookieAuth: [] }],
  });
  expect(JSON.stringify(endpoint?.requestBody)).toContain('expectedRevision');
  expect(JSON.stringify(endpoint?.requestBody)).toContain('flowId');

  const invalid = await api.send(undefined, {
    ...api.command,
    SYNTHETIC_REJECTED_FIELD_CANARY: api.command.request.payload,
  });
  expect(invalid.status).toBe(400);
  const output = await invalid.text();
  expect(output).toContain('INVALID_INPUT');
  expect(output).not.toContain('CANARY');
});
