import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
// This sandboxed fixture runs in a plain Node subprocess.
// oxlint-disable-next-line vitest/no-import-node-test
import { mock } from 'node:test';

const [phase, root] = process.argv.slice(2);
assert(phase === 'seed' && root && resolve(root) === root);
assert.equal(process.env.NOCOBASE_DEV_ISOLATED, 'true');

// Fail before importing the application unless the fixture process has no sockets.
await new Promise<void>((ready, reject) => {
  const listener = createServer();
  listener.once('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPERM' || error.code === 'EACCES') ready();
    else reject(error);
  });
  listener.listen(0, '127.0.0.1', () =>
    listener.close(() => reject(Error('Expected kernel network isolation'))),
  );
});

const { createStandaloneServer } = await import('@nocobase/app-server/node');
const { resolveAppRuntime, startApplicationInScope } =
  await import('@nocobase/app-server/runtime');
const { JobExecutorServiceProvider, jobExecutorServiceToken } =
  await import('@nocobase/app-server/jobs');
const { QueueServiceProvider } = await import('@nocobase/app-server/queue');
const { authenticationToken } =
  await import('@nocobase/app-plugin-authentication');
const { createUserAdministrationService } =
  await import('@nocobase/app-plugin-authentication/server');
const { signIn } = await import('@nocobase/app-plugin-authentication/testing');
const { agentsToken } =
  await import('@nocobase/app-plugin-agents/server/tokens');
const { schedulerServiceToken } =
  await import('@nocobase/app-plugin-scheduler/server/tokens');
const { mailServiceToken } = await import('@nocobase/app-plugin-mail/server');
const { databaseManagerToken } = await import('@nocobase/db');
const { createApp } = await import('../../server/app.js');
const { default: runtime } = await import('../../server/runtime.js');
const { default: CrmProvider } =
  await import('../../server/providers/crm/index.js');
const { default: LifecycleProvider } =
  await import('../../server/providers/lifecycles.js');
const { default: SubmissionProvider } =
  await import('../../server/providers/submission.js');
const { crmRoutes } = await import('../../server/routes/crm.js');
const { officeModelPolicyId } =
  await import('../../server/providers/crm-agents/office-model-policy.js');
const { reserveOfficeCost } =
  await import('../../server/providers/crm/office-cost-reservation.js');
const { flowDefinition } =
  await import('../../server/providers/crm/office-flows.js');
const { modelAuthorizationId } =
  await import('../../server/providers/crm/office-model-turn.js');
const { recordActivation } =
  await import('../../server/providers/crm/office-modul-activation.js');

class InteractiveCrm extends CrmProvider {
  override async start() {}
}
JobExecutorServiceProvider.prototype.register = () => {};
QueueServiceProvider.prototype.start = async () => {};
QueueServiceProvider.prototype.shutdown = async () => {};

const interactive = new Set(
  [
    'api-keys',
    'authentication',
    'authorization',
    'authz-default-access',
    'authz-restriction-rules',
    'authz-sharing-rules',
    'concurrency',
    'file',
    'i18n',
    'users',
  ].map((name) => '@nocobase/app-plugin-' + name),
);
const definition = {
  ...runtime,
  plugins: {
    plugins: runtime.plugins.plugins.map((plugin) =>
      interactive.has(plugin.packageName)
        ? plugin
        : { ...plugin, serviceProviders: [], routes: [], queue: undefined },
    ),
  },
  routes: [crmRoutes],
  serviceProviders: [SubmissionProvider, LifecycleProvider, InteractiveCrm],
};

const origin = 'http://localhost';
const credentials = {
  username: 'office_session_operator',
  email: 'office-session-operator@example.invalid',
  password: 'synthetic-only-session-test-password',
};
const storage = join(root, 'storage');
mkdirSync(storage);
const configPath = join(root, 'fixture.json');
writeFileSync(
  configPath,
  JSON.stringify({
    app: { publicOrigin: origin, sampleData: false },
    auth: {
      secret: 'synthetic-office-session-app-secret',
      trustedOrigins: [origin],
      session: {
        storeSessionInDatabase: true,
        expiresIn: 120,
        cookieCache: { enabled: true, maxAge: 60 },
      },
    },
    secrets: { keys: [{ version: 1, key: 'a0'.repeat(32) }] },
    users: { initialAdmin: credentials },
    database: {
      default: 'main',
      connections: {
        main: {
          dialect: 'sqlite',
          filename: join(storage, 'office.sqlite'),
          migrations: { autoRun: true },
          seeds: { autoRun: true },
        },
      },
    },
    drive: {
      default: 'local',
      disks: {
        local: { driver: 'fs', location: storage, visibility: 'private' },
      },
    },
    demoMode: { enabled: false },
  }),
);

