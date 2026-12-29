import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node

import {
  manageProvider,
  providerBindings,
  providerInput,
  scopedNativeEditorBinding,
} from '../../server/providers/crm/office-editor-provider.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import {
  AGENTS_MIGRATIONS,
  AGENTS_PACKAGE,
  createAgents,
} from '@nocobase/app-plugin-agents/testing';
import {
  createAuthentication,
  createUserAdministrationService,
} from '@nocobase/app-plugin-authentication/server';
import {
  authorizationToken,
  createAppAuthorization,
} from '@nocobase/app-plugin-authorization/server';
import {
  Application,
  type ApplicationConfig,
} from '@nocobase/app-server/application';
import { createAppPaths } from '@nocobase/app-server/config';
import { bindAppCommand, runAppCommand } from '@nocobase/app-testing/cli';
import {
  createDatabaseManager,
  createMigrator,
  databaseManagerToken,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite, sqliteDriver } from '@nocobase/db-sqlite';
import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import OfficeEditorModelSetup from '../../cli/commands/office-editor-model-setup.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import mandates from '../../database/main/migrations/202612240001_office_acquisition.js';
import {
  officeModelPolicyId,
  resolveOfficeModels,
} from '../../server/providers/crm-agents/office-model-policy.js';
import { registerCrmResources } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import {
  countrySelectionIntent,
  editorChangeModelRunId,
} from '../../server/providers/crm/office-editor-change.js';
import { editorModelResult } from '../../server/providers/crm/office-editor-model-consent.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { crmPermissionSet } from '../../server/providers/crm/resources.js';
import { roleKey } from '../../server/providers/crm/roles.js';
import {
  crmErrorHandler,
  crmGuard,
  type CrmEnv,
} from '../../server/routes/context.js';
import { registerManualRoutes } from '../../server/routes/office-manual.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import {
  editorCountryModelAuthorization,
  editorCountryModelAuthorizationId,
} from '../../server/providers/crm/office-editor-model-country.js';
import type { OfficeEditorModelSetupResult } from '../../server/providers/crm/office-editor-model-setup.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { jsonValue } from '../../server/providers/crm/values.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

