// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import {
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { mailCredentialVaultToken } from '@nocobase/app-plugin-mail/server';
import type { Application } from '@nocobase/app-server/application';
import {
  defineStandaloneServer,
  type StandaloneServer,
} from '@nocobase/app-server/node';
import {
  resolveAppRuntime,
  startApplicationInScope,
} from '@nocobase/app-server/runtime';
import { createTestAppConfig } from '@nocobase/app-testing/server';
import { databaseManagerToken, type DatabaseManager } from '@nocobase/db';
import { ServiceProvider, type ServiceToken } from '@nocobase/service-provider';
import { APICallError, type LanguageModel } from 'ai';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { createApp } from '../../server/app.js';
import { readEntry } from '../../server/providers/crm/ai-entries.js';
import { AGENT_TRIGGERS } from '../../server/providers/crm/agents.js';
import { approvalReviewerToken } from '../../server/providers/crm/approval-review.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import type { FollowUpPayload } from '../../server/providers/crm/follow-up-jobs.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { leadEvaluatorToken } from '../../server/providers/crm/lead-evaluation.js';
import { opportunityEvaluatorToken } from '../../server/providers/crm/opportunity-evaluation.js';
import { taskPreparerToken } from '../../server/providers/crm/task-preparation.js';
import {
  searchWeb,
  type WebSearcher,
} from '../../server/providers/crm/web-research.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import appRuntime from '../../server/runtime.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';

register();

const origin = 'http://localhost';
const flows = '/systemSettings/officeFlows';
const credentials = {
  username: 'office_g1',
  email: 'office-g1@example.test',
  password: 'Synthetic-G1-fixture-password-114!',
};
const providerType = 'office-g1-memory';
const model = 'g1-synthetic';
const apiKey = 'synthetic-in-memory-key';
const manualInstructions = 'Fasse den geprüften Firmennamen kurz zusammen.';
const answer = 'Synthetische Zusammenfassung aus dem manuellen Kontrolllauf.';
const incomingSubject = 'Synthetischer G1-Eingang';
const approvalVerdict = {
  recommendation: 'needMore',
  summary: 'Synthetische Prüfung.',
  asked: 'Synthetischer Rabatt.',
  precedents: 'Keine Vergleichsfälle.',
  comment: 'Bitte die synthetischen Gründe ergänzen.',
};
const opportunityVerdict = {
  recommendation: 'continue',
  confidence: 'low',
  summary: 'Synthetische Gelegenheit.',
  reasons: ['Synthetische Begründung.'],
  nextStep: null,
};
const preparation = {
  summary: 'Synthetische Vorbereitung.',
  brief: 'Der Termin kann vorbereitet werden.',
};
const leadVerdict = {
  recommendation: 'nurture',
  grade: 'C',
  summary: 'Synthetische Kundenantwort für die Wiedervorlage.',
  reasons: ['Synthetische Kundenantwort.'],
  edition: null,
  invalidReason: null,
  nextStep: null,
  questions: [],
  opportunity: null,
  reviewInDays: 30,
  enrich: [],
};

async function bootFactory(calls: ModelCall[]) {
  // Use Scheduler's own reconciliation-only mode, as its sync CLI does.
  // Keep the real schedule registry and definitions but start no scheduler consumer.
  const require = createRequire(import.meta.url);
  const scheduler = dirname(
    require.resolve('@nocobase/app-plugin-scheduler/package.json'),
  );
  const { schedulerStartupModeToken } = (await import(
    pathToFileURL(join(scheduler, 'dist/server/providers/scheduler.js')).href
  )) as {
    schedulerStartupModeToken: ServiceToken<{
      kind: 'sync-only';
      finalize: boolean;
    }>;
  };

  class InMemoryModel extends ServiceProvider<Application> {
    readonly name = 'test/office-g1-memory-model';
    private unregister?: () => void;

    override boot() {
      const agents = this.app.container.resolve(agentsToken);
      this.unregister = agents.models.providers.register({
        type: providerType,
        title: 'G1 in-memory model',
        kinds: ['chat'],
        keyRequired: true,
        create: (connection) => {
          expect(connection.apiKey).toBe(apiKey);
          return {
            listModels: async () => [model],
            language: (modelId) => {
              expect(modelId).toBe(model);
              return languageModelOf({ modelId }, async (call) => {
                calls.push(call);
                if (call.system?.includes(manualInstructions)) return answer;
                if (call.prompt.includes('"precedents":'))
                  return JSON.stringify(approvalVerdict);
                if (call.prompt.includes('"confidence":'))
                  return JSON.stringify(opportunityVerdict);
                if (call.prompt.includes('"agenda":'))
                  return JSON.stringify(preparation);
                return JSON.stringify(leadVerdict);
              }) as LanguageModel;
            },
          };
        },
      });
    }

    override shutdown() {
      this.unregister?.();
    }
  }

  return defineStandaloneServer({
    rootDir: new URL('../..', import.meta.url).pathname,
    appRuntime,
    async createServer(scope) {
      const app = createApp(await resolveAppRuntime(appRuntime, scope));
      app.container.instance(schedulerStartupModeToken, {
        kind: 'sync-only',
        finalize: false,
      });
      app.addServiceProvider(InMemoryModel);
      return startApplicationInScope(scope, app);
    },
  }).create;
}