const server = await createStandaloneServer({
  rootDir: process.cwd(),
  configPath,
  viteDevUrl: false,
  env: { APP_STORAGE_DIR: storage },
  appRuntime: definition,
  createServer: async (scope) => {
    const resolved = await resolveAppRuntime(definition, scope);
    return startApplicationInScope(scope, createApp(resolved));
  },
});

try {
  const { container, publicBasePath } = server.application;
  for (const token of [
    agentsToken,
    mailServiceToken,
    schedulerServiceToken,
    jobExecutorServiceToken,
  ]) {
    assert(!container.has(token));
  }
  const auth = container.resolve(authenticationToken);
  const database = container.resolve(databaseManagerToken);
  const users = createUserAdministrationService({
    auth,
    connection: database.connection(),
  });
  const app = {
    publicBasePath,
    fetch: (request: Request) => Promise.resolve(server.fetch(request)),
  };
  const operator = await signIn(app, credentials);
  type Session = Awaited<ReturnType<typeof signIn>>;
  const personId = operator.user.id;
  const post = (path: string, value: unknown, session: Session = operator) =>
    session.fetch(path, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(value),
    });
  const profileId = randomUUID();
  const flowId = randomUUID();
  const mandateId = 'c'.repeat(64);
  const companyName = 'Synthetic budget company';
  const seller = await post('/users', {
    email: 'office-session-seller@example.invalid',
    name: 'Synthetic seller',
    password: 'synthetic-only-seller-password',
    roleScopes: { app: ['crm-sales-representative'] },
  });
  const sellerBody = await seller.json();
  assert.equal(seller.status, 201, JSON.stringify(sellerBody));
  const company = await post('/companies', {
    name: companyName,
    ownerId: sellerBody.data.id,
  });
  const companyBody = await company.json();
  assert.equal(company.status, 201, JSON.stringify(companyBody));
  const companyId: string = companyBody.data.id;
  const q = database.query();
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: mandateId,
      ownerId: personId,
      slug: 'synthetic-session',
      label: 'Synthetic session mandate',
      programIndustries: '[]',
    })
    .execute();
  await q
    .insertInto('officeAcqMembers')
    .values({
      id: randomUUID(),
      mandateId,
      companyId,
      externalId: companyId,
      industry: 'Synthetic',
    })
    .execute();
  const sampleMarker = 'synthetic private case';
  const fields = {
    subject: sampleMarker,
    account: 'synthetic-account',
    source: 'synthetic-source',
    version: '1',
    section: 'synthetic-section',
    day: '2020-01-02',
    type: 'case',
    purpose: 'review',
    expires: '2099-01-02',
    revoked: '0',
  };
  await database
    .query()
    .insertInto('officeProfileData')
    .values({
      profileId,
      ownerId: operator.user.id,
      revision: 1,
      model: JSON.stringify({
        info: { name: 'Synthetic profile', kind: 0, private: true },
        receipts: [],
        tables: [
          {
            id: randomUUID(),
            name: 'Synthetic case',
            kind: 'Text',
            fields: Object.entries(fields).map(([name, value]) => ({
              name,
              id: randomUUID(),
              type: 'Text',
              read: true,
              write: false,
              options: {
                fieldEN: 'case.' + name,
                recordValue: value,
                visible: ['Leitung'],
                choices: '',
                mandatory: false,
                initial: '',
                relation: '',
                legacy: false,
                currency: '',
              },
            })),
          },
        ],
      }),
    })
    .execute();
  await database
    .query()
    .insertInto('userPreferences')
    .values({
      id: randomUUID(),
      userId: operator.user.id,
      key: 'office.r14.' + profileId + '.5.0',
      value: JSON.stringify({
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': 'Tabelle lesen, Anhänge',
      }),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    .execute();
  const flow = flowDefinition.parse({
    name: 'Synthetic private draft',
    profileId,
    profileName: 'Synthetic profile',
    instructions: 'Synthetic private instruction',
    goals: ['O1'],
    start: 'manual',
    kind: 'automation',
    event: '',
    mapping: [],
    sourceSettings: {
      akLabel: '',
      akView: '9',
      akChat: false,
      origin: 'Tabelle',
      view: 'Auswahl',
      depth: 1,
      secondary: false,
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
  await database
    .query()
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: operator.user.id,
      flowId,
      revision: 1,
      savedAt: new Date().toISOString(),
      definition: JSON.stringify(flow),
    })
    .execute();
  const activation = { flowId, profileId, revision: 1, sequence: 1 };
  await q
    .insertInto('officeFlowStates')
    .values({
      flowId,
      ownerId: personId,
      revision: 1,
      sequence: 1,
      state: 'active',
      changedAt: new Date().toISOString(),
    })
    .execute();
  await recordActivation(
    q,
    personId,
    activation,
    {
      ok: true,
      foreign: true,
      ambiguous: true,
      duplicate: true,
      empty: true,
      revoked: true,
    } as Parameters<typeof recordActivation>[3],
    [],
    flow,
  );

  // Sample mode is enabled only after boot to exercise the read-only sample
  // command through its production dispatcher without starting generators.
  process.env.APP_SAMPLE_DATA = 'true';
  process.env.OFFICE_SAMPLE_ROUND = '1';
  const workspace = '/systemSettings';
  const manual = workspace + '/officeFlows/manual';
  const manualRequest = {
    flowId,
    profileId,
    revision: 1,
    sequence: 1,
    start: 'manual',
    startView: 9,
    context: { entity: 'companies', id: companyId },
    goals: ['O1'],
    fields: ['name'],
    selection: { mode: 'marked', ids: [companyId] },
    payload: 'Synthetic request',
    operationId: randomUUID(),
  };
  const started = await post(manual, {
    action: 'start',
    request: manualRequest,
  });
  const startBody = await started.json();
  assert.equal(started.status, 200, JSON.stringify(startBody));
  const runId: string = startBody.data.receipt.runId;
  const identity = {
    personId,
    mandateId,
    profileId,
    runId,
    operationId: runId,
  };
  const chargedRequest = { ...manualRequest, operationId: randomUUID() };
  const chargedRun = await post(manual, {
    action: 'start',
    request: chargedRequest,
  });
  const chargedBody = await chargedRun.json();
  assert.equal(chargedRun.status, 200, JSON.stringify(chargedBody));
  const chargedRunId: string = chargedBody.data.receipt.runId;
  const price = {
    modelId: 'local/test',
    version: 'v1',
    input: '2',
    output: '5',
    tools: '0',
  };
  const maximum = { input: 4000, output: 800 };
  const limits = {
    day: '50000',
    mandate: '50000',
    profile: '50000',
    person: '50000',
    run: '50000',
  };
  const settings = (id: string, value: unknown) => ({
    id,
    value: JSON.stringify(value),
    updatedAt: new Date().toISOString(),
  });
  await q
    .insertInto('crmSettings')
    .values([
      settings(modelAuthorizationId(identity), {
        enabled: true,
        personId,
        mandateId,
        profileId,
        price,
        maximum,
        limits,
        timeoutMs: 2000,
      }),
      settings(officeModelPolicyId('editor'), {
        version: 1,
        primary: price.modelId,
        fallbacks: [],
        regions: ['test'],
        grants: [
          {
            key: price.modelId,
            provider: 'local',
            region: 'test',
            contexts: ['manual'],
            dataTypes: ['crm', 'text'],
            tools: [],
          },
        ],
      }),
    ])
    .execute();
  // Populate a reservation in the disposable ledger without dispatching a model.
  await reserveOfficeCost(database, {
    ...identity,
    runId: chargedRunId,
    operationId: chargedRunId,
    price,
    limits,
    maximum: { ...maximum, tools: 0, retries: 0 },
  });
  const proposal = {
    action: 'propose',
    runId,
    expectedRevision: 1,
    request: manualRequest,
  };
  const routes = [
    {
      name: 'knowledge',
      path: `/officeKnowledge?flowId=${flowId}&profileId=${profileId}&revision=1`,
      live: { status: 'blocked', reason: 'unavailable' },
    },
    {
      name: 'model-preview',
      path: manual + '/preview',
      body: { ...proposal, explain: true },
    },
    {
      name: 'cost-receipt',
      path: manual + '/charge',
      body: { ...proposal, runId: chargedRunId, request: chargedRequest },
      live: {
        status: 'reserved',
        maximum: '12000',
        charged: null,
        priceVersion: price.version,
      },
    },
    {
      name: 'case-profile',
      path: workspace + '/officeProfile?profileId=' + profileId,
    },
    { name: 'saved-flows', path: workspace + '/officeFlows' },
    { name: 'access-revision', path: '/workspace/accessRevision' },
    {
      name: 'sample-evidence',
      path: workspace + '/officeEvidence',
      body: { action: 'winterRound', command: { type: 'read' } },
    },
    {
      name: 'simulated-provider',
      path: workspace + '/officeFlows/provider',
      body: {
        profileId,
        slot: '',
        action: 'check',
        candidate: {
          service: 'Lokaler Dienst',
          reference: 'valid',
          models: ['Lokal'],
          tasks: ['Chat'],
          enabled: true,
        },
      },
      live: { revision: 0, available: true, valid: true, models: ['Lokal'] },
    },
  ] as const;
  type Route = (typeof routes)[number];
  const call = (session: Session, route: Route) =>
    session.fetch(
      route.path,
      'body' in route
        ? {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify(route.body),
          }
        : undefined,
    );
  for (const route of routes) {
    const response = await call(operator, route);
    const json = await response.json();
    assert.equal(
      response.status,
      200,
      route.name + ': ' + JSON.stringify(json),
    );
    if ('live' in route) assert.deepEqual(json.data, route.live, route.name);
    if (route.name === 'model-preview') {
      assert.equal(json.data?.model, price.modelId, JSON.stringify(json));
      assert.equal(json.data.name, companyName);
      assert.equal(json.data.ceiling, '12000');
    }
    if (route.name === 'case-profile') {
      assert.equal(json.data.cases.length, 1);
      assert.equal(json.data.cases[0].subject, sampleMarker);
    }
    if (route.name === 'saved-flows') {
      assert.equal(json.data.length, 1);
      assert.equal(json.data[0].definition.instructions, flow.instructions);
    }
    if (route.name === 'access-revision')
      assert.equal(typeof json.data, 'string');
    if (route.name === 'sample-evidence')
      assert(Object.keys(json.data).length > 0);
  }

  const expiredOperator = await signIn(app, credentials);
  const getSession = (session: Session, fresh: boolean) =>
    auth.getSession(new Headers({ cookie: session.cookie }), {
      disableCookieCache: fresh,
      disableRefresh: true,
    });
  const expiring = await getSession(expiredOperator, true);
  assert(expiring);
  mock.timers.enable({
    apis: ['Date'],
    now: new Date(expiring.session.expiresAt).getTime() + 1,
  });
  async function denied(response: Response, expected: number, name: string) {
    assert.equal(response.status, expected, name);
    const json = await response.json();
    assert(!Object.hasOwn(json, 'data'), name);
    assert.equal(
      json.error?.reason,
      expected === 401 ? 'AUTHENTICATION_REQUIRED' : 'FORBIDDEN',
      name,
    );
    if (expected === 403)
      assert.equal(
        response.headers.get('Cache-Control'),
        'private, no-store',
        name,
      );
  }
  try {
    assert.equal(await getSession(expiredOperator, true), null);
    for (const route of routes)
      await denied(await call(expiredOperator, route), 401, route.name);
  } finally {
    mock.timers.reset();
  }

  async function ok(response: Response, action: string) {
    const body = await response.json();
    assert.equal(response.status, 200, action + ': ' + JSON.stringify(body));
    assert(Object.hasOwn(body, 'data'), action);
    return body.data;
  }
  const directoryPath = workspace + '/officeDirectory';
  const profilePath = workspace + '/officeProfile';
  const flowsPath = workspace + '/officeFlows';
  const directoryInput = {
    action: 'new',
    name: 'Synthetic writable profile',
    kind: 3,
    private: true,
    blank: true,
  };
  const created = await ok(
    await post(directoryPath, directoryInput),
    'create private profile',
  );
  assert.equal(created.name, directoryInput.name);
  assert.equal(created.private, true);
  const writeProfileId: string = created.profileId;
  const rule = {
    id: randomUUID(),
    kind: 'term',
    key: 'Synthetic format',
    value: 'Allowed rule',
    source: 'Synthetic record',
    scope: 'personal',
    customerId: '',
    priority: 1,
    approved: true,
    until: '',
  };
  const profileInput = {
    profileId: writeProfileId,
    revision: created.revision,
    change: { action: 'rules', rules: [rule] },
  };
  const edited = await ok(
    await post(profilePath, profileInput),
    'save private rule',
  );
  assert.equal(edited.revision, created.revision + 1);
  assert.deepEqual(edited.model.rules, [rule]);
  const writeFlowId = randomUUID();
  const flowInput = {
    flowId: writeFlowId,
    expectedRevision: 0,
    definition: {
      ...flow,
      profileId: writeProfileId,
      profileName: created.name,
      instructions: 'Allowed draft instruction',
    },
  };
  const saved = await ok(
    await post(flowsPath, flowInput),
    'save private draft',
  );
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.definition, flowInput.definition);

  async function readWrites(session: Session) {
    const [directory, profile, flows] = await Promise.all([
      session
        .fetch(directoryPath)
        .then((response) => ok(response, 'read directory')),
      session
        .fetch(profilePath + '?profileId=' + writeProfileId)
        .then((response) => ok(response, 'read edited profile')),
      session
        .fetch(flowsPath)
        .then((response) => ok(response, 'read saved flows')),
    ]);
    return { directory, profile, flows };
  }
  const committed = await readWrites(operator);
  assert.deepEqual(committed.profile.model.rules, [rule]);
  assert.equal(committed.profile.revision, edited.revision);
  assert(
    committed.directory.some(
      (profile: { profileId: string; name: string }) =>
        profile.profileId === writeProfileId && profile.name === created.name,
    ),
  );
  assert(
    committed.flows.some(
      (entry: typeof saved) =>
        entry.flowId === writeFlowId &&
        entry.revision === saved.revision &&
        entry.definition.instructions === flowInput.definition.instructions,
    ),
  );
  const receipts = () =>
    q
      .selectFrom('mutationReceipts')
      .select(['id', 'digest'])
      .orderBy('id')
      .execute();
  const committedReceipts = await receipts();

  // Sign in again after the expiry probe so the revocation case starts from
  // a valid stored session and a valid signed cache cookie.
  const revoked = await signIn(app, credentials);
  assert(await getSession(revoked, true));
  await users.revokeSessions(revoked.user.id);
  assert(await getSession(revoked, false));
  assert.equal(await getSession(revoked, true), null);
  for (const route of routes)
    await denied(await call(revoked, route), 403, route.name);
  const rejectedWrites = [
    {
      path: directoryPath,
      input: { ...directoryInput, name: 'Rejected profile' },
    },
    {
      path: profilePath,
      input: {
        ...profileInput,
        revision: edited.revision,
        change: {
          action: 'rules',
          rules: [{ ...rule, value: 'Rejected rule' }],
        },
      },
    },
    {
      path: flowsPath,
      input: {
        ...flowInput,
        expectedRevision: saved.revision,
        definition: {
          ...flowInput.definition,
          instructions: 'Rejected instruction',
        },
      },
    },
  ];
  for (const { path, input } of rejectedWrites)
    await denied(await post(path, input, revoked), 403, path);

  const reader = await signIn(app, credentials);
  const current = await getSession(reader, true);
  assert(current && reader.cookie !== revoked.cookie);
  assert.equal(current.user.id, personId);
  assert.deepEqual(await readWrites(reader), committed);
  assert.deepEqual(await receipts(), committedReceipts);
  process.stdout.write(
    JSON.stringify({
      expired: routes.length,
      revokedDenied: routes.length,
      writesUnchanged: rejectedWrites.length,
    }) + '\n',
  );
} finally {
  await server.close();
}
