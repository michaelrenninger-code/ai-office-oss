import { randomUUID } from 'node:crypto';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import { databaseManagerToken, type DatabaseManager } from '@nocobase/db';
import { describe, expect, it, vi } from 'vitest';
import {
  assistantModelOptions,
  assistantModels,
} from '../../server/providers/crm-agents/assistant-models.js';
import { workAgentRun } from '../../server/providers/crm-agents/work-agents.js';
import {
  provisionModelServices,
  rotateOfficeModelKey,
} from '../../server/providers/crm-agents/model-services.js';
import {
  resolveOfficeModels,
  officeModelPolicyId,
  type OfficeModelPolicy,
} from '../../server/providers/crm-agents/office-model-policy.js';

function setup() {
  const rows = new Map<string, unknown>();
  const database = {
    query() {
      let id: string;
      let entry: { id: string; value: unknown };
      let patch: { value: unknown } | undefined;
      return {
        selectFrom() {
          return this;
        },
        select() {
          return this;
        },
        where(_column: string, _operator: string, key: string) {
          id = key;
          return this;
        },
        async executeTakeFirst() {
          return rows.has(id) ? { id, value: rows.get(id) } : undefined;
        },
        insertInto() {
          return this;
        },
        updateTable() {
          return this;
        },
        set(value: { value: unknown }) {
          patch = value;
          return this;
        },
        values(row: typeof entry) {
          entry = row;
          return this;
        },
        async execute() {
          if (patch) {
            rows.set(id, patch.value);
            return;
          }
          if (rows.has(entry.id)) throw new Error('duplicate');
          rows.set(entry.id, entry.value);
        },
      };
    },
  } as unknown as DatabaseManager;
  const models = ['one', 'two', 'three'].map((value) => ({
    kind: 'chat',
    value,
  }));
  const catalog = vi.fn(async () => ({
    services: [{ name: 'local', provider: 'local', models }],
  }));
  const defaults = vi.fn<
    () => Promise<{ chat: { modelService: string; model: string } | null }>
  >(async () => ({
    chat: { modelService: 'local', model: 'two' },
  }));
  const list = vi.fn<() => Promise<{ name: string; enabled: boolean }[]>>(
    async () => [],
  );
  const create = vi.fn(async () => ({ name: 'local', title: 'local' }));
  const update = vi.fn();
  const agents = {
    models: {
      gateway: { catalog },
      services: { defaults, list, create, update },
    },
  } as unknown as Agents;
  const warn = vi.fn();
  const config = {
    provider: 'openai',
    enabled: true,
    options: { apiKey: randomUUID(), provisionOnStart: true },
    enabledModels: [{ value: 'one' }],
  };
  const app = {
    config: { get: () => ({ local: config }) },
    container: {
      resolve: (token: unknown) =>
        token === databaseManagerToken
          ? database
          : { getLogger: () => ({ warn }) },
    },
  } as unknown as Application;
  return {
    rows,
    database,
    agents,
    models,
    defaults,
    catalog,
    app,
    config,
    create,
    update,
    list,
    warn,
  };
}
const request = {
  task: 'editor',
  context: 'draft',
  dataTypes: ['text', 'crm'],
  tools: ['read'],
} as const;
function policy(): OfficeModelPolicy {
  return {
    version: 1,
    primary: 'local/one',
    fallbacks: ['local/three', 'local/two'],
    regions: ['local'],
    grants: ['one', 'two', 'three'].map((value) => ({
      key: 'local/' + value,
      provider: 'local',
      region: 'local',
      contexts: ['draft', 'work', 'chat'],
      dataTypes: ['crm', 'text'],
      tools: ['read', 'crm', 'crm_skill'],
    })),
  };
}
describe('native model resolution', () => {
  it('keeps the legacy empty choice and filters a lost selection without reopening the catalog', async () => {
    const { agents, database, rows, models } = setup();
    const read = () => assistantModels(agents, database);
    expect(await read()).toEqual(['local/one', 'local/two', 'local/three']);
    rows.set('ai-assistant-models', { models: [], defaultModel: 'local/two' });
    expect((await read())[0]).toBe('local/two');
    rows.set(
      'ai-assistant-models',
      JSON.stringify({
        models: ['local/two', 'local/one'],
        defaultModel: 'local/two',
      }),
    );
    models.splice(1, 1);
    expect(await read()).toEqual(['local/one']);
    models.shift();
    expect(await assistantModelOptions(agents, database)).toEqual([]);
    await expect(read()).rejects.toMatchObject({ reason: 'MODEL_UNAVAILABLE' });
    rows.set('ai-assistant-models', { models: [], defaultModel: 'local/one' });
    await expect(read()).rejects.toThrow();
  });
  it('uses the stored default, never effectiveChat or catalog order after withdrawal', async () => {
    const { agents, database, rows, defaults } = setup();
    const run = () => workAgentRun(agents, database, 'tasks');
    expect((await run())?.model.model).toBe('two');
    defaults.mockResolvedValue({
      chat: { modelService: 'gone', model: 'old' },
    });
    expect(await run()).toBeNull();
    rows.set('ai-work-agents', {
      version: 1,
      works: {
        tasks: {
          model: { modelService: 'local', model: 'three' },
          instructions: ' Custom ',
        },
      },
    });
    expect(await run()).toEqual({
      model: { modelService: 'local', model: 'three' },
      instructions: 'Custom',
    });
    rows.set('ai-work-agents', {
      version: 1,
      works: { tasks: { model: { modelService: 'gone', model: 'old' } } },
    });
    expect(await run()).toBeNull();
    rows.set(officeModelPolicyId('tasks'), policy());
    expect((await run())?.model.model).toBe('three');
  });
  it('intersects the native scope and server approval and rereads both', async () => {
    const { agents, database, rows } = setup();
    const p = policy();
    rows.set('ai-assistant-models', {
      models: ['local/two'],
      defaultModel: null,
    });
    rows.set(officeModelPolicyId('assistant'), p);
    expect(await assistantModels(agents, database)).toEqual(['local/two']);
    p.grants[1]!.tools = ['crm'];
    await expect(assistantModels(agents, database)).rejects.toThrow();
  });
  it('does not convert unreadable settings or corrupted selections into defaults', async () => {
    const { agents, database, rows } = setup();
    for (const bad of [
      '{',
      null,
      { models: [1], works: { tasks: { model: {} } } },
    ]) {
      rows.set('ai-assistant-models', bad);
      rows.set('ai-work-agents', bad);
      await expect(assistantModels(agents, database)).rejects.toThrow();
      expect(await workAgentRun(agents, database, 'tasks')).toBeNull();
    }
    vi.spyOn(database, 'query').mockImplementation(() => {
      throw new Error('unavailable');
    });
    await expect(assistantModels(agents, database)).rejects.toThrow(
      'No allowed model',
    );
    expect(await workAgentRun(agents, database, 'tasks')).toBeNull();
  });
  it('distinguishes absent editor setup, malformed policy and explicit denial', async () => {
    const { agents, database, rows } = setup();
    const read = () => resolveOfficeModels(agents, database, request);
    expect((await read()).status).toBe('unconfigured');
    for (const bad of ['{', null, {}, { ...policy(), grants: [] }]) {
      rows.set(officeModelPolicyId('editor'), bad);
      expect(await read()).toEqual({ status: 'blocked', models: [] });
    }
  });
  it.each([
    { provider: 'different' },
    { region: 'other' },
    { contexts: ['work'] },
    { dataTypes: ['text'] },
    { tools: [] },
  ])('rechecks each replacement against %o', async (change) => {
    const { agents, database, rows, models } = setup();
    const p = policy();
    models.shift();
    Object.assign(p.grants[2]!, change);
    rows.set(officeModelPolicyId('editor'), JSON.stringify(p));
    expect(await resolveOfficeModels(agents, database, request)).toEqual({
      status: 'allowed',
      models: [{ modelService: 'local', model: 'two' }],
    });
    p.fallbacks = ['local/three'];
    rows.set(officeModelPolicyId('editor'), p);
    expect((await resolveOfficeModels(agents, database, request)).status).toBe(
      'blocked',
    );
  });
});
describe('configuration source', () => {
  it('claims once across concurrent starts and does not restore a deleted service', async () => {
    const { agents, app, rows, create, config } = setup();
    await Promise.all([
      provisionModelServices(app, agents),
      provisionModelServices(app, agents),
    ]);
    await provisionModelServices(app, agents);
    expect(create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([...rows])).not.toContain(config.options.apiKey);
  });
  it('adopts existing services without replacing credentials and honors disable even on native failure', async () => {
    const { agents, app, rows, database, config, create, update, list, warn } =
      setup();
    list.mockResolvedValue([{ name: 'local', enabled: true }]);
    await provisionModelServices(app, agents);
    expect(update).not.toHaveBeenCalled();
    config.enabled = false;
    update.mockRejectedValue(new Error(config.options.apiKey));
    await provisionModelServices(app, agents);
    expect(update).toHaveBeenCalledWith('local', { enabled: false });
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain(
      config.options.apiKey,
    );
    expect(await workAgentRun(agents, database, 'tasks')).toBeNull();
    list.mockResolvedValue([]);
    config.enabled = true;
    await provisionModelServices(app, agents);
    expect(rows.size).toBe(1);
    expect(create).not.toHaveBeenCalled();
  });
});