const resolve = createRequire(import.meta.url).resolve;
const policyId = officeModelPolicyId('editor');
async function fixture(answer?: (call: ModelCall) => Promise<string>) {
  const directory = await mkdtemp(join(tmpdir(), 'office-editor-model-setup-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const dbConfig = {
    default: 'main',
    connections: {
      main: sqlite({ filename: join(directory, 'office.sqlite') }),
    },
    drivers: { sqlite: sqliteDriver },
  };
  const db = createDatabaseManager({
    ...dbConfig,
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  cleanup.push(() => db.destroy());
  await db.connect();
  const packages = [
    '@nocobase/app-plugin-authentication',
    '@nocobase/app-plugin-authorization',
    '@nocobase/app-plugin-users',
  ];
  await createMigrator({
    database: db,
    sources: [
      ...packages.map((packageName) => ({
        packageName,
        directory: join(
          dirname(resolve(packageName + '/package.json')),
          'dist/database/migrations',
        ),
      })),
      { packageName: AGENTS_PACKAGE, directory: AGENTS_MIGRATIONS },
    ],
    taskFilter: ({ packageName, name }) =>
      packageName !== AGENTS_PACKAGE ||
      [
        '202610020008_ag_create_conversations',
        '202610020010_ag_create_model_services',
      ].includes(name),
  }).latest();
  const builder = db.builder();
  for (const migration of [bindingSchema, profiles, ledger, mandates])
    await migration.up({ builder } as never);
  await builder.createCollection('crmCompanies', (c) => {
    c.string('id').primary();
    c.string('country');
    c.string('ownerId');
    c.string('createdById');
  });
  await builder.createCollection('crmSettings', (c) => {
    c.string('id', { length: 64 }).primary();
    c.json('value');
    c.datetime('updatedAt');
  });

  const auth = createAuthentication({
    connection: db.connection(),
    secret: randomUUID(),
    baseURL: 'http://localhost',
    emailAndPassword: { enabled: true, disableSignUp: true },
    ...(answer ? { session: { storeSessionInDatabase: true } } : {}),
  });
  cleanup.push(() => auth.close());
  const users = createUserAdministrationService({
    auth,
    connection: db.connection(),
  });
  const authorization = createAppAuthorization({ connection: db.connection() });
  registerCrmResources(authorization);
  await authorization.permissionSets.create({
    key: 'root',
    title: 'Synthetic operator',
    grants: [],
  });
  const q = db.query();

  const credentials = new Map<string, { email: string; password: string }>();
  async function person(slug: string, mandateId: string, role = 'root') {
    const login = { email: slug + '@example.test', password: randomUUID() };
    const { id: personId } = await users.create({
      name: 'Synthetic ' + slug,
      ...login,
    });
    credentials.set(personId, login);
    await authorization.permissionSets.assign({
      permissionSet: role,
      subject: { type: 'user', id: personId },
    });
    const profileId = randomUUID();
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: personId,
        slug,
        label: 'Synthetic account',
        programIndustries: '[]',
      })
      .execute();
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: personId,
        profileId,
        revision: 1,
        model: JSON.stringify({ tables: [], receipts: [] }),
      })
      .execute();
    return { personId, mandateId, profileId };
  }
  const owner = await person('owner', 'a'.repeat(64));
  const other = await person('other', 'b'.repeat(64));

  const agents = createAgents({
    database: db,
    idGenerator: { generateString: randomUUID },
  });
  cleanup.push(() => agents.onlineAgent.shutdown());
  const unexpected = vi.fn(() => {
    throw new Error('Unexpected provider request');
  });
  const provider = 'office-editor-setup-fixture';
  const deploy = agents.models.providers.register({
    type: provider,
    title: 'Synthetic provider',
    kinds: ['chat'],
    defaultBaseUrl: 'http://localhost',
    create: answer
      ? () => ({
          language: (modelId) => languageModelOf({ provider, modelId }, answer),
        })
      : unexpected,
  });
  cleanup.push(async () => deploy());
  const native = await agents.models.services.create({
    title: 'Synthetic editor',
    provider,
    models: [{ value: 'text', kind: 'chat' }],
  });
  const modelId = native.name + '/text';
  const grant = {
    ...owner,
    enabled: true,
    price: { modelId, version: 'v1', input: '2', output: '3', tools: '0' },
    maximum: { input: 1000, output: 100 },
    limits: {
      day: '3000',
      mandate: '3000',
      profile: '3000',
      person: '3000',
      run: '3000',
    },
    timeoutMs: 2000,
  };
  const destination = { provider, region: 'local-test' };
  const plan = { version: 1, action: 'set', destination, authorization: grant };
  const revoke = {
    version: 1,
    action: 'revoke',
    target: owner,
    expected: { modelId, priceVersion: 'v1', ceiling: '2300' },
  };
  const genericId = modelAuthorizationId({
    ...owner,
    runId: 'setup',
    operationId: 'setup',
  });
  const dedicatedId = editorCountryModelAuthorizationId(owner);
  const put = (id: string, value: unknown) =>
    q
      .insertInto('crmSettings')
      .values({ id, value: JSON.stringify(value), updatedAt: new Date() })
      .execute();
  const get = async (id: string) =>
    jsonValue(
      (
        await q
          .selectFrom('crmSettings')
          .select('value')
          .where('id', '=', id)
          .executeTakeFirst()
      )?.value,
    );
  const paths = createAppPaths({ rootDir: directory, storageDir: directory });
  const config = new Map<string, unknown>([
    ['app', { name: 'synthetic-editor-model-admin', publicBasePath: '' }],
    ['database', dbConfig],
  ]) as unknown as ApplicationConfig;
  const start = vi.fn(() => {
    throw new Error('Unexpected application startup');
  });
  const Bound = bindAppCommand(OfficeEditorModelSetup, {
    rootDir: directory,
    id: 'app:office-editor-model-setup',
    loadRuntime: async () =>
      ({ env: {}, scope: { destroy: async () => {} } }) as never,
    createApp: () => {
      const app = new Application({ paths, config, nodeEnv: 'test' });
      app.container.instance(databaseManagerToken, db);
      app.container.instance(authorizationToken, authorization);
      app.container.instance(agentsToken, agents);
      app.start = start;
      return app;
    },
  });
  async function run(plan: unknown, approval?: string) {
    const file = join(directory, randomUUID() + '.json');
    await writeFile(file, JSON.stringify(plan), { mode: 0o600 });
    return runAppCommand(Bound, [
      '--file',
      file,
      '--json',
      ...(approval ? ['--confirm', approval] : []),
    ]);
  }
  async function preview(value: unknown) {
    const result = await run(value);
    const output = result.json();
    expect(output).toMatchObject({
      ok: true,
      result: { status: 'preview' },
    });
    return (result.result as OfficeEditorModelSetupResult).approval;
  }
  const resolvePolicy = (context: string, dataTypes: string[]) =>
    resolveOfficeModels(agents, db, {
      task: 'editor',
      context,
      dataTypes,
      tools: [],
      allowed: [modelId],
    });

  async function editorIntegration() {
    for (const migration of [versions, states])
      await migration.up({ builder } as never);
    const sellerRole = crmPermissionSet('sales-representative');
    await authorization.permissionSets.create(sellerRole);
    const seller = await person('seller', 'c'.repeat(64), sellerRole.key);
    const app = new Application({ paths, config, nodeEnv: 'test' });
    app.container.instance(authenticationToken, auth);
    app.container.instance(authorizationToken, authorization);
    app.container.instance(databaseManagerToken, db);
    app.container.instance(agentsToken, agents);
    app.container.instance(crmToken, { database: db } as never);
    cleanup.push(() => app.shutdown());
    const base = '/systemSettings/officeFlows/manual';
    const router = new Hono<CrmEnv>().onError(crmErrorHandler);
    router.use(base, ...crmGuard(app));
    router.use(base + '/*', ...crmGuard(app));
    registerManualRoutes(app, router);

    async function editor(target: typeof owner) {
      const flowId = randomUUID();
      const subject = {
        operationId: randomUUID(),
        flowId,
        profileId: target.profileId,
        baseRevision: 1,
        sequence: 0,
        start: 'manual' as const,
      };
      const definition = flowDefinition.parse({
        profileId: target.profileId,
        profileName: 'Synthetic profile',
        name: 'Synthetic country review',
        instructions: 'Synthetic editor workflow.',
        goals: ['O1'],
        event: '',
        kind: 'automation',
        mapping: [],
        start: 'manual',
        sourceSettings: {
          akLabel: 'Auswahl',
          akView: '4',
          akChat: false,
          origin: 'Kunde',
          view: 'Auswahl',
          secondary: false,
          depth: 1,
          readTables: ['crm:crmCompanies'],
          parts: [],
          before: '',
          after: '',
          time: '10:00',
          repeat: 'Einmalig',
          wait: 1,
          logic: 'Alle',
          conditions: [],
          filter: '',
          except: '',
        },
      });
      const now = new Date();
      await q
        .insertInto('officeFlowVersions')
        .values({
          id: randomUUID(),
          ownerId: target.personId,
          flowId,
          definition: JSON.stringify(definition),
          savedAt: now.toISOString(),
          revision: 1,
        })
        .execute();
      await q
        .insertInto('userPreferences')
        .values({
          id: randomUUID(),
          userId: target.personId,
          key: profileRightsKey(target.profileId),
          value: JSON.stringify({
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil': 'Freigeben, Aufgabe, Tabelle lesen',
          }),
          createdAt: now,
          updatedAt: now,
        })
        .execute();
      const signIn = await auth.handler(
        new Request('http://localhost/api/auth/sign-in/email', {
          method: 'POST',
          headers: {
            origin: 'http://localhost',
            'content-type': 'application/json',
          },
          body: JSON.stringify(credentials.get(target.personId)),
        }),
      );
      if (!signIn.ok) throw new Error('Synthetic editor sign-in failed');
      const cookie = signIn.headers
        .getSetCookie()
        .map((entry) => entry.split(';', 1)[0])
        .join('; ');
      const countries = ['FR', 'JP'];
      const input = {
        owner: target.personId,
        mandateId: target.mandateId,
        subject,
        countries,
      };
      const request = (
        path: 'filterModel' | 'filterChange' | 'filterMandates',
        body?: unknown,
      ) =>
        router.request('http://localhost' + base + '/' + path, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            cookie,
            origin: 'http://localhost',
            'content-type': 'application/json',
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      return {
        input,
        request,
        receipt: () =>
          readOfficeCost(db, {
            ...target,
            operationId: subject.operationId,
            runId: editorChangeModelRunId(
              subject,
              countrySelectionIntent,
              countries,
            ),
          }),
      };
    }
    return { editor, seller };
  }

  return {
    db,
    owner,
    other,
    destination,
    modelId,
    grant,
    plan,
    revoke,
    genericId,
    dedicatedId,
    q,
    put,
    get,
    run,
    preview,
    resolvePolicy,
    editorIntegration,
    agents,
    native,
    unexpected,
    start,
  };
}