async function send(
  session: TestSession,
  path: string,
  data?: unknown,
  method = data === undefined ? 'GET' : 'POST',
) {
  return session.fetch(path, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
}
async function expectData<T = Record<string, unknown>>(
  response: Response,
  status: number,
): Promise<T> {
  const body = await response.json();
  expect({ status: response.status, body }).toMatchObject({ status });
  return body.data;
}
async function rejected(response: Response, status: number) {
  expect({
    status: response.status,
    body: await response.text(),
  }).toMatchObject({
    status,
  });
}

async function snapshot(db: DatabaseManager, calls: readonly ModelCall[]) {
  const q = db.query();
  const count = async (table: string) => {
    const row = await q
      .selectFrom(table)
      .select(({ fn }) => [fn.countAll().as('count')])
      .executeTakeFirstOrThrow();
    return Number(row.count);
  };
  const counted = [
    'officeTrials',
    'officeDocuments',
    'officeFlowStates',
    'agRuns',
    'agRunRequests',
    'agJobs',
    'agRunUsage',
    'agModelUsage',
    'crmTasks',
    'mailSubmissions',
    'mailSyncRuns',
    'scheduleOccurrences',
  ];
  const entries = await q
    .selectFrom('officeEditorLedger')
    .select('kind')
    .execute();
  const ai = await q
    .selectFrom('crmHistory')
    .select(({ fn }) => [fn.countAll().as('count')])
    .where('action', '=', 'ai')
    .executeTakeFirstOrThrow();
  return {
    crmAiEntries: Number(ai.count),
    native: Object.fromEntries(
      await Promise.all(
        counted.map(async (table) => [table, await count(table)] as const),
      ),
    ),
    modelCalls: calls.length,
    costEntries: entries.filter(({ kind }) => String(kind).startsWith('cost-'))
      .length,
    manualRuns: entries.filter(({ kind }) =>
      ['opened', 'resumed', 'cancelled'].includes(String(kind)),
    ).length,
    schedules: await q
      .selectFrom('scheduleDefinitions')
      .select(['id', 'key', 'targetType', 'enabled'])
      .orderBy('id')
      .execute(),
  };
}

async function syntheticIncoming(
  server: StandaloneServer,
  ownerId: string,
  customerAddress: string,
) {
  const require = createRequire(import.meta.url);
  const pkg = dirname(
    require.resolve('@nocobase/app-plugin-mail/package.json'),
  );
  const { mailStoreToken } = (await import(
    pathToFileURL(join(pkg, 'dist/server/tokens.js')).href
  )) as typeof import('../../node_modules/@nocobase/app-plugin-mail/dist/server/tokens.js');
  const store = server.application.container.resolve(mailStoreToken);
  const vault = server.application.container.resolve(mailCredentialVaultToken);
  const credentialReference = await vault.put(
    { synthetic: true },
    { purpose: 'account' },
  );
  const accountId = randomUUID();
  const address = `operator+${accountId}@example.test`;
  const account = await store.saveAccount({
    id: accountId,
    userId: ownerId,
    address,
    provider: { type: 'crm-demo', name: 'crm-demo' },
    credentialReference,
    status: 'active',
    scopes: [],
  });
  const receivedAt = new Date().toISOString();
  // Inject at Mail's native import boundary. There is no provider sync job or remote mailbox.
  await store.commitSyncBatch({
    accountId: account.id,
    folders: [
      {
        providerFolderId: 'demo-inbox',
        name: 'Inbox',
        type: 'inbox',
        kind: 'folder',
      },
    ],
    messages: [
      {
        providerMessageId: 'g1-incoming',
        providerConversationId: 'g1-incoming',
        providerFolderIds: ['demo-inbox'],
        from: { address: customerAddress },
        to: [{ address }],
        cc: [],
        bcc: [],
        replyTo: [],
        references: [],
        subject: incomingSubject,
        text: 'Synthetische Kundenantwort.',
        receivedAt,
        read: false,
        starred: false,
        draft: false,
        attachments: [],
      },
    ],
    deletedProviderMessageIds: [],
    nextCursor: { version: '1', value: 'g1-incoming' },
  });
  return account.id;
}

async function receive(
  server: StandaloneServer,
  session: TestSession,
  lead: { id: string; email: string },
) {
  const accountId = await syntheticIncoming(
    server,
    session.user.id,
    lead.email,
  );
  const query = server.application.container
    .resolve(databaseManagerToken)
    .query();
  expect(
    await query
      .selectFrom('mailMessages')
      .select('subject')
      .where('accountId', '=', accountId)
      .execute(),
  ).toEqual([{ subject: incomingSubject }]);
  const ingress = await expectData<{ written: number }>(
    await send(session, '/mailTimeline/sync', {}),
    200,
  );
  expect(ingress.written).toBeGreaterThan(0);
  expect(
    await query
      .selectFrom('crmHistory')
      .select('recordId')
      .where('action', '=', 'mail')
      .where('recordId', '=', lead.id)
      .execute(),
  ).toEqual([{ recordId: lead.id }]);
}

it('requires explicit opt-in for CRM background work across real restarts and incoming mail', async () => {
  const calls: ModelCall[] = [];
  const secret = randomBytes(32).toString('hex');
  const config = await createTestAppConfig({
    connections: ['main'],
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    config: {
      app: { publicOrigin: origin },
      users: { initialAdmin: credentials },
      auth: { secret, trustedOrigins: [origin] },
      secrets: { keys: [{ version: 1, key: secret }] },
      notification: {
        channels: {
          'system-email': {
            type: 'smtp',
            host: '127.0.0.1',
            port: 1,
            secure: true,
            auth: { user: 'notice@example.test', pass: 'test-only' },
            from: 'notice@example.test',
          },
        },
      },
    },
  });
  let server: StandaloneServer | undefined;
  try {
    vi.stubEnv('APP_SAMPLE_DATA', 'false')
      .stubEnv('OFFICE_ACQUISITION_IMPORT', '0')
      .stubEnv('OFFICE_GMAIL_ADDRESS', undefined)
      .stubEnv('AI_OFFICE_RAILWAY_CLEAR_SAMPLES', '0');
    const network = vi.fn(async () => {
      throw new Error('Unexpected external fetch in G1');
    });
    vi.stubGlobal('fetch', network);
    const boot = await bootFactory(calls);
    let workerId = 0;
    const start = () =>
      boot({
        configPath: config.path,
        viteDevUrl: false,
        env: {
          NODE_ENV: 'test',
          // Each instance creates real sessions in the same database.
          SNOWFLAKE_WORKER_ID: String(workerId++),
          APP_SAMPLE_DATA: 'false',
          DB_DIALECT: 'sqlite',
          DB_FILENAME: String(
            config.testDatabases.connectionConfig('main').filename,
          ),
          APP_STORAGE_DIR: join(config.directory, 'storage'),
          SECRETS_KEYS: '1:' + secret,
          INITIAL_ADMIN_EMAIL: credentials.email,
          INITIAL_ADMIN_USERNAME: credentials.username,
          INITIAL_ADMIN_PASSWORD: credentials.password,
        },
      });
    server = await start();
    const login = (server: StandaloneServer, account = credentials) =>
      signIn(
        {
          fetch: (request) => server.fetch(request),
          publicBasePath: server.application.publicBasePath,
        },
        account,
      );
    let admin = await login(server);
    let db = server.application.container.resolve(databaseManagerToken);
    let q = db.query();
    const agents = server.application.container.resolve(agentsToken);
    const service = await agents.models.services.create({
      title: 'G1 in-memory service',
      provider: providerType,
      baseUrl: 'http://127.0.0.1:1',
      apiKey,
      models: [{ value: model, label: model }],
    });
    const modelId = service.name + '/' + model;
    expect(
      (await agents.models.gateway.catalog('chat')).services,
    ).toContainEqual(
      expect.objectContaining({ name: service.name, provider: providerType }),
    );

    type WorkSwitch = { enabled: boolean; triggers: Record<string, boolean> };
    type Workspace = {
      agents: Record<keyof typeof AGENT_TRIGGERS, WorkSwitch>;
      chat: boolean;
    };
    const getWorkspace = async (session: TestSession) =>
      expectData<Workspace>(await send(session, '/workspace'), 200);
    const getSettings = () =>
      q
        .selectFrom('crmSettings')
        .select('value')
        .where('id', '=', 'agents')
        .executeTakeFirst();
    expect(await getSettings()).toBeUndefined();
    const defaults = await getWorkspace(admin);
    expect(defaults.chat).toBe(true);
    for (const [agent, switches] of Object.entries(defaults.agents)) {
      expect(switches.enabled).toBe(true);
      expect(
        Object.values(switches.triggers).every(
          (on) => on === (agent === 'capture'),
        ),
      ).toBe(true);
    }
    const sellerCredentials = {
      username: 'office_g1_seller',
      email: 'g1-seller@example.test',
      password: 'synthetic-only-seller-password',
    };
    await expectData(
      await send(admin, '/users', {
        ...sellerCredentials,
        name: 'Synthetische G1-Vertriebsrolle',
        roleScopes: { app: ['crm-sales-representative'] },
      }),
      201,
    );
    let seller = await login(server, sellerCredentials);
    const restart = async (active: StandaloneServer) => {
      await active.close();
      server = undefined;
      const next = await start();
      server = next;
      admin = await login(next);
      seller = await login(next, sellerCredentials);
      db = next.application.container.resolve(databaseManagerToken);
      q = db.query();
      return next;
    };
    const customer = await expectData<{ id: string }>(
      await send(seller, '/companies', {
        name: 'Synthetische G1-Firma',
        city: 'Testort',
        ownerId: seller.user.id,
      }),
      201,
    );
    const createLead = async (suffix: string) => {
      // Recognized consumer mailbox domain with a reserved .test suffix.
      const email = `buyer+${suffix}@gmail.test`;
      const lead = await expectData<{ id: string }>(
        await send(seller, '/leads', {
          name: 'Synthetischer G1-Kontakt ' + suffix,
          email,
          ownerId: seller.user.id,
        }),
        201,
      );
      return { id: lead.id, email };
    };
    const lead = await createLead('standard');
    const { profileId } = await expectData<{ profileId: string }>(
      await send(admin, '/systemSettings/officeDirectory', {
        action: 'new',
        name: 'Synthetisches G1-Profil',
        private: true,
        kind: 0,
        blank: true,
      }),
      200,
    );
    const now = new Date().toISOString();
    await q
      .insertInto('userPreferences')
      .values({
        id: randomUUID(),
        userId: admin.user.id,
        key: 'office.r14.' + profileId + '.5.0',
        value: JSON.stringify({
          'Rolle der Testperson': 'Eigentümer',
          'Aktionen je Profil': 'Tabelle lesen, Freigeben',
        }),
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    const mandateId = 'c'.repeat(64);
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: admin.user.id,
        slug: 'synthetic-g1',
        label: 'Synthetisches G1-Mandat',
        programIndustries: '[]',
      })
      .execute();
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        mandateId,
        companyId: customer.id,
        externalId: 'synthetic-g1',
        industry: 'Synthetisch',
      })
      .execute();
    const flowId = randomUUID();
    const definition = {
      name: 'G1 manuelle Firmenprüfung',
      profileId,
      profileName: 'Synthetisches G1-Profil',
      kind: 'automation',
      start: 'manual',
      event: '',
      instructions: manualInstructions,
      goals: ['O1'],
      mapping: [],
      sourceSettings: {
        akLabel: '',
        akView: '9',
        akChat: false,
        origin: 'Kunde',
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
        conditions: ['Profil passt'],
        logic: 'Alle',
        filter: '',
        except: '',
      },
    };
    await rejected(
      await send(admin, flows, {
        flowId,
        expectedRevision: 0,
        definition: { ...definition, start: 'automatic' },
      }),
      400,
    );
    await expectData(
      await send(admin, flows, { flowId, expectedRevision: 0, definition }),
      200,
    );
    const beforeRelease = await snapshot(db, calls);
    const draft = { flowId, profileId, revision: 1, sequence: 0 };
    const activation = { ...draft, state: 'active', confirm: true };
    await rejected(await send(admin, flows + '/state', activation), 400);
    await rejected(
      await send(admin, flows + '/state', {
        ...activation,
        proofId: randomUUID(),
      }),
      409,
    );
    const proof = await expectData<{ passed: boolean; proofId: string }>(
      await send(admin, flows + '/checkRevision', draft),
      200,
    );
    expect(proof.passed).toBe(true);
    await rejected(
      await send(admin, flows + '/state', {
        ...activation,
        proofId: proof.proofId,
        automatic: true,
      }),
      400,
    );
    expect(
      await expectData(
        await send(admin, flows + '/state', {
          ...activation,
          proofId: proof.proofId,
        }),
        200,
      ),
    ).toEqual({ revision: 1, sequence: 1, state: 'active' });

    const price = {
      version: 'g1-v1',
      modelId,
      input: '2',
      output: '3',
      tools: '0',
    };
    const policy = {
      version: 1,
      primary: modelId,
      fallbacks: [],
      regions: ['isolated'],
      grants: [
        {
          key: modelId,
          provider: providerType,
          region: 'isolated',
          contexts: ['manual'],
          dataTypes: ['text', 'crm'],
          tools: [],
        },
      ],
    };
    const identity = { personId: admin.user.id, mandateId, profileId };
    for (const [id, value] of [
      [officeModelPolicyId('editor'), policy],
      [
        modelAuthorizationId(identity),
        {
          ...identity,
          enabled: true,
          price,
          maximum: { input: 4000, output: 800 },
          timeoutMs: 2000,
          limits: {
            day: '30000',
            mandate: '30000',
            profile: '30000',
            person: '30000',
            run: '30000',
          },
        },
      ],
    ] as const)
      await q
        .insertInto('crmSettings')
        .values({ id, value: JSON.stringify(value), updatedAt: now })
        .execute();

    const before = await snapshot(db, calls);
    expect(before.schedules).toEqual(beforeRelease.schedules);
    expect(before).toMatchObject({
      crmAiEntries: 0,
      native: {
        agRuns: 0,
        agRunRequests: 0,
        agJobs: 0,
        agRunUsage: 0,
        agModelUsage: 0,
        officeTrials: 0,
        officeDocuments: 0,
        crmTasks: 0,
        mailSubmissions: 0,
        mailSyncRuns: 0,
        scheduleOccurrences: 0,
      },
      manualRuns: 0,
      costEntries: 0,
      modelCalls: 0,
    });
    server = await restart(server);
    expect(await snapshot(db, calls)).toEqual(before);
    const revised = await expectData<unknown[]>(await send(admin, flows), 200);
    expect(revised).toContainEqual(
      expect.objectContaining({
        flowId,
        revision: 1,
        sequence: 1,
        active: true,
        definition: expect.objectContaining({ start: 'manual' }),
      }),
    );
    expect(
      (
        await server.application.container
          .resolve(agentsToken)
          .models.gateway.catalog('chat')
      ).services,
    ).toContainEqual(
      expect.objectContaining({ name: service.name, provider: providerType }),
    );

    expect(await getSettings()).toBeUndefined();
    await receive(server, admin, lead);

    const dispatch = {
      flowId,
      profileId,
      revision: 1,
      sequence: 1,
      eventId: randomUUID(),
      source: incomingSubject,
    };
    await rejected(
      await send(admin, flows + '/dispatch', {
        ...dispatch,
        trigger: 'E-Mail eingegangen',
      }),
      409,
    );
    await rejected(
      await send(admin, flows + '/dispatch', {
        ...dispatch,
        trigger: 'dialog',
        startView: 16,
      }),
      409,
    );
    await rejected(
      await send(admin, flows + '/dispatch', {
        ...dispatch,
        trigger: 'manual',
        startView: 16,
      }),
      409,
    );
    const request = {
      flowId,
      profileId,
      revision: 1,
      sequence: 1,
      start: 'manual',
      startView: 9,
      context: { entity: 'companies', id: customer.id },
      goals: ['O1'],
      fields: ['name', 'city'],
      selection: { mode: 'marked', ids: [customer.id] },
      payload: 'Firmendaten kurz zusammenfassen.',
      operationId: randomUUID(),
    };
    await rejected(
      await send(admin, flows + '/manual', {
        action: 'start',
        request: { ...request, start: 'event' },
      }),
      400,
    );
    await rejected(
      await send(admin, flows + '/manual', {
        action: 'start',
        request: { ...request, start: 'dialog', startView: 16 },
      }),
      403,
    );

    expect(await snapshot(db, calls)).toEqual(before);

    const opened = await expectData<{
      receipt: { runId: string; revision: number };
    }>(await send(admin, flows + '/manual', { action: 'start', request }), 200);
    const proposal = {
      action: 'propose',
      request,
      runId: opened.receipt.runId,
      expectedRevision: opened.receipt.revision,
    };
    const preview = await expectData<{ reviewId: string; model: string }>(
      await send(admin, flows + '/manual/preview', proposal),
      200,
    );
    expect(preview.model).toBe(modelId);
    expect(calls).toHaveLength(0);
    const confirmed = await expectData(
      await send(admin, flows + '/manual/proposal', {
        ...proposal,
        confirm: true,
        reviewId: preview.reviewId,
      }),
      200,
    );
    expect(confirmed).toEqual({ status: 'ready', text: answer });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      system: expect.stringContaining(definition.instructions),
      prompt: expect.stringContaining('Synthetische G1-Firma'),
    });
    const charge = await expectData(
      await send(admin, flows + '/manual/charge', proposal),
      200,
    );
    expect(charge).toMatchObject({
      status: 'settled',
      charged: '5',
      priceVersion: price.version,
    });
    const after = await snapshot(db, calls);
    expect(after.native).toEqual(before.native);
    expect(after.schedules).toEqual(before.schedules);
    expect(after.costEntries).toBeGreaterThan(0);
    expect(after.manualRuns).toBe(1);
    expect(after.crmAiEntries).toBe(0);
    expect(await getSettings()).toBeUndefined();

    const sparse = {
      opportunities: { enabled: true, triggers: { taskDone: true } },
    };
    await q
      .insertInto('crmSettings')
      .values({
        id: 'agents',
        value: JSON.stringify(sparse),
        updatedAt: new Date().toISOString(),
      })
      .execute();
    expect(
      (await getWorkspace(admin)).agents.opportunities.triggers,
    ).toMatchObject({
      taskDone: true,
      customerReplied: false,
    });

    // Untouched default-on values were copied into legacy snapshots on every
    // save. The former default-off daily switch and stored disables are known.
    const legacy = {
      ...Object.fromEntries(
        Object.entries(AGENT_TRIGGERS).map(([agent, triggers]) => [
          agent,
          {
            enabled: agent !== 'approvals',
            triggers: Object.fromEntries(
              triggers.map((trigger) => [
                trigger,
                trigger === 'daily'
                  ? agent === 'tasks'
                  : trigger !== 'companies',
              ]),
            ),
          },
        ]),
      ),
      assistant: { enabled: false },
    };
    await q
      .updateTable('crmSettings')
      .set({
        value: JSON.stringify(legacy),
        updatedAt: new Date().toISOString(),
      })
      .where('id', '=', 'agents')
      .execute();
    const old = await getWorkspace(admin);
    expect(old.chat).toBe(false);
    expect(old.agents.leads.triggers.customerReplied).toBe(false);
    expect(old.agents.tasks.triggers.daily).toBe(true);
    expect(old.agents.approvals.enabled).toBe(false);
    expect(old.agents.capture.triggers).toEqual({
      leads: true,
      opportunities: true,
      companies: false,
    });
    const legacyLead = await createLead('legacy');
    await receive(server, admin, legacyLead);
    expect(await snapshot(db, calls)).toEqual(after);

    const changeReplyTrigger = (session: TestSession, enabled: boolean) =>
      send(
        session,
        '/aiAgents/leads/switches',
        {
          triggers: { customerReplied: enabled },
        },
        'PUT',
      );
    await rejected(await changeReplyTrigger(seller, true), 403);
    const optedIn = await expectData<Workspace['agents']>(
      await changeReplyTrigger(admin, true),
      200,
    );
    expect(optedIn.leads.triggers).toMatchObject({
      customerReplied: true,
      created: false,
      companyChanged: false,
    });
    expect(optedIn.tasks.triggers.daily).toBe(true);
    expect((await getWorkspace(admin)).chat).toBe(false);

    const readFollowUps = async (id: string) =>
      (
        await q
          .selectFrom('crmHistory')
          .selectAll()
          .where('action', '=', 'ai')
          .where('recordId', '=', id)
          .execute()
      ).map((entry) => readEntry(entry));
    server = await restart(server);
    const restoredOptIn = await getWorkspace(admin);
    expect(restoredOptIn.agents).toEqual(optedIn);
    expect(restoredOptIn.chat).toBe(false);
    const optedInLead = await createLead('opt-in');
    await receive(server, admin, optedInLead);
    await expect
      .poll(() => readFollowUps(optedInLead.id), { timeout: 5000 })
      .toEqual([
        expect.objectContaining({
          status: 'pending',
          ai: expect.objectContaining({
            trigger: 'customerReplied',
            result: expect.objectContaining({ recommendation: 'nurture' }),
          }),
        }),
      ]);
    expect(calls).toHaveLength(2);
    const approved = await snapshot(db, calls);
    expect(approved.native.agModelUsage).toBeGreaterThan(
      after.native.agModelUsage,
    );
    expect(approved.crmAiEntries).toBe(1);

    const [revoked, assistant] = await Promise.all([
      changeReplyTrigger(admin, false),
      send(admin, '/aiAgents/assistant/switch', { enabled: true }, 'PUT'),
    ]);
    expect(
      (await expectData<Workspace['agents']>(revoked, 200)).leads.triggers
        .customerReplied,
    ).toBe(false);
    expect(await expectData(assistant, 200)).toEqual({ enabled: true });
    const afterRevocation = await getWorkspace(admin);
    expect(afterRevocation.chat).toBe(true);
    expect(afterRevocation.agents.leads.triggers.customerReplied).toBe(false);
    const revokedLead = await createLead('revoked');
    await receive(server, admin, revokedLead);
    expect(await snapshot(db, calls)).toEqual(approved);

    server = await restart(server);
    const persisted = await getWorkspace(admin);
    expect(persisted.agents).toEqual(afterRevocation.agents);
    expect(persisted.chat).toBe(true);
    const restartLead = await createLead('restart');
    await receive(server, admin, restartLead);
    expect(await snapshot(db, calls)).toEqual(approved);

    await expectData(
      await send(seller, `/leads/${restartLead.id}/evaluate`, {}),
      201,
    );
    await expect
      .poll(() => readFollowUps(restartLead.id), { timeout: 5000 })
      .toEqual([
        expect.objectContaining({
          status: 'pending',
          ai: expect.objectContaining({
            result: expect.objectContaining({ recommendation: 'nurture' }),
          }),
        }),
      ]);
    expect((await readFollowUps(restartLead.id))[0].ai.trigger).toBeUndefined();
    for (const blocked of [lead, legacyLead, revokedLead])
      expect(await readFollowUps(blocked.id)).toEqual([]);
    expect(calls).toHaveLength(3);
    expect((await snapshot(db, calls)).crmAiEntries).toBe(2);
    const setAgent = (
      agent: keyof typeof AGENT_TRIGGERS,
      input: { enabled?: boolean; triggers?: Record<string, boolean> },
    ) => send(admin, '/aiAgents/' + agent + '/switches', input, 'PUT');
    await Promise.all([
      changeReplyTrigger(admin, true).then((response) =>
        expectData(response, 200),
      ),
      // Submit this change against the same settings row and agent.
      setAgent('leads', { triggers: { taskDone: true } }).then((response) =>
        expectData(response, 200),
      ),
    ]);
    expect((await getWorkspace(admin)).agents.leads.triggers).toMatchObject({
      customerReplied: true,
      taskDone: true,
    });

    const justBefore = await createLead('just-before-model');
    const beforeLateRevocation = await snapshot(db, calls);
    const gateway =
      server.application.container.resolve(agentsToken).models.gateway;
    const languageModel = gateway.languageModel.bind(gateway);
    const permittedToReturn = Promise.withResolvers<void>();
    let reachedGateway = false;
    const pauseAtGateway = vi
      .spyOn(gateway, 'languageModel')
      .mockImplementationOnce(async (...args) => {
        const language = await languageModel(...args);
        reachedGateway = true;
        await permittedToReturn.promise;
        return language;
      });
    try {
      await receive(server, admin, justBefore);
      await expect.poll(() => reachedGateway, { timeout: 5000 }).toBe(true);
      expect(calls).toHaveLength(beforeLateRevocation.modelCalls);
      await Promise.all([
        changeReplyTrigger(admin, false).then((response) =>
          expectData(response, 200),
        ),
        setAgent('leads', { triggers: { taskDone: false } }).then((response) =>
          expectData(response, 200),
        ),
      ]);
      await expectData(await changeReplyTrigger(admin, true), 200);
      expect((await getWorkspace(admin)).agents.leads.triggers).toMatchObject({
        customerReplied: true,
        taskDone: false,
      });
    } finally {
      permittedToReturn.resolve();
      pauseAtGateway.mockRestore();
    }
    const blockedRun = (trigger: string) =>
      expect.objectContaining({
        status: 'failed',
        ai: expect.objectContaining({
          trigger,
          error: 'automaticWorkNotAuthorized',
        }),
      });
    await expect
      .poll(() => readFollowUps(justBefore.id), { timeout: 5000 })
      .toEqual([blockedRun('customerReplied')]);
    expect(calls).toHaveLength(beforeLateRevocation.modelCalls);
    expect((await snapshot(db, calls)).native.agModelUsage).toBe(
      beforeLateRevocation.native.agModelUsage,
    );

    // Hold the real consumers' persisted entries before a worker can claim
    // them. The next boot loads and executes them through its real queue.
    const queued: FollowUpPayload[] = [];
    const holdForRestart = async (payload: FollowUpPayload) => {
      queued.push(payload);
    };
    const container = server.application.container;
    container.resolve(leadEvaluatorToken).useJobs(holdForRestart);
    container.resolve(opportunityEvaluatorToken).useJobs(holdForRestart);
    container.resolve(approvalReviewerToken).useJobs(holdForRestart);
    const taskPreparer = container.resolve(taskPreparerToken);
    taskPreparer.useJobs(holdForRestart);

    await expectData(
      await setAgent('opportunities', { triggers: { opened: true } }),
      200,
    );
    await expectData(
      await setAgent('approvals', {
        enabled: true,
        triggers: { submitted: true },
      }),
      200,
    );
    const queuedLead = await createLead('queued');
    await receive(server, admin, queuedLead);
    const opp = await expectData<{ id: string }>(
      await send(seller, '/opportunities', {
        name: 'Synthetische G1-Chance',
        companyId: customer.id,
        ownerId: seller.user.id,
      }),
      201,
    );
    const approverCredentials = {
      username: 'office_g1_approver',
      email: 'g1-approver@example.test',
      password: 'synthetic-only-approver-password',
    };
    await expectData(
      await send(admin, '/users', {
        ...approverCredentials,
        name: 'Synthetische G1-Freigabe',
        roleScopes: { app: ['crm-sales-manager'] },
      }),
      201,
    );
    let approver = await login(server, approverCredentials);
    const approval = await expectData<{ id: string }>(
      await send(seller, '/approvals', {
        name: 'Synthetischer Rabatt',
        opportunityId: opp.id,
        topic: 'discount',
        description: 'Synthetische Begründung',
        approverId: approver.user.id,
      }),
      201,
    );
    await expectData(
      await send(seller, `/approvals/${approval.id}/submit`, {}),
      200,
    );
    const task = await expectData<{ id: string }>(
      await send(seller, '/tasks', {
        name: 'Synthetische Vorbereitung',
        ownerId: seller.user.id,
        leadId: queuedLead.id,
        dueAt: new Date(Date.now() + 3600000).toISOString(),
      }),
      201,
    );
    const crm = container.resolve(crmToken);
    const sellerActor = crmActor(crm.authz, { id: seller.user.id });
    expect(
      await taskPreparer.request(sellerActor, task.id, 'daily'),
    ).not.toBeNull();

    await expect
      .poll(() => queued.map(({ entity }) => entity).sort(), { timeout: 5000 })
      .toEqual(['approvals', 'leads', 'opportunities', 'tasks']);
    const waiting = [
      { id: queuedLead.id, trigger: 'customerReplied' },
      { id: opp.id, trigger: 'opened' },
      { id: approval.id, trigger: 'submitted' },
      { id: task.id, trigger: 'daily' },
    ];
    for (const { id, trigger } of waiting)
      expect(await readFollowUps(id)).toEqual([
        expect.objectContaining({
          status: 'running',
          ai: expect.objectContaining({
            trigger,
            automaticGrant: expect.any(String),
          }),
        }),
      ]);
    const beforeReplay = await snapshot(db, calls);
    await expectData(await setAgent('leads', { enabled: false }), 200);
    await expectData(await setAgent('leads', { enabled: true }), 200);
    await expectData(
      await setAgent('opportunities', { triggers: { opened: false } }),
      200,
    );
    await expectData(
      await setAgent('approvals', { triggers: { submitted: false } }),
      200,
    );
    await expectData(
      await setAgent('tasks', { triggers: { daily: false } }),
      200,
    );

    server = await restart(server);
    approver = await login(server, approverCredentials);
    for (const { id, trigger } of waiting)
      await expect
        .poll(() => readFollowUps(id), { timeout: 5000 })
        .toEqual([blockedRun(trigger)]);
    const afterReplay = await snapshot(db, calls);
    expect(afterReplay.modelCalls).toBe(beforeReplay.modelCalls);
    expect(afterReplay.native.agModelUsage).toBe(
      beforeReplay.native.agModelUsage,
    );
    expect(afterReplay.costEntries).toBe(beforeReplay.costEntries);

    await expectData(
      await send(approver, `/approvals/${approval.id}/review`, {}),
      201,
    );
    await expect
      .poll(
        async () =>
          (await readFollowUps(approval.id)).map((row) => row.status).sort(),
        { timeout: 5000 },
      )
      .toEqual(['failed', 'pending']);
    expect(calls).toHaveLength(beforeReplay.modelCalls + 1);

    for (const [id, path] of [
      [opp.id, `/opportunities/${opp.id}/evaluate`],
      [task.id, `/tasks/${task.id}/prepare`],
    ]) {
      await expectData(await send(seller, path, {}), 201);
      await expect
        .poll(
          async () => (await readFollowUps(id)).map((row) => row.status).sort(),
          { timeout: 5000 },
        )
        .toEqual(['failed', 'pending']);
      const entries = await readFollowUps(id);
      expect(
        entries.find((entry) => entry.status === 'pending')?.ai.trigger,
      ).toBeUndefined();
    }
    expect(network).not.toHaveBeenCalled();
  } finally {
    try {
      await server?.close();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await config.dispose();
    }
  }
}, 120000);

