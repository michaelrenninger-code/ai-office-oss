import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import agentsPlugin from '@nocobase/app-plugin-agents/server';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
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
import { IdGeneratorProvider } from '@nocobase/app-server/id-generator';
import { loggingToken } from '@nocobase/app-server/logging';
import { bindAppCommand, runAppCommand } from '@nocobase/app-testing/cli';
import {
  createDatabaseManager,
  createMigrator,
  databaseManagerToken,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite, sqliteDriver } from '@nocobase/db-sqlite';
import { Hono } from 'hono';
import { vi } from 'vitest';
import type { z } from 'zod';
import OfficeModelSetup from '../../cli/commands/office-model-setup.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import nativeRecords from '../../database/main/migrations/202612280005_office_native_records.js';
import businessRecords from '../../database/main/migrations/202612280004_office_business_records.js';
import type { CrmModelService } from '../../server/config/ai.js';
import { provisionModelServices } from '../../server/providers/crm-agents/model-services.js';
import {
  crmActor,
  registerCrmResources,
} from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { manualRequest } from '../../server/providers/crm/office-manual-context.js';
import { officeManualProposal } from '../../server/providers/crm/office-manual-proposal.js';
import type { OfficeModelReadinessRequest } from '../../server/providers/crm/office-model-readiness.js';
import { recordActivation } from '../../server/providers/crm/office-modul-activation.js';
import type { profileModel } from '../../server/providers/crm/office-profile.js';
import {
  crmErrorHandler,
  crmGuard,
  personalSession,
  type CrmEnv,
} from '../../server/routes/context.js';
import { registerManualRoutes } from '../../server/routes/office-manual.js';
import { registerOfficeModelReadinessRoutes } from '../../server/routes/office-model-readiness.js';
import { registerWorkspaceRoutes } from '../../server/routes/workspace.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';

const origin = 'http://localhost';
const base = '/systemSettings/officeFlows/manual';
const readiness = '/systemSettings/officeModelReadiness';
const formulaReport = '/systemSettings/officeProfile/formulaResults';
const resolve = createRequire(import.meta.url).resolve;
type Endpoint = 'first' | 'second';
type TestCall = { endpoint: Endpoint; call: ModelCall };
type Rate = { version: string; input: string; output: string };
type FormulaProfile = {
  tables: z.infer<typeof profileModel>['tables'];
  fields: { tableId: string; fieldId: string; recordId?: string }[];
  otherMandate?: boolean;
  tableActions?: string;
  startView?: 9 | 16;
  dialog?: boolean;
};
type FormulaRecord = {
  id: string;
  tableId: string;
  name: string;
  values: Record<string, string>;
};
type RecordScope = { ownerId: string; profileId: string; scopeId: string };