it('configures and revokes only the country grant through native setup, without expanding the manual grant', async () => {
  const f = await fixture();
  const manual = {
    key: f.modelId,
    ...f.destination,
    contexts: ['manual'],
    dataTypes: ['crm', 'text'],
    tools: [],
  };
  await f.put(f.genericId, f.grant);
  await f.put(policyId, {
    version: 1,
    primary: f.modelId,
    fallbacks: [],
    regions: [manual.region],
    grants: [manual],
  });
  const approval = await f.preview(f.plan);
  expect(await f.get(f.dedicatedId)).toBeUndefined();
  expect(await f.resolvePolicy('editor-country', ['text'])).toMatchObject({
    status: 'blocked',
  });
  expect((await f.run(f.plan, approval)).json()).toMatchObject({
    ok: true,
    result: {
      status: 'applied',
      terms: { ceiling: '2300' },
      effects: { authorization: 'set', editorPolicy: 'extend', price: 'pin' },
    },
  });
  expect(
    editorCountryModelAuthorization.parse(await f.get(f.dedicatedId)),
  ).toEqual({
    version: 1,
    destination: f.destination,
    grant: f.grant,
  });
  expect(await f.get(f.genericId)).toEqual(f.grant);
  expect(await f.get(policyId)).toMatchObject({
    primary: f.modelId,
    fallbacks: [],
    grants: [
      manual,
      {
        ...manual,
        contexts: ['editor-country'],
        dataTypes: ['text'],
        tools: [],
      },
    ],
  });
  expect(await f.resolvePolicy('editor-country', ['text'])).toMatchObject({
    status: 'allowed',
  });
  expect(
    await f.resolvePolicy('editor-country', ['text', 'crm']),
  ).toMatchObject({ status: 'blocked' });
  expect(await f.resolvePolicy('manual', ['text', 'crm'])).toMatchObject({
    status: 'allowed',
  });

  const wrong = {
    ...f.revoke,
    expected: { ...f.revoke.expected, ceiling: '2301' },
  };
  expect((await f.run(wrong)).json()).toMatchObject({
    ok: false,
    error: { code: 'SETUP_CONFLICT' },
  });
  const revoke = await f.preview(f.revoke);
  await f.q
    .updateTable('user')
    .set({ disabledAt: new Date().toISOString() })
    .where('id', '=', f.owner.personId)
    .execute();
  expect((await f.run(f.revoke, revoke)).json()).toMatchObject({
    ok: true,
    result: { status: 'applied', effects: { authorization: 'revoke' } },
  });
  expect((await f.run(f.revoke, revoke)).json()).toMatchObject({
    ok: true,
    result: { status: 'unchanged' },
  });
  expect(await f.get(f.dedicatedId)).toBeUndefined();
  expect(await f.get(f.genericId)).toEqual(f.grant);
  expect(await f.resolvePolicy('manual', ['text', 'crm'])).toMatchObject({
    status: 'allowed',
  });
  expect(f.unexpected).not.toHaveBeenCalled();
  expect(f.start).not.toHaveBeenCalled();
});