it('rechecks automatic web research after model lookup and before provider fallback', async () => {
  const doGenerate = vi.fn(async () => answer);
  const language = languageModelOf({ modelId: model }, doGenerate);
  const search = vi.fn<WebSearcher['search']>();
  let allowed = true;
  const authorize = async () => {
    if (!allowed) throw new Error('automaticWorkNotAuthorized');
  };
  const lookup = Promise.withResolvers<typeof language>();
  const searcher: WebSearcher = {
    service: providerType,
    model,
    languageModel: () => lookup.promise,
    search,
  };

  const pending = searchWeb(searcher, incomingSubject, {
    authorize,
    search: false,
  });
  allowed = false;
  lookup.resolve(language);
  await expect(pending).rejects.toThrow('automaticWorkNotAuthorized');
  expect(doGenerate).not.toHaveBeenCalled();

  allowed = true;
  doGenerate.mockImplementationOnce(async () => {
    allowed = false;
    throw new APICallError({
      message: 'Synthetic rejection of the provider reasoning option',
      url: 'http://127.0.0.1:1',
      requestBodyValues: {},
      statusCode: 400,
    });
  });
  await expect(
    searchWeb(searcher, incomingSubject, { authorize, search: false }),
  ).rejects.toThrow('automaticWorkNotAuthorized');
  expect(doGenerate).toHaveBeenCalledTimes(1);
  expect(search).not.toHaveBeenCalled();
});

