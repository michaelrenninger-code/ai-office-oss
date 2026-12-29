import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { loggingToken } from '@nocobase/app-server/logging';
import { generateText } from 'ai';
import { ServiceContainer } from '@nocobase/service-provider';
import { createTestDatabase } from '@nocobase/app-testing/server';
import migration from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import {
  fakeModel,
  languageModelOf,
  testAgents,
  type ModelCall,
} from '../setup/model-fake.js';
import {
  officeModelTurn,
  modelAuthorizationId,
} from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';

let test: Awaited<ReturnType<typeof createTestDatabase>>;
beforeEach(async () => {
  test = await createTestDatabase();
  const builder = test.database.builder();
  await migration.up({ builder } as never);
  await builder.createCollection('crmSettings', (c) => {
    c.string('id', { length: 64 });
    c.primary('id');
    c.json('value');
    c.string('updatedAt');
  });
});
afterEach(async () => {
  await test.destroy();
});
const identity = {
  personId: 'A',
  profileId: 'studio',
  mandateId: 'print',
  runId: 'one',
  operationId: 'turn1',
};
const modelId = 'local/test';
const grant = {
  enabled: true,
  personId: 'A',
  profileId: 'studio',
  mandateId: 'print',
  price: { version: 'v1', modelId, input: '2', output: '5', tools: '0' },
  limits: {
    day: '30000',
    mandate: '30000',
    profile: '30000',
    person: '30000',
    run: '30000',
  },
  maximum: { input: 4000, output: 800 },
  timeoutMs: 1000,
};
const policy = {
  version: 1,
  primary: modelId,
  fallbacks: [],
  regions: ['test'],
  grants: [
    {
      key: modelId,
      provider: 'local',
      region: 'test',
      contexts: ['manual'],
      dataTypes: ['crm', 'text'],
      tools: [],
    },
  ],
};
const write = (id: string, data: unknown) =>
  test.database
    .query()
    .insertInto('crmSettings')
    .values({ id, value: JSON.stringify(data), updatedAt: '1' })
    .execute();