it('does not retry ambiguous creation or log raw errors', async () => {
  const { app, agents, create, warn, config } = setup();
  create.mockRejectedValue(new Error(config.options.apiKey));
  await provisionModelServices(app, agents);
  await provisionModelServices(app, agents);
  expect(create).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(warn.mock.calls)).not.toContain(config.options.apiKey);
});

it('only rotates after a successful probe against the same enabled endpoint', async () => {
  const { agents, list, update, config, models } = setup();
  const target = {
    modelService: 'local',
    model: 'one',
    provider: 'local',
    baseUrl: null,
  };
  const saved = {
    name: 'local',
    enabled: true,
    provider: 'local',
    baseUrl: null,
    models,
  };
  list.mockResolvedValue([saved]);
  const check = vi.fn();
  Object.assign(agents.models.services, { check });
  const rotate = () =>
    rotateOfficeModelKey(agents, target, config.options.apiKey);
  check.mockResolvedValueOnce({ ok: false, message: config.options.apiKey });
  expect(await rotate()).toBe('probeFailed');
  check.mockRejectedValueOnce(new Error(config.options.apiKey));
  expect(await rotate()).toBe('probeFailed');
  check.mockResolvedValue({ ok: true });
  list.mockResolvedValueOnce([saved]).mockResolvedValueOnce([]);
  expect(await rotate()).toBe('blocked');
  expect(update).not.toHaveBeenCalled();
  expect(await rotate()).toBe('rotated');
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith('local', {
    apiKey: config.options.apiKey,
  });
});

it('blocks an explicit empty constraint even with a matching service', async () => {
  const { agents, database } = setup();
  expect(
    await resolveOfficeModels(agents, database, {
      ...request,
      task: 'assistant',
      allowed: [],
    }),
  ).toEqual({ status: 'blocked', models: [] });
});

it('requires an explicit choice when several work models have no stored default', async () => {
  const { agents, database, defaults, models } = setup();
  defaults.mockResolvedValue({ chat: null });
  expect(await workAgentRun(agents, database, 'leads')).toBeNull();
  models.splice(1);
  expect((await workAgentRun(agents, database, 'leads'))?.model.model).toBe(
    'one',
  );
});
