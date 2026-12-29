// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { createTestDatabase } from '@nocobase/app-testing/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import migration from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import {
  type OfficeCostRequest,
  type OfficeCostOutcome,
  reserveOfficeCost,
  reconcileOfficeCost,
  readOfficeCost,
  previewOfficeCost,
} from '../../server/providers/crm/office-cost-reservation.js';

let test: Awaited<ReturnType<typeof createTestDatabase>>;
beforeEach(async () => {
  test = await createTestDatabase();
  await migration.up({ builder: test.database.builder() } as never);
});
afterEach(async () => {
  vi.useRealTimers();
  await test.destroy();
});
const key = {
  mandateId: 'm',
  profileId: 'p',
  personId: 'a',
  runId: 'one',
  operationId: 'first',
};
const request: OfficeCostRequest = {
  ...key,
  price: {
    modelId: 'synthetic',
    version: 'v1',
    input: '2',
    output: '5',
    tools: '7',
  },
  maximum: { input: 4, output: 3, tools: 1, retries: 1 },
  limits: {
    day: '600',
    mandate: '600',
    profile: '600',
    person: '600',
    run: '600',
  },
};
const second = { ...request, operationId: 'second', runId: 'two' };
const settled = {
  status: 'settled',
  attempts: [
    { input: 2, output: 1, tools: 1 },
    { input: 1, output: 0, tools: 0 },
  ],
} as const;
const bill = (): OfficeCostOutcome => ({
  status: 'settled',
  attempts: [...settled.attempts],
});
const reserve = (input: OfficeCostRequest) =>
  reserveOfficeCost(test.database, input);
const reconcile = (result: OfficeCostOutcome) =>
  reconcileOfficeCost(test.database, key, result);
const rows = () =>
  test.database.query().selectFrom('officeEditorLedger').selectAll().execute();

it('admits only one concurrent manual turn when a run has one maximum left', async () => {
  const { manualModelTurn } =
    await import('../../server/providers/crm/office-manual-model.js');
  const ask = vi.fn(async () => ({
    text: 'Confirmed turn',
    usage: { input: 2, output: 1, tools: 1 },
  }));
  const run = (cost: OfficeCostRequest) =>
    manualModelTurn(
      test.database,
      { resolve: async () => ({ cost, stamp: 'confirmed' }), ask },
      new AbortController().signal,
    );
  const first = { ...request, limits: { ...request.limits, run: '60' } };
  const result = await Promise.allSettled([
    run(first),
    run({ ...first, operationId: second.operationId }),
  ]);
  expect(ask).toHaveBeenCalledOnce();
  expect(result).toContainEqual({
    status: 'fulfilled',
    value: expect.objectContaining({
      status: 'ready',
      receipt: expect.objectContaining({ maximum: '60', charged: '16' }),
    }),
  });
  expect(result).toContainEqual({
    status: 'rejected',
    reason: expect.objectContaining({ code: 'limit', scope: 'run' }),
  });
  expect(await rows()).toHaveLength(13);
});

it.each(['day', 'mandate', 'profile', 'person', 'run'] as const)(
  'rolls back all partial writes at the %s limit',
  async (scope) => {
    const limits = { ...request.limits, [scope]: '60' };
    await reserve({ ...request, limits });
    const before = await rows();
    const next = {
      ...second,
      limits,
      runId: scope === 'run' ? key.runId : second.runId,
      mandateId:
        scope === 'person' || scope === 'day' ? 'other' : key.mandateId,
      profileId: scope === 'mandate' ? 'other' : key.profileId,
      personId: scope === 'day' || scope === 'profile' ? 'other' : key.personId,
    };
    await expect(reserve(next)).rejects.toMatchObject({ code: 'limit', scope });
    expect(await rows()).toEqual(before);
    await reconcile(bill());
    await expect(
      reserve({ ...next, limits: { ...limits, [scope]: '77' } }),
    ).rejects.toMatchObject({ code: 'limit', scope });
    await expect(
      reserve({ ...next, limits: { ...limits, [scope]: '78' } }),
    ).resolves.toMatchObject({ start: true });
  },
);