async function prepare(
  options: {
    truncated?: boolean;
    offered?: string;
    purpose?: 'developer-plan' | 'profile-plan';
    grant?: unknown;
    policy?: unknown;
    reply?: (call: ModelCall) => Promise<string>;
  } = {},
) {
  await write(officeModelPolicyId('editor'), options.policy ?? policy);
  await write(
    modelAuthorizationId(identity, options.purpose),
    options.grant ?? grant,
  );
  const scope = vi.fn(async () => ({
    identity,
    ...(options.purpose && { purpose: options.purpose }),
    revision: 'r1',
    instruction: 'Summarise the request.',
    input: '12 copies',
  }));
  const answer = vi.fn(options.reply ?? (async () => '12 copies requested.'));
  const languageModel = vi.fn(
    async (ref: { modelService: string; model: string }) => {
      if (
        ref.modelService !== 'local' ||
        ref.model !== (options.offered ?? 'test')
      )
        throw new Error('The test gateway did not offer this model.');
      const model = languageModelOf(ref, answer);
      if (!options.truncated) return model;
      const truncated: typeof model = {
        ...model,
        doGenerate: async (input) => ({
          ...(await model.doGenerate(input)),
          finishReason: { unified: 'length', raw: 'length' },
        }),
      };
      return truncated;
    },
  );
  const agents = testAgents({
    catalog: async () => ({
      services: [
        {
          name: 'local',
          title: 'Local test service',
          provider: 'local',
          models: [
            {
              value: options.offered ?? 'test',
              label: 'Test model',
              kind: 'chat',
              dimensions: null,
            },
          ],
        },
      ],
    }),
    languageModel,
  });
  return {
    answer,
    languageModel,
    scope,
    run: () =>
      officeModelTurn(
        test.database,
        agents,
        scope,
        new AbortController().signal,
      ),
  };
}
it('charges a single completed turn and replays without another call', async () => {
  const { run, answer } = await prepare();
  expect(await run()).toMatchObject({
    status: 'ready',
    text: '12 copies requested.',
    receipt: { charged: '7' },
  });
  expect(await run()).toMatchObject({ status: 'replay' });
  expect(answer).toHaveBeenCalledOnce();
});
it.each([
  { grant: { ...grant, enabled: false } },
  { grant: { ...grant, personId: 'B' } },
  { grant: { ...grant, profileId: 'events' } },
  { grant: { ...grant, mandateId: 'finance' } },
  { grant: { ...grant, price: undefined } },
  { grant: { ...grant, price: { ...grant.price, modelId: undefined } } },
  { grant: { ...grant, price: { ...grant.price, modelId: 'local/unknown' } } },
  { policy: { ...policy, grants: [] } },
  { policy: { ...policy, regions: ['other'] } },
  { policy: { ...policy, regions: undefined } },
  {
    policy: { ...policy, grants: [{ ...policy.grants[0], region: undefined }] },
  },
])('never sends on missing or mismatched authorization %#', async (options) => {
  const { run, answer, languageModel } = await prepare(options);
  expect(await run()).toEqual({ status: 'blocked' });
  expect(languageModel).not.toHaveBeenCalled();
  expect(answer).not.toHaveBeenCalled();
  await expect(
    readOfficeCost(test.database, identity),
  ).resolves.toBeUndefined();
});
it('blocks oversized input before dispatch and settles any hold at zero', async () => {
  const { run, answer } = await prepare({
    grant: { ...grant, maximum: { input: 10, output: 5 } },
  });
  expect(await run()).toEqual({ status: 'blocked' });
  expect(answer).not.toHaveBeenCalled();
  await expect(readOfficeCost(test.database, identity)).resolves.toMatchObject({
    status: 'settled',
    charged: '0',
  });
});
it('refuses unknown or empty model IDs at the shared test gateway', async () => {
  const container = new ServiceContainer();
  const reply = vi.fn(() => 'Synthetic text');
  const { calls } = fakeModel(container, reply);
  const gateway = container.resolve(agentsToken).models.gateway;
  await expect(
    gateway.languageModel({ modelService: 'test', model: '' }),
  ).rejects.toMatchObject({ name: 'ModelError', code: 'config' });
  await expect(
    gateway.languageModel({ modelService: 'test', model: 'missing' }),
  ).rejects.toMatchObject({ name: 'ModelError', code: 'config' });
  expect(() =>
    languageModelOf({ provider: 'test' }, async () => 'Synthetic text'),
  ).toThrow('exact model ID');
  expect(calls).toEqual([]);
  expect(reply).not.toHaveBeenCalled();
});
it('serves synthetic text and captures warnings through the registered fixture', async () => {
  const container = new ServiceContainer();
  const reply = vi.fn(() => 'Synthetic text');
  const { calls, prompts, warnings } = fakeModel(container, reply);
  const gateway = container.resolve(agentsToken).models.gateway;
  const ref = { modelService: 'test', model: 'test-model' };
  const result = await generateText({
    model: await gateway.languageModel(ref),
    system: 'Synthetic instructions.',
    prompt: 'Synthetic request.',
    maxRetries: 0,
  });
  expect(result.text).toBe('Synthetic text');
  expect(prompts).toEqual(['Synthetic request.']);
  expect(calls).toMatchObject([
    { model: ref, system: 'Synthetic instructions.' },
  ]);
  expect(reply).toHaveBeenCalledOnce();
  container
    .resolve(loggingToken)
    .getLogger('test')
    .warn({ reason: 'synthetic' });
  expect(warnings).toEqual([{ reason: 'synthetic' }]);
});
it('withholds output after a mid-call revocation but retains actual cost', async () => {
  const { run } = await prepare({
    reply: async () => {
      await test.database
        .query()
        .deleteFrom('crmSettings')
        .where('id', '=', modelAuthorizationId(identity))
        .execute();
      return 'private';
    },
  });
  expect(await run()).toEqual({ status: 'blocked' });
  expect(await readOfficeCost(test.database, identity)).toMatchObject({
    charged: '7',
  });
});

it('suppresses truncated text but settles its confirmed usage exactly once', async () => {
  const { run, answer } = await prepare({ truncated: true });
  expect(await run()).toEqual({ status: 'blocked' });
  expect(await readOfficeCost(test.database, identity)).toMatchObject({
    charged: '7',
  });
  expect(await run()).toMatchObject({ status: 'replay' });
  expect(answer).toHaveBeenCalledOnce();
});

it.each([
  ['developer-plan', 'gpt-6.2-astra', 'medium'],
  ['profile-plan', 'gpt-6.2-astra', 'medium'],
  [undefined, 'gpt-6.2-sol', 'medium'],
  [undefined, 'other-provider-model', undefined],
] as const)(
  'uses the approved effort for %s on %s without changing provider',
  async (purpose, offered, expected) => {
    const key = 'local/' + offered;
    const { run, answer } = await prepare({
      purpose,
      offered,
      grant: { ...grant, price: { ...grant.price, modelId: key } },
      policy: {
        ...policy,
        primary: key,
        grants: policy.grants.map((g) => ({ ...g, key })),
      },
    });
    expect(await run()).toMatchObject({ status: 'ready' });
    expect(answer).toHaveBeenCalledOnce();
    const call = answer.mock.calls[0][0] as ModelCall;
    expect(call.model).toMatchObject({ modelService: 'local', model: offered });
    if (expected) expect(call.reasoning).toBe(expected);
    else expect(call.reasoning).not.toBe('medium');
  },
);