it('X08 isolated restart with restored profile and new model availability', async () => {
  const calls: ModelCall[] = [];
  const secret = randomBytes(32).toString('hex');
  const config = await createTestAppConfig({
    connections: ['main'],
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    config: {
      app: { publicOrigin: origin },
      users: { initialAdmin: credentials },
      auth: { secret, trustedOrigins: [origin] },
      secrets: { keys: [{ version: 1, key: secret }] },
      notification: {
        channels: {
          'system-email': {
            type: 'smtp',
            host: '127.0.0.1',
            port: 1,
            secure: true,
            auth: { user: 'notice@example.test', pass: 'test-only' },
            from: 'notice@example.test',
          },
        },
      },
    },
  });
  let server: StandaloneServer | undefined;
  try {
    vi.stubEnv('APP_SAMPLE_DATA', 'false')
      .stubEnv('OFFICE_ACQUISITION_IMPORT', '0')
      .stubEnv('OFFICE_GMAIL_ADDRESS', undefined)
      .stubEnv('AI_OFFICE_RAILWAY_CLEAR_SAMPLES', '0');
    const network = vi.fn(async () => {
      throw new Error('Unexpected external fetch in G1');
    });
    vi.stubGlobal('fetch', network);
    const boot = await bootFactory(calls);
    let workerId = 0;
    const start = () =>
      boot({
        configPath: config.path,
        viteDevUrl: false,
        env: {
          NODE_ENV: 'test',
          // Each instance creates real sessions in the same database.
          SNOWFLAKE_WORKER_ID: String(workerId++),
          APP_SAMPLE_DATA: 'false',
          DB_DIALECT: 'sqlite',
          DB_FILENAME: String(
            config.testDatabases.connectionConfig('main').filename,
          ),
          APP_STORAGE_DIR: join(config.directory, 'storage'),
          SECRETS_KEYS: '1:' + secret,
          INITIAL_ADMIN_EMAIL: credentials.email,
          INITIAL_ADMIN_USERNAME: credentials.username,
          INITIAL_ADMIN_PASSWORD: credentials.password,
        },
      });
    server = await start();
    const login = (server: StandaloneServer, account = credentials) =>
      signIn(
        {
          fetch: (request) => server.fetch(request),
          publicBasePath: server.application.publicBasePath,
        },
        account,
      );
    let admin = await login(server);
    let db = server.application.container.resolve(databaseManagerToken);

    const scope = 'd'.repeat(64);
    await db
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'restart',
        label: 'Restart',
        ownerId: admin.user.id,
        programIndustries: '[]',
      })
      .execute();
    type Saved = import('../../client/c-contract.js').Profile;
    const action = async <T>(input: unknown) =>
      expectData<T>(await send(admin, '/workspace/profileDesk', input), 200);
    const before = await snapshot(db, calls);
    const empty = {
      id: '',
      name: 'Source',
      scope,
      revision: 0,
      icon: 'industry',
      color: 'sand',
      labels: [],
      companies: [],
      contacts: [],
      accounts: [],
      domains: [],
      excluded: [],
      draft: false,
    };
    const source = await action<Saved>({ action: 'save', profile: empty });
    const copy = await action<Saved>({
      action: 'save',
      profile: { ...empty, name: 'Copy' },
      origin: { sourceId: source.id, sourceRevision: source.revision },
    });
    expect(await snapshot(db, calls)).toEqual(before);
    await server.close();
    server = undefined;
    const file = String(config.testDatabases.connectionConfig('main').filename);
    const { copyFile, rename } = await import('node:fs/promises');
    await copyFile(file, file + '.snapshot');
    await rename(file + '.snapshot', file);
    server = await start();
    db = server.application.container.resolve(databaseManagerToken);
    admin = await login(server);
    const catalog = await action<{ profiles: Saved[] }>({ action: 'catalog' });
    expect(catalog.profiles).toContainEqual(copy);
    expect(await snapshot(db, calls)).toEqual(before);
    const agents = server.application.container.resolve(agentsToken);
    const service = await agents.models.services.create({
      title: 'G1 in-memory service',
      provider: providerType,
      baseUrl: 'http://127.0.0.1:1',
      apiKey,
      models: [{ value: model, label: model }],
    });

    expect(
      (await agents.models.gateway.catalog('chat')).services,
    ).toContainEqual(
      expect.objectContaining({ name: service.name, provider: providerType }),
    );

    expect(await snapshot(db, calls)).toEqual(before);
    const draft = await action<Saved>({
      action: 'save',
      profile: { ...copy, draft: true },
    });
    expect(draft.revision).toBe(copy.revision + 1);
    expect(await snapshot(db, calls)).toEqual(before);
    expect(network).not.toHaveBeenCalled();
  } finally {
    try {
      await server?.close();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await config.dispose();
    }
  }
}, 120000);