export async function officeModelLifecycleFixture(
  answer: (call: TestCall) => Promise<string> = async () =>
    'Synthetic manual proposal',
  { deferNativeInstall = false } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'office-model-lifecycle-'));
  const cleanup: (() => void | Promise<void>)[] = [
    () => rm(directory, { force: true, recursive: true }),
  ];
  const close = async () => {
    try {
      await cleanup.pop()?.();
    } finally {
      if (cleanup.length) await close();
    }
  };

  try {
    const databaseConfig = {
      default: 'main',
      connections: {
        main: sqlite({ filename: join(directory, 'office.sqlite') }),
      },
      drivers: { sqlite: sqliteDriver },
    };
    const db = createDatabaseManager({
      ...databaseConfig,
      metadataStore: new InMemoryCollectionMetadataStore(),
    });
    cleanup.push(() => db.destroy());
    await db.connect();
    await createMigrator({
      database: db,
      sources: [
        '@nocobase/app-plugin-authentication',
        '@nocobase/app-plugin-authorization',
        '@nocobase/app-plugin-users',
        '@nocobase/app-plugin-agents',
      ].map((packageName) => ({
        packageName,
        directory: join(
          dirname(resolve(packageName + '/package.json')),
          'dist/database/migrations',
        ),
      })),
      taskFilter: ({ packageName, name }) =>
        packageName !== '@nocobase/app-plugin-agents' ||
        [
          '202610020008_ag_create_conversations',
          '202610020010_ag_create_model_services',
        ].includes(name),
    }).latest();

    const builder = db.builder();
    for (const migration of [
      bindingSchema,
      profiles,
      versions,
      states,
      ledger,
      acquisition,
      businessRecords,
      nativeRecords,
    ])
      await migration.up({ builder } as never);
    await builder.createCollection('crmSettings', (c) => {
      c.string('id', { length: 64 }).primary();
      c.json('value');
      c.datetime('updatedAt');
    });
    await builder.createCollection('crmCompanies', (c) => {
      c.string('id').primary();
      c.string('name');
      c.string('city');
      c.string('currency');
      c.decimal('annualRevenue', { precision: 18, scale: 2 });
      c.string('ownerId');
      c.datetime('updatedAt');
    });
    const q = db.query();

    const connection = db.connection();
    const auth = createAuthentication({
      connection,
      secret: 'synthetic-office-model-lifecycle-session-secret',
      baseURL: origin,
      session: { storeSessionInDatabase: true },
      emailAndPassword: { enabled: true, disableSignUp: true },
    });
    cleanup.push(() => auth.close());
    const users = createUserAdministrationService({ auth, connection });
    const authorization = createAppAuthorization({ connection });
    registerCrmResources(authorization);
    await authorization.permissionSets.create({
      key: 'root',
      title: 'Synthetic operator',
      grants: [],
    });

    const paths = createAppPaths({ rootDir: directory, storageDir: directory });
    const config = new Map<string, unknown>([
      ['app', { name: 'synthetic-office-model-lifecycle', publicBasePath: '' }],
      ['database', databaseConfig],
    ]);
    function createApp() {
      const app = new Application({
        paths,
        config: config as unknown as ApplicationConfig,
        nodeEnv: 'test',
      });
      app.container.instance(databaseManagerToken, db);
      app.container.instance(loggingToken, {
        getLogger: () => ({ warn: vi.fn() }),
      } as never);
      app.container.instance(authenticationToken, auth);
      app.container.instance(authorizationToken, authorization);
      app.container.instance(crmToken, { database: db } as never);
      app.addServiceProvider(IdGeneratorProvider);
      app.addServiceProviders(agentsPlugin.serviceProviders ?? []);
      return app;
    }

    const app = createApp();
    cleanup.push(() => app.shutdown());
    app.registerProviders();
    const agents = app.container.resolve(agentsToken);
    const calls: TestCall[] = [];
    function registerService(endpoint: Endpoint) {
      // The SDK adapter is an in-process fake. The native registry, service
      // storage, catalog and gateway remain the application's implementations.
      const provider = 'office-fixture-' + endpoint;
      const model = 'text-proposal';
      const unregister = agents.models.providers.register({
        type: provider,
        title: 'Synthetic ' + endpoint,
        kinds: ['chat'],
        defaultBaseUrl: origin,
        create: () => ({
          language: (modelId) =>
            languageModelOf({ provider, modelId }, async (call) => {
              const captured = { endpoint, call };
              calls.push(captured);
              return answer(captured);
            }),
        }),
      });
      cleanup.push(unregister);
      const name = 'office-fixture-' + endpoint;
      const title = 'Office Fixture ' + endpoint;
      return {
        name,
        title,
        provider,
        modelId: name + '/' + model,
        async install(enabled: boolean) {
          const service = await agents.models.services.create({
            title,
            provider,
            enabled,
            models: [{ value: model, kind: 'chat' }],
          });
          if (service.name !== name)
            throw new Error('Unexpected native service name');
        },
      };
    }

    const first = registerService('first');
    const second = registerService('second');
    if (!deferNativeInstall) {
      await first.install(true);
      await second.install(true);
    }
    const router = new Hono<CrmEnv>().onError(crmErrorHandler);
    registerOfficeModelReadinessRoutes(app, router);
    router.use(base, ...crmGuard(app));
    router.use(base + '/*', ...crmGuard(app));
    registerManualRoutes(app, router);
    router.use(formulaReport, ...crmGuard(app), personalSession(app));
    registerWorkspaceRoutes(app, router);
    const command = bindAppCommand(OfficeModelSetup, {
      rootDir: directory,
      id: 'app:office-model-setup',
      loadRuntime: async () =>
        ({ env: {}, scope: { destroy: async () => {} } }) as never,
      createApp,
    });

    async function operator(label: Endpoint, formulaProfile?: FormulaProfile) {
      const credentials = {
        email: label + '@example.test',
        password: 'Synthetic-' + randomUUID(),
      };
      const person = await users.create({
        name: 'Synthetic ' + label,
        ...credentials,
      });
      await authorization.permissionSets.assign({
        permissionSet: 'root',
        subject: { type: 'user', id: person.id },
      });
      const profileId = randomUUID();
      const flowId = randomUUID();
      const companyId = randomUUID();
      const mandateId = (label === 'first' ? 'a' : 'b').repeat(64);
      const now = new Date().toISOString();
      const version = { flowId, profileId, revision: 1, sequence: 1 };
      const start = formulaProfile?.dialog ? 'dialog' : 'manual';
      const startView = formulaProfile?.startView ?? 9;
      const definition = flowDefinition.parse({
        profileId,
        name: 'Synthetic text proposal',
        profileName: 'Synthetic profile',
        instructions: 'Draft a short fictional text.',
        goals: ['O1'],
        kind: start === 'dialog' ? 'chat' : 'automation',
        event: '',
        mapping: [],
        start,
        sourceSettings: {
          akLabel: '',
          akView: '9',
          akChat:
            startView === 16 ||
            formulaProfile?.fields.some(({ recordId }) => !!recordId) === true,
          origin: 'Tabelle',
          view: 'Auswahl',
          secondary: false,
          depth: 1,
          readTables: ['crm:crmCompanies'],
          ...(formulaProfile && { formulaFields: formulaProfile.fields }),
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
      const insertMandate = (id: string, slug: string) =>
        q
          .insertInto('officeAcqMandates')
          .values({
            id,
            ownerId: person.id,
            slug,
            label: 'Synthetic mandate',
            programIndustries: '[]',
          })
          .execute();
      await insertMandate(mandateId, label);
      const profileMandate = formulaProfile?.otherMandate
        ? (label === 'first' ? 'c' : 'd').repeat(64)
        : mandateId;
      if (profileMandate !== mandateId)
        await insertMandate(profileMandate, label + '-other');
      const binding = {
        id: profileId,
        scope: profileMandate,
        revision: 1,
        name: 'Synthetic profile',
        icon: '',
        color: '',
        labels: [],
        companies: [],
        contacts: [],
        accounts: [],
        domains: [],
        excluded: [],
        draft: false,
      };
      if (formulaProfile)
        await q
          .insertInto('officeProfileBindings')
          .values({
            id: profileId,
            ownerId: person.id,
            scope: profileMandate,
            revision: binding.revision,
            config: JSON.stringify(binding),
          })
          .execute();
      await q
        .insertInto('crmCompanies')
        .values({
          id: companyId,
          name: 'SYNTHETIC_LIFECYCLE_COMPANY_' + label,
          city: 'Synthetic city',
          annualRevenue: 123.45,
          currency: 'EUR',
          ownerId: person.id,
          updatedAt: now,
        })
        .execute();
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          companyId,
          mandateId,
          externalId: label,
          industry: 'Test',
        })
        .execute();
      await q
        .insertInto('officeProfileData')
        .values({
          ownerId: person.id,
          profileId,
          revision: 1,
          model: JSON.stringify({
            info: { name: 'Synthetic', kind: 0, private: false },
            tables: formulaProfile?.tables ?? [],
            receipts: [],
          }),
        })
        .execute();
      await q
        .insertInto('officeFlowVersions')
        .values({
          id: randomUUID(),
          ownerId: person.id,
          flowId,
          revision: 1,
          definition: JSON.stringify(definition),
          savedAt: now,
        })
        .execute();
      await q
        .insertInto('officeFlowStates')
        .values({
          ownerId: person.id,
          flowId,
          revision: 1,
          sequence: 1,
          state: 'active',
          changedAt: now,
        })
        .execute();
      await q
        .insertInto('userPreferences')
        .values({
          userId: person.id,
          key: 'office.r14.' + profileId + '.5.0',
          id: randomUUID(),
          createdAt: now,
          updatedAt: now,
          value: JSON.stringify({
            'Rolle der Testperson': 'Leser',
            'Aktionen je Profil':
              formulaProfile?.tableActions ?? 'Tabelle lesen',
          }),
        })
        .execute();
      await recordActivation(
        q,
        person.id,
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

      const signIn = await auth.handler(
        new Request(origin + '/api/auth/sign-in/email', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(credentials),
        }),
      );
      if (!signIn.ok) throw new Error('Synthetic sign-in failed');
      const cookie = signIn.headers
        .getSetCookie()
        .map((entry) => entry.split(';', 1)[0])
        .join('; ');
      const post = async (path: string, input: unknown) =>
        router.request(origin + path, {
          method: 'POST',
          headers: { cookie, origin, 'content-type': 'application/json' },
          body: JSON.stringify(input),
        });
      async function openRun(content: string) {
        const request = manualRequest.parse({
          ...version,
          start,
          startView,
          context: { entity: 'companies', id: companyId },
          fields: ['name', 'city'],
          goals: ['O1'],
          selection: { mode: 'marked', ids: [companyId] },
          payload: content,
          operationId: randomUUID(),
        });
        return {
          request,
          response: await post(base, { action: 'start', request }),
        };
      }
      const target = { personId: person.id, mandateId, profileId };
      return {
        async seedRecord(
          record: FormulaRecord,
          scope: Partial<RecordScope> = {},
          original?: 'selected' | 'other',
        ) {
          const nativeId = original === 'other' ? randomUUID() : companyId;
          if (original === 'other') {
            await q
              .insertInto('crmCompanies')
              .values({
                id: nativeId,
                name: 'SYNTHETIC_OTHER_COMPANY',
                city: 'Test',
                ownerId: person.id,
                updatedAt: now,
              })
              .execute();
            await q
              .insertInto('officeAcqMembers')
              .values({
                id: randomUUID(),
                companyId: nativeId,
                mandateId,
                externalId: 'another',
                industry: 'Test',
              })
              .execute();
          }
          await q
            .insertInto('officeBusinessRecords')
            .values({
              ...record,
              ...(original && {
                nativeEntity: 'companies',
                nativeId,
                nativeCompanyId: nativeId,
              }),
              values: JSON.stringify(record.values),
              revision: 1,
              schemaRevision: 1,
              ownerId: person.id,
              profileId,
              scopeId: mandateId,
              ...scope,
            })
            .execute();
        },
        async reviseRevenue() {
          await q
            .updateTable('crmCompanies')
            .set({ annualRevenue: 432.1 })
            .where('id', '=', companyId)
            .execute();
        },
        async reviseRecord(record: FormulaRecord) {
          // Change just the source row to isolate its revision from the profile's
          // broader edit fence and the review's emitted exact value.
          const updated = await q
            .updateTable('officeBusinessRecords')
            .set({
              name: record.name,
              values: JSON.stringify(record.values),
              revision: 2,
            })
            .where('id', '=', record.id)
            .where('ownerId', '=', person.id)
            .where('profileId', '=', profileId)
            .where('scopeId', '=', mandateId)
            .where('tableId', '=', record.tableId)
            .where('revision', '=', 1)
            .execute();
          if (!updated.updatedCount)
            throw new Error('Synthetic record edit failed');
        },
        formulaReport: (tableId: string, recordId: string) =>
          router.request(
            origin +
              formulaReport +
              '?' +
              new URLSearchParams({
                view: 'records',
                profileId,
                tableId,
                recordId,
              }),
            { headers: { cookie, origin } },
          ),
        async setProfileActions(tableActions: string) {
          await q
            .updateTable('userPreferences')
            .set({
              value: JSON.stringify({
                'Rolle der Testperson': 'Leser',
                'Aktionen je Profil': tableActions,
              }),
              updatedAt: new Date().toISOString(),
            })
            .where('userId', '=', person.id)
            .where('key', '=', 'office.r14.' + profileId + '.5.0')
            .execute();
        },
        async withdrawProfile() {
          await q
            .updateTable('officeProfileBindings')
            .set({
              revision: binding.revision + 1,
              config: JSON.stringify({
                ...binding,
                revision: binding.revision + 1,
                draft: true,
              }),
            })
            .where('id', '=', profileId)
            .execute();
        },
        plan: (provider: Endpoint, rate: Rate, day = '100000') => ({
          version: 1,
          action: 'set',
          destination: {
            provider: (provider === 'first' ? first : second).provider,
            region: 'local-test',
          },
          authorization: {
            ...target,
            enabled: true,
            price: {
              ...rate,
              modelId: (provider === 'first' ? first : second).modelId,
              tools: '0',
            },
            maximum: { input: 4000, output: 100 },
            timeoutMs: 10000,
            limits: {
              day,
              mandate: '100000',
              profile: '100000',
              person: '100000',
              run: '100000',
            },
          },
        }),
        revoke: { version: 1, action: 'revoke', target },
        start: openRun,
        async open(content: string): Promise<OfficeModelReadinessRequest> {
          const { request, response } = await openRun(content);
          if (!response.ok)
            throw new Error(
              'Synthetic manual run setup failed: ' + response.status,
            );
          const {
            data: { receipt },
          } = await response.json();
          return {
            action: 'propose',
            request,
            runId: receipt.runId,
            expectedRevision: receipt.revision,
          };
        },
        readiness: (request: OfficeModelReadinessRequest) =>
          post(readiness, request),
        review: (request: OfficeModelReadinessRequest) =>
          post(base + '/preview', { ...request, explain: true }),
        submit: (request: OfficeModelReadinessRequest, reviewId: string) =>
          post(base + '/proposal', { ...request, reviewId, confirm: true }),
        rawProposal: (input: unknown) => post(base + '/proposal', input),
        proposalWithoutReview: (request: OfficeModelReadinessRequest) =>
          officeManualProposal(
            db,
            agents,
            async () => crmActor(authorization, person),
            request,
            new AbortController().signal,
          ),
        charge: (request: OfficeModelReadinessRequest) =>
          post(base + '/charge', request),
      };
    }

    return {
      calls,
      close,
      operator,
      native: { first, services: agents.models.services },
      async provisionNative(sources: Record<string, CrmModelService> = {}) {
        config.set('ai.llmServices', sources);
        try {
          await provisionModelServices(app, agents);
        } finally {
          config.delete('ai.llmServices');
        }
      },
      async cli(plan: unknown, approval?: string) {
        const file = join(directory, randomUUID() + '.json');
        await writeFile(file, JSON.stringify(plan), { mode: 0o600 });
        return runAppCommand(command, [
          '--file',
          file,
          '--json',
          ...(approval === undefined ? [] : ['--confirm', approval]),
        ]);
      },
      ledger: () =>
        q
          .selectFrom('officeEditorLedger')
          .selectAll()
          .orderBy('stream')
          .orderBy('revision')
          .execute(),
      settings: () =>
        q.selectFrom('crmSettings').selectAll().orderBy('id').execute(),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
