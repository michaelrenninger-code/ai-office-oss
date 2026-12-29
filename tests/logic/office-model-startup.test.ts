// @vitest-environment node

import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import agentsPlugin from '@nocobase/app-plugin-agents/server';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import {
  Application,
  type ApplicationConfig,
} from '@nocobase/app-server/application';
import { createAppPaths } from '@nocobase/app-server/config';
import { IdGeneratorProvider } from '@nocobase/app-server/id-generator';
import { loggingToken } from '@nocobase/app-server/logging';
import {
  createSecretsService,
  secretsServiceToken,
} from '@nocobase/app-server/secrets';
import {
  createDatabaseManager,
  createMigrator,
  databaseManagerToken,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { ServiceProvider } from '@nocobase/service-provider';
import { afterEach, expect, it, vi } from 'vitest';
import type { CrmModelService } from '../../server/config/ai.js';
import { provisionModelServices } from '../../server/providers/crm-agents/model-services.js';
import { chatModels } from '../../server/providers/crm-agents/office-model-policy.js';
import { jsonValue } from '../../server/providers/crm/values.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
  vi.unstubAllGlobals();
});

const slug = 'synthetic-model';
const model = 'text-proposal';
const receiptId = 'ai-provision:' + slug;
const resolve = createRequire(import.meta.url).resolve;
const nativeRef = { modelService: slug, model, provider: 'openai' };

function legacy(apiKey: string, provisionOnStart = false): CrmModelService {
  return {
    title: 'Synthetic imported model',
    provider: 'openai',
    enabled: true,
    options: { apiKey, baseURL: 'https://model.invalid', provisionOnStart },
    enabledModels: [{ value: model }],
  };
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'office-model-startup-'));
  cleanup.push(() => rm(root, { force: true, recursive: true }));
  const options = {
    default: 'main',
    connections: { main: sqlite({ filename: join(root, 'office.sqlite') }) },
  };
  const keys = [{ version: 1, key: randomBytes(32).toString('hex') }];
  const network = vi.fn(() => {
    throw new Error('Unexpected outbound request');
  });
  vi.stubGlobal('fetch', network);
  const connect = async () => {
    const db = createDatabaseManager({
      ...options,
      metadataStore: new InMemoryCollectionMetadataStore(),
    });
    await db.connect();
    return db;
  };
  const initial = await connect();
  try {
    const packageName = '@nocobase/app-plugin-agents';
    await createMigrator({
      database: initial,
      sources: [
        {
          packageName,
          directory: join(
            dirname(resolve(packageName + '/package.json')),
            'dist/database/migrations',
          ),
        },
      ],
      taskFilter: ({ name }) =>
        [
          '202610020006_ag_create_model_prices',
          '202610020008_ag_create_conversations',
          '202610020010_ag_create_model_services',
        ].includes(name),
    }).latest();
    await initial.builder().createCollection('crmSettings', (c) => {
      c.string('id', { length: 64 }).primary();
      c.json('value');
      c.datetime('updatedAt');
    });
  } finally {
    await initial.destroy();
  }

  const NativeAgentsProvider = agentsPlugin.serviceProviders?.[0];
  if (!NativeAgentsProvider)
    throw new Error('Native Agents provider not installed');
  class IsolatedNativeAgents extends NativeAgentsProvider {
    // Keep the native model registry and secrets storage. Leave runners and
    // unrelated Agents boot hooks out of the isolated application.
    override boot(): Promise<void> {
      return Promise.resolve();
    }
  }

  let close: (() => Promise<void>) | undefined;
  async function restart(
    source?: CrmModelService,
    rejectDisable?: () => Promise<never>,
  ) {
    await close?.();
    const db = await connect();
    const paths = createAppPaths({ rootDir: root, storageDir: root });
    const config = new Map<string, unknown>([
      ['app', { name: 'synthetic-office-model-startup', publicBasePath: '' }],
      ['ai.llmServices', source ? { 'Synthetic Model': source } : {}],
    ]) as unknown as ApplicationConfig;
    const app = new Application({ paths, config, nodeEnv: 'test' });
    const warn = vi.fn();
    app.container.instance(databaseManagerToken, db);
    app.container.instance(secretsServiceToken, createSecretsService({ keys }));
    app.container.instance(loggingToken, {
      getLogger: () => ({ warn }),
    } as never);
    app.addServiceProvider(IdGeneratorProvider);
    app.addServiceProvider(IsolatedNativeAgents);
    class ModelStartup extends ServiceProvider<Application> {
      readonly name = 'office-model-startup-test';
      override async start() {
        const agents = this.app.container.resolve(agentsToken);
        if (rejectDisable)
          vi.spyOn(agents.models.services, 'update').mockImplementationOnce(
            rejectDisable,
          );
        await provisionModelServices(this.app, agents);
      }
    }
    app.addServiceProvider(ModelStartup);
    close = async () => {
      close = undefined;
      try {
        await app.shutdown();
      } finally {
        await db.destroy();
      }
    };
    await app.start();
    const agents = app.container.resolve(agentsToken);
    return {
      agents,
      services: agents.models.services,
      warn,
      claim: async () =>
        jsonValue(
          (
            await db
              .query()
              .selectFrom('crmSettings')
              .select('value')
              .where('id', '=', receiptId)
              .executeTakeFirst()
          )?.value,
        ),
    };
  }
  cleanup.push(async () => close?.());
  return { restart, network };
}