it('refuses another mandate, dormant country access, and cross-context policy activation', async () => {
  const f = await fixture();
  const wrong = {
    ...f.plan,
    authorization: { ...f.grant, mandateId: f.other.mandateId },
  };
  expect((await f.run(wrong)).json()).toMatchObject({
    ok: false,
    error: { code: 'SUBJECT_UNAVAILABLE' },
  });
  const approval = await f.preview(f.plan);
  const otherId = editorCountryModelAuthorizationId(f.other);
  await f.put(otherId, {
    version: 1,
    destination: f.destination,
    grant: { ...f.grant, ...f.other },
  });
  expect((await f.run(f.plan, approval)).json()).toMatchObject({
    ok: false,
    error: { code: 'FOREIGN_AUTHORIZATION' },
  });
  expect(await f.get(f.dedicatedId)).toBeUndefined();
  expect(await f.get(policyId)).toBeUndefined();

  await f.q.deleteFrom('crmSettings').where('id', '=', otherId).execute();
  const dormant = {
    version: 1,
    primary: f.modelId,
    fallbacks: [],
    regions: ['other-region'],
    grants: [
      {
        key: f.modelId,
        ...f.destination,
        contexts: ['manual'],
        dataTypes: ['text', 'crm'],
        tools: [],
      },
    ],
  };
  await f.put(policyId, dormant);
  expect((await f.run(f.plan)).json()).toMatchObject({
    ok: false,
    error: { code: 'POLICY_CONFLICT' },
  });
  expect(await f.get(policyId)).toEqual(dormant);
  expect(await f.get(f.dedicatedId)).toBeUndefined();
  expect(f.unexpected).not.toHaveBeenCalled();
});