it('binds immutable tariffs and idempotent receipts to their owner and payload', async () => {
  const permits = await Promise.all([reserve(request), reserve(request)]);
  expect(permits.filter((p) => p.start)).toHaveLength(1);
  await expect(
    reserve({ ...request, maximum: { ...request.maximum, retries: 2 } }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    reserve({ ...second, price: { ...request.price, input: '3' } }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    reconcileOfficeCost(test.database, { ...key, personId: 'other' }, bill()),
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    reconcileOfficeCost(test.database, { ...key, mandateId: 'other' }, bill()),
  ).rejects.toMatchObject({ code: 'missing' });
  await reserve({
    ...second,
    price: { ...request.price, version: 'v2', input: '3' },
  });
  const results = await Promise.all([reconcile(bill()), reconcile(bill())]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({ charged: '18', priceVersion: 'v1' });
  const before = await rows();
  await expect(reserve(request)).resolves.toMatchObject({
    start: false,
    status: 'settled',
  });
  await expect(
    reconcile({ status: 'settled', attempts: [] }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await rows()).toEqual(before);
});

it('commits only one final outcome when incompatible settlements compete', async () => {
  await reserve(request);
  const claims = [
    bill(),
    { status: 'settled', attempts: [] },
  ] satisfies OfficeCostOutcome[];
  const result = await Promise.allSettled(claims.map(reconcile));
  const winner = result.findIndex((claim) => claim.status === 'fulfilled');
  expect(winner).toBeGreaterThanOrEqual(0);
  expect(result[1 - winner]).toMatchObject({
    status: 'rejected',
    reason: { code: 'conflict' },
  });
  await expect(readOfficeCost(test.database, key)).resolves.toMatchObject({
    charged: winner === 0 ? '18' : '0',
  });
  const before = await rows();
  await reconcile(claims[winner]!);
  expect(await rows()).toEqual(before);
  expect(before).toHaveLength(13);
});

it('matches settlement evidence to the reserved model, tariff version and rates', async () => {
  await reserve(request);
  await reserve({
    ...second,
    price: { ...request.price, version: 'v2', input: '3' },
  });
  const pending = { status: 'pending', reason: 'timeout' } as const;
  await reconcile(pending);
  const before = await rows();
  for (const price of [
    { ...request.price, modelId: 'other' },
    { ...request.price, version: 'v2', input: '3' },
    { ...request.price, output: '6' },
  ]) {
    await expect(
      reconcileOfficeCost(test.database, key, bill(), price),
    ).rejects.toMatchObject({ code: 'conflict' });
  }
  expect(await rows()).toEqual(before);
  await expect(
    reconcileOfficeCost(test.database, key, bill(), request.price),
  ).resolves.toMatchObject({ priceVersion: 'v1', charged: '18' });
  await expect(
    reconcileOfficeCost(test.database, key, bill(), {
      ...request.price,
      version: 'v2',
    }),
  ).rejects.toMatchObject({ code: 'conflict' });
});

it.each(['timeout', 'rateLimit', 'invalidOutput', 'interrupted'] as const)(
  'holds on %s until definitive provider evidence',
  async (reason) => {
    const model = async function* () {
      if (reason === 'interrupted') yield 'partial';
      if (reason === 'invalidOutput') {
        yield '{';
        return;
      }
      throw new Error(reason === 'rateLimit' ? '429' : 'timeout');
    };
    const limits = { ...request.limits, day: '60' };
    const permit = await reserve({ ...request, limits });
    expect(permit.start).toBe(true);
    let output = '';
    try {
      for await (const part of model()) output += part;
      JSON.parse(output);
      throw new Error('unexpected success');
    } catch (error) {
      if (reason === 'invalidOutput') expect(error).toBeInstanceOf(SyntaxError);
      else
        expect(error).toMatchObject({
          message: reason === 'rateLimit' ? '429' : 'timeout',
        });
      await reconcile({ status: 'pending', reason });
    }
    if (reason === 'interrupted') expect(output).toBe('partial');
    await expect(readOfficeCost(test.database, key)).resolves.toMatchObject({
      reason,
      status: 'pending',
      charged: null,
    });
    await expect(reserve({ ...second, limits })).rejects.toMatchObject({
      code: 'limit',
    });
    const confirmed =
      reason === 'rateLimit' ? [] : [{ input: 4, output: 1, tools: 0 }];
    await expect(
      reconcile({ status: 'settled', attempts: confirmed }),
    ).resolves.toMatchObject({ charged: confirmed.length ? '13' : '0' });
    if (!confirmed.length)
      await expect(reserve({ ...second, limits })).resolves.toMatchObject({
        start: true,
      });
  },
);

it('never accepts absent rates, negative or fractional amounts, unsafe counts or untrusted extras', async () => {
  for (const input of [
    { ...request, price: { ...request.price, tools: undefined } },
    { ...request, price: { ...request.price, version: '' } },
    { ...request, price: { ...request.price, output: '1.5' } },
    { ...request, limits: { ...request.limits, run: '-1' } },
    {
      ...request,
      maximum: { ...request.maximum, input: Number.MAX_SAFE_INTEGER + 1 },
    },
    { ...request, extra: 'discard' },
  ])
    await expect(reserve(input as OfficeCostRequest)).rejects.toMatchObject({
      code: 'invalid',
    });
  expect(await rows()).toHaveLength(0);
});

it('computes exact charges beyond the safe integer range and rejects overuse without releasing', async () => {
  const max = '9007199254740993';
  const limits = {
    day: max,
    person: max,
    mandate: max,
    run: max,
    profile: max,
  };
  const r = {
    ...request,
    price: { ...request.price, input: max },
    limits,
    maximum: { input: 1, output: 0, tools: 0, retries: 0 },
  };
  await expect(
    reserve({ ...r, limits: { ...limits, run: '9007199254740992' } }),
  ).rejects.toMatchObject({ code: 'limit' });
  await expect(reserve(r)).resolves.toMatchObject({ maximum: max });
  const one = { input: 1, output: 0, tools: 0 };
  for (const attempts of [
    [one, one],
    [{ ...one, tools: 1 }],
    [{ ...one, output: 1 }],
    [{ ...one, input: 2 }],
  ]) {
    await expect(
      reconcile({ status: 'settled', attempts }),
    ).rejects.toMatchObject({ code: 'usage' });
  }
  await expect(readOfficeCost(test.database, key)).resolves.toMatchObject({
    status: 'reserved',
  });
  await expect(
    reconcile({ status: 'settled', attempts: [one] }),
  ).resolves.toMatchObject({ charged: max });
});

it('keeps the original booking day and cumulative run across UTC midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-01-01T23:59:59Z'));
  const limits = { ...request.limits, day: '60', run: '60' };
  await reserve({ ...request, limits });
  await reconcile({ status: 'pending', reason: 'timeout' });
  vi.setSystemTime(new Date('2030-01-02T00:00:01Z'));
  await expect(reserve({ ...request, limits })).resolves.toMatchObject({
    start: false,
    status: 'pending',
    day: '2030-01-01',
  });
  await expect(
    reserve({ ...second, limits, runId: key.runId }),
  ).rejects.toMatchObject({ scope: 'run' });
  await expect(reserve({ ...second, limits })).resolves.toMatchObject({
    start: true,
    day: '2030-01-02',
  });
  await expect(reconcile(bill())).resolves.toMatchObject({
    day: '2030-01-01',
    charged: '18',
  });
  await expect(
    reserve({ ...second, operationId: 'third', limits }),
  ).rejects.toMatchObject({ scope: 'day' });
});

it('retains the winning reservation across independent SQLite connections and restart', async () => {
  const directory = await mkdtemp(
    join(process.cwd(), 'node_modules', 'office-cost-'),
  );
  const filename = join(directory, 'test.sqlite');
  const metadataStore = new InMemoryCollectionMetadataStore();
  const connect = () =>
    createDatabaseManager({
      default: 'main',
      connections: { main: sqlite({ filename }) },
      metadataStore,
    });
  const winningIdentity = ({
    mandateId,
    profileId,
    personId,
    runId,
    operationId,
  }: OfficeCostRequest) => ({
    mandateId,
    profileId,
    personId,
    runId,
    operationId,
  });
  const first = connect(),
    other = connect();
  try {
    const limits = { ...request.limits, day: '60' };
    const inputs = [
      { ...request, limits },
      { ...second, limits },
    ];
    let winner = -1;
    try {
      await first.connect();
      await migration.up({ builder: first.builder() } as never);
      await other.connect();
      // Keep SQLite lock waits short on the shared test event loop.
      for (const db of [first, other]) {
        const client = await db
          .connection()
          .client<{ raw(sql: string): Promise<unknown> }>();
        await client.raw('pragma busy_timeout = 20');
      }
      const results = await Promise.allSettled([
        reserveOfficeCost(first, inputs[0]!),
        reserveOfficeCost(other, inputs[1]!),
      ]);
      const starts = results.map(
        (r) => r.status === 'fulfilled' && r.value.start,
      );
      expect(starts.filter(Boolean)).toHaveLength(1);
      winner = starts.indexOf(true);
      expect(results[1 - winner]).toMatchObject({
        status: 'rejected',
        reason: { code: 'limit', scope: 'day' },
      });
      const winning = inputs[winner]!;
      await reconcileOfficeCost(first, winningIdentity(winning), {
        status: 'pending',
        reason: 'timeout',
      });
    } finally {
      await Promise.all([first.destroy(), other.destroy()]);
    }
    const reopened = connect();
    try {
      await reopened.connect();
      await expect(
        reserveOfficeCost(reopened, inputs[winner]!),
      ).resolves.toMatchObject({ start: false, status: 'pending' });
      const losing = inputs[1 - winner]!;
      await expect(reserveOfficeCost(reopened, losing)).rejects.toMatchObject({
        code: 'limit',
        scope: 'day',
      });
      const parallel = connect();
      try {
        await parallel.connect();
        for (const db of [reopened, parallel]) {
          const client = await db
            .connection()
            .client<{ raw(sql: string): Promise<unknown> }>();
          await client.raw('pragma busy_timeout = 20');
        }
        const identity = winningIdentity(inputs[winner]!);
        const resolve = (db: typeof reopened) =>
          reconcileOfficeCost(db, identity, bill(), request.price);
        const receipts = await Promise.all([
          resolve(reopened),
          resolve(parallel),
        ]);
        expect(receipts[0]).toEqual(receipts[1]);
        expect(receipts[0]).toMatchObject({ status: 'settled', charged: '18' });
        const updated = { ...losing, limits: { ...limits, day: '78' } };
        await expect(
          reserveOfficeCost(reopened, updated),
        ).resolves.toMatchObject({
          start: true,
        });
      } finally {
        await parallel.destroy();
      }
    } finally {
      await reopened.destroy();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('settles only one dispatch and withholds the reply when a grant changes during use', async () => {
  const { manualModelTurn } =
    await import('../../server/providers/crm/office-manual-model.js');
  let stamp = 'v1';
  const resolve = async () => ({ stamp, cost: request });
  const ask = vi.fn(async () => {
    stamp = 'v2';
    return { text: 'restricted', usage: { input: 1, output: 1, tools: 0 } };
  });
  const run = () =>
    manualModelTurn(
      test.database,
      { resolve, ask },
      new AbortController().signal,
    );
  expect(await run()).toEqual({ status: 'blocked' });
  expect(await readOfficeCost(test.database, key)).toMatchObject({
    status: 'settled',
    charged: '7',
  });
  expect(await run()).toMatchObject({ status: 'replay' });
  expect(ask).toHaveBeenCalledOnce();
});
it('does not send if a pinned document disappears after reservation', async () => {
  const { manualModelTurn } =
    await import('../../server/providers/crm/office-manual-model.js');
  const ask = vi.fn();
  const knowledge = {
    resume: async () => ({ status: 'ready' }),
    context: async () => ({ status: 'blocked' }),
  } as unknown as Parameters<typeof manualModelTurn>[1]['knowledge'];
  const resolve = async () => ({
    cost: request,
    stamp: 'v1',
    knowledgeVersion: 'version',
  });
  const answer = await manualModelTurn(
    test.database,
    { resolve, knowledge, ask },
    new AbortController().signal,
  );
  expect(answer.status).toBe('blocked');
  expect(ask).not.toHaveBeenCalled();
  expect(await readOfficeCost(test.database, key)).toMatchObject({
    status: 'settled',
    charged: '0',
  });
});
it.each(['timeout', 'rateLimit', 'invalidOutput', 'interrupted'])(
  'holds the full amount on %s and never resends',
  async (reason) => {
    const { manualModelTurn } =
      await import('../../server/providers/crm/office-manual-model.js');
    const controller = new AbortController();
    const resolve = async () => ({ cost: request, stamp: 'v1' });
    const ask = vi.fn(async () => {
      if (reason === 'invalidOutput') return { unexpected: 'x' };
      if (reason === 'interrupted') controller.abort();
      throw Object.assign(new Error('private provider text'), {
        name: reason === 'timeout' ? 'TimeoutError' : 'Other',
        statusCode: reason === 'rateLimit' ? 429 : 503,
      });
    });
    const result = await manualModelTurn(
      test.database,
      { resolve, ask },
      controller.signal,
    );
    expect(result).toEqual({ status: 'pending' });
    expect(await readOfficeCost(test.database, key)).toMatchObject({
      status: 'pending',
      reason,
      charged: null,
    });
    expect(
      (
        await manualModelTurn(
          test.database,
          { resolve, ask },
          new AbortController().signal,
        )
      ).status,
    ).toBe('replay');
    expect(ask).toHaveBeenCalledOnce();
  },
);

it.each(['day', 'mandate', 'profile', 'person', 'run'] as const)(
  'checks current %s headroom before consent without writing',
  async (scope) => {
    const candidate = {
      ...second,
      runId: key.runId,
      limits: { ...request.limits, [scope]: '110' },
    };
    expect(await previewOfficeCost(test.database, candidate)).toBe('60');
    expect(await rows()).toEqual([]);
    await reserve(request);
    const before = await rows();
    expect(await previewOfficeCost(test.database, candidate)).toBeNull();
    expect(await previewOfficeCost(test.database, request)).toBeNull();
    expect(await rows()).toEqual(before);
    await reconcile(bill());
    expect(await previewOfficeCost(test.database, candidate)).toBe('60');
    expect(
      await previewOfficeCost(test.database, {
        ...candidate,
        price: { ...candidate.price, input: '1' },
      }),
    ).toBeNull();
  },
);