it('keeps an absent legacy service unavailable until an explicit import and native enable', async () => {
  const { restart, network } = await fixture();
  const stale = legacy(randomUUID());
  let boot = await restart();
  await boot.services.create({
    title: 'Synthetic Model',
    provider: 'openai',
    apiKey: randomUUID(),
    models: [{ value: model }],
  });
  await boot.services.remove(slug);
  boot = await restart(stale);
  expect(await boot.services.list()).toEqual([]);
  expect(await boot.claim()).toBeUndefined();
  boot = await restart(legacy(randomUUID(), true));
  expect(await boot.services.list()).toMatchObject([
    {
      name: slug,
      enabled: false,
      title: 'Synthetic imported model',
      apiKeySet: true,
    },
  ]);
  expect(await chatModels(boot.agents)).toEqual([]);
  await boot.services.update(slug, { enabled: true });
  expect(await chatModels(boot.agents)).toEqual([nativeRef]);
  expect(network).not.toHaveBeenCalled();
});

it('preserves native edits and disable on restart and respects deletion with the original import enabled', async () => {
  const { restart, network } = await fixture();
  const config = legacy(randomUUID(), true);
  let boot = await restart(config);
  const nativeKey = randomUUID();
  await boot.services.update(slug, {
    enabled: true,
    title: 'Managed natively',
    apiKey: nativeKey,
  });
  const native = await boot.services.list();
  boot = await restart(config);
  expect(await boot.services.list()).toEqual(native);
  expect(
    (await boot.services.connectionFor(nativeRef)).apiKey === nativeKey,
  ).toBe(true);
  expect(await chatModels(boot.agents)).toEqual([nativeRef]);
  await boot.services.update(slug, { enabled: false });
  boot = await restart(config);
  expect(await chatModels(boot.agents)).toEqual([]);
  await boot.services.remove(slug);
  boot = await restart(config);
  expect(await boot.services.list()).toEqual([]);
  expect(await boot.claim()).toEqual({ version: 1 });
  expect(network).not.toHaveBeenCalled();
});

it.each(['source removed', 'source enabled'] as const)(
  'retries a failed native disable after restart with %s',
  async (change) => {
    const { restart, network } = await fixture();
    const config = legacy(randomUUID(), true);
    let boot = await restart(config);
    await boot.services.update(slug, { enabled: true });
    const errorMarker = randomUUID();
    boot = await restart({ ...config, enabled: false }, async () => {
      throw new Error(errorMarker);
    });
    expect(await boot.services.list()).toMatchObject([
      { name: slug, enabled: true },
    ]);
    expect(await chatModels(boot.agents)).toEqual([]);
    expect(await boot.claim()).toEqual({ version: 1, disablePending: true });
    expect(boot.warn).toHaveBeenCalledWith(
      'Model service provisioning incomplete',
    );
    expect(JSON.stringify(boot.warn.mock.calls)).not.toContain(errorMarker);

    boot = await restart(change === 'source removed' ? undefined : config);
    expect(await boot.services.list()).toMatchObject([
      { name: slug, enabled: false },
    ]);
    expect(await chatModels(boot.agents)).toEqual([]);
    expect(await boot.claim()).toEqual({ version: 1 });
    expect(network).not.toHaveBeenCalled();
  },
);