it('requires a current native service and leaves former approvals unusable after reconfiguration', async () => {
  const f = await fixture();
  const approval = await f.preview(f.plan);
  await f.agents.models.services.update(f.native.name, { enabled: false });
  expect((await f.run(f.plan, approval)).json()).toMatchObject({
    ok: false,
    error: { code: 'MODEL_UNAVAILABLE' },
  });
  expect(await f.get(f.dedicatedId)).toBeUndefined();
  await f.agents.models.services.update(f.native.name, { enabled: true });
  const current = await f.preview(f.plan);
  expect((await f.run(f.plan, current)).json()).toMatchObject({
    ok: true,
    result: { status: 'applied' },
  });
  const repriced = {
    ...f.plan,
    authorization: { ...f.grant, price: { ...f.grant.price, input: '1' } },
  };
  expect((await f.run(repriced)).json()).toMatchObject({
    ok: false,
    error: { code: 'PRICE_CONFLICT' },
  });
  const revoke = await f.preview(f.revoke);
  expect((await f.run(f.revoke, revoke)).json()).toMatchObject({
    ok: true,
    result: { status: 'applied' },
  });
  expect((await f.run(f.plan, current)).json()).toMatchObject({
    ok: false,
    error: { code: 'SETUP_CONFLICT' },
  });
  expect(await f.get(f.dedicatedId)).toBeUndefined();
  expect(f.unexpected).not.toHaveBeenCalled();
});

it('carries real setup and two revocations through the personal country-model route', async () => {
  const answer = vi.fn(
    async (_call: ModelCall) => '{"companyCountries":["FR","JP"]}',
  );
  const f = await fixture(answer);
  const integration = await f.editorIntegration();
  const admin = await integration.editor(f.owner);
  const seller = await integration.editor(integration.seller);
  const preview = { ...admin.input, action: 'preview' };
  const submit = async (input: unknown) => {
    const response = await admin.request('filterModel', input);
    expect(response.status).toBe(200);
    return editorModelResult.parse((await response.json()).data);
  };

  expect(await submit(preview)).toEqual({ status: 'blocked' });
  const activation = await f.preview(f.plan);
  expect(await submit(preview)).toEqual({ status: 'blocked' });
  expect((await f.run(f.plan, activation)).json()).toMatchObject({
    ok: true,
    result: { status: 'applied' },
  });
  const first = await submit(preview);
  if (first.status !== 'quote')
    throw new Error('Expected the authorized cost quote');
  expect(first).toMatchObject({ ceiling: '2300', countries: ['FR', 'JP'] });
  const consent = {
    ...preview,
    action: 'confirm',
    reviewId: first.reviewId,
    confirm: true,
  };
  expect(answer).not.toHaveBeenCalled();

  const sellerPlan = {
    ...f.plan,
    authorization: { ...f.grant, ...integration.seller },
  };
  expect((await f.run(sellerPlan)).json()).toMatchObject({
    ok: false,
    error: { code: 'SUBJECT_UNAVAILABLE' },
  });
  expect(
    await f.get(editorCountryModelAuthorizationId(integration.seller)),
  ).toBeUndefined();
  expect((await seller.request('filterMandates')).status).toBe(403);
  expect(
    (
      await seller.request('filterModel', {
        ...seller.input,
        action: 'preview',
      })
    ).status,
  ).toBe(403);
  expect(
    (await seller.request('filterModel', { ...consent, ...seller.input }))
      .status,
  ).toBe(403);
  const ordinaryDecision = {
    owner: seller.input.owner,
    mandateId: seller.input.mandateId,
  };
  const operationId = seller.input.subject.operationId;
  expect(
    (
      await seller.request('filterChange', {
        ...ordinaryDecision,
        command: { operationId, action: 'confirm', revision: 1, confirm: true },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await seller.request('filterChange', {
        ...ordinaryDecision,
        command: { operationId, action: 'execute', revision: 2 },
      })
    ).status,
  ).toBe(403);
  expect(
    await f.q
      .selectFrom('authorizationPermissionSetAssignments')
      .select('permissionSetKey')
      .where('subjectType', '=', 'user')
      .where('subjectId', '=', integration.seller.personId)
      .execute(),
  ).toEqual([{ permissionSetKey: roleKey('sales-representative') }]);
  expect(answer).not.toHaveBeenCalled();

  expect(
    (await f.run(f.revoke, await f.preview(f.revoke))).json(),
  ).toMatchObject({ ok: true, result: { status: 'applied' } });
  expect(await submit(consent)).toEqual({ status: 'blocked' });
  expect(await admin.receipt()).toBeUndefined();
  expect(answer).not.toHaveBeenCalled();

  expect((await f.run(f.plan, await f.preview(f.plan))).json()).toMatchObject({
    ok: true,
    result: { status: 'applied' },
  });
  expect(await submit(consent)).toEqual({ status: 'blocked' });
  const fresh = await submit(preview);
  if (fresh.status !== 'quote')
    throw new Error('Expected a renewed cost quote');
  expect(fresh.reviewId).not.toBe(first.reviewId);
  const currentApproval = { ...consent, reviewId: fresh.reviewId };
  const proposal = await submit(currentApproval);
  expect(proposal).toMatchObject({
    status: 'review',
    source: 'configured',
    result: {
      status: 'checked',
      countrySelection: ['FR', 'JP'],
      modelCost: { maximum: '2300', charged: '5' },
    },
  });
  expect(await submit(currentApproval)).toEqual(proposal);
  expect(answer).toHaveBeenCalledOnce();
  expect(await admin.receipt()).toMatchObject({
    status: 'settled',
    charged: '5',
  });

  const pendingRequest = {
    ...preview,
    subject: { ...preview.subject, operationId: randomUUID() },
  };
  const next = await submit(pendingRequest);
  if (next.status !== 'quote')
    throw new Error('Expected a quote before the second revocation');
  expect(
    (await f.run(f.revoke, await f.preview(f.revoke))).json(),
  ).toMatchObject({ ok: true, result: { status: 'applied' } });
  expect(
    await submit({
      ...pendingRequest,
      action: 'confirm',
      reviewId: next.reviewId,
      confirm: true,
    }),
  ).toEqual({ status: 'blocked' });
  expect(await submit(currentApproval)).toEqual({ status: 'blocked' });
  expect(await admin.receipt()).toMatchObject({
    status: 'settled',
    charged: '5',
  });
  expect(answer).toHaveBeenCalledOnce();
  const revisions = await f.q
    .selectFrom('officeFlowVersions')
    .select('revision')
    .where('flowId', '=', admin.input.subject.flowId)
    .execute();
  expect(revisions).toEqual([{ revision: 1 }]);
  const costRevisions = await f.q
    .selectFrom('officeEditorLedger')
    .select(['stream', 'revision'])
    .where('kind', '=', 'cost-receipt')
    .orderBy('revision')
    .execute();
  expect(costRevisions.map(({ revision }) => Number(revision))).toEqual([1, 2]);
  expect(new Set(costRevisions.map(({ stream }) => stream)).size).toBe(1);
  expect(f.start).not.toHaveBeenCalled();
});

it('binds a native editor reference without dispatch and closes it on revocation', async () => {
  const f = await fixture();
  let mayReadServices = true;
  const actor = {
    id: f.owner.personId,
    capabilities: { 'settings.manage': true },
    scope: {
      identity: { principal: { type: 'user', id: f.owner.personId } },
      can: async ({
        resource,
        action,
      }: {
        resource: { id: string };
        action: string;
      }) =>
        mayReadServices &&
        resource.id === 'agents.services' &&
        action === 'read',
    },
  } as unknown as Actor;
  const base = { profileId: f.owner.profileId, slot: '' };
  const candidate = {
    kind: 'native',
    modelService: f.native.name,
    models: [{ alias: 'Kompakt', model: 'text' }],
    tasks: ['Vertrieb'],
  } as const;
  const check = (profileId = base.profileId) =>
    manageProvider(
      f.db,
      actor,
      providerInput.parse({ ...base, profileId, action: 'check', candidate }),
      f.agents,
    );
  await expect(check(f.other.profileId)).rejects.toMatchObject({ status: 403 });
  mayReadServices = false;
  await expect(check()).rejects.toMatchObject({ status: 403 });
  mayReadServices = true;
  const ready = await check();
  expect(ready).toMatchObject({ revision: 0, valid: true, available: true });
  const proof =
    'evidence' in ready && typeof ready.evidence === 'string'
      ? ready.evidence
      : undefined;
  const replace = (expectedRevision: number, evidence = proof) =>
    manageProvider(
      f.db,
      actor,
      {
        ...base,
        action: 'replace',
        candidate: {
          ...candidate,
          models: [...candidate.models],
          tasks: [...candidate.tasks],
        },
        expectedRevision,
        evidence: evidence ?? '',
      },
      f.agents,
    );
  await expect(replace(0, '0'.repeat(64))).rejects.toMatchObject({
    status: 409,
  });
  expect(await replace(0)).toMatchObject({ revision: 1 });
  await expect(replace(0)).rejects.toMatchObject({ status: 409 });

  const draft = {
    profileId: base.profileId,
    kind: 'workflow',
    goals: [],
    instructions: 'Test',
  } as unknown as Parameters<typeof providerBindings>[2];
  const bindings = () =>
    providerBindings(
      f.q,
      actor.id,
      draft,
      [{ Name: 'A', Modell: 'Kompakt' }],
      [],
    );
  const allowed = (modelId = f.modelId) =>
    scopedNativeEditorBinding(
      f.q,
      actor.id,
      base.profileId,
      modelId,
      'Vertrieb',
    );
  expect((await bindings()).refs[0].services).toMatchObject([
    { kind: 'native', modelService: f.native.name, model: 'text' },
  ]);
  expect(await allowed()).toMatch(/^[a-f0-9]{64}$/u);
  expect(await allowed(f.native.name + '/another')).toBeUndefined();
  const archive = 'office.r14.' + base.profileId + '.archive.1.1';
  await f.q
    .insertInto('userPreferences')
    .values({
      id: randomUUID(),
      userId: actor.id,
      key: archive,
      value: JSON.stringify({ '': '1' }),
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .execute();
  expect((await bindings()).issue).toBeTruthy();
  expect(await allowed()).toBeUndefined();
  await f.q.deleteFrom('userPreferences').where('key', '=', archive).execute();

  await f.agents.models.services.update(f.native.name, { enabled: false });
  expect((await bindings()).issue).toBeTruthy();
  expect(await allowed()).toBeUndefined();
  expect(await check()).toMatchObject({ valid: false, available: false });
  await expect(
    manageProvider(
      f.db,
      actor,
      {
        ...base,
        action: 'revoke',
        expectedRevision: 1,
      },
      f.agents,
    ),
  ).resolves.toMatchObject({ revision: 2, available: false });
  expect(f.unexpected).not.toHaveBeenCalled();
});

it('protects the price version reserved for new profile planning', async () => {
  const f = await fixture();
  const planning = {
    ...f.grant,
    profileId: 'new-profile',
    price: { ...f.grant.price, input: '1' },
  };
  const id = modelAuthorizationId(
    { ...planning, runId: 'setup', operationId: 'setup' },
    'profile-plan',
  );
  await f.put(id, planning);
  expect((await f.run(f.plan)).json()).toMatchObject({
    ok: false,
    error: { code: 'PRICE_CONFLICT' },
  });
  expect(await f.get(id)).toEqual(planning);
  expect(await f.get(f.dedicatedId)).toBeUndefined();
  expect(f.unexpected).not.toHaveBeenCalled();
});
