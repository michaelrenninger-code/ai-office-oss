// @vitest-environment node

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import {
  readOfficeCost,
  reconcileOfficeCost,
  reserveOfficeCost,
  type OfficeCostRequest,
} from '../../server/providers/crm/office-cost-reservation.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function twoConnections() {
  const directory = await mkdtemp(join(tmpdir(), 'office-cost-rollover-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const metadataStore = new InMemoryCollectionMetadataStore();
  async function connect() {
    const db = createDatabaseManager({
      default: 'main',
      connections: {
        main: sqlite({ filename: join(directory, 'office.sqlite') }),
      },
      metadataStore,
    });
    cleanup.push(() => db.destroy());
    await db.connect();
    const client = await db
      .connection()
      .client<{ raw(sql: string): Promise<unknown> }>();
    // Keep driver lock waits short when both database clients share a test thread.
    await client.raw('pragma busy_timeout = 20');
    return db;
  }
  const first = await connect();
  await ledger.up({ builder: first.builder() } as never);
  const second = await connect();
  const rows = () =>
    second
      .query()
      .selectFrom('officeEditorLedger')
      .selectAll()
      .orderBy('stream')
      .orderBy('revision')
      .execute();
  return { first, second, rows };
}

const key = {
  personId: 'person-a',
  mandateId: 'mandate-a',
  profileId: 'profile-a',
  runId: 'run-a',
  operationId: 'operation-a',
};
const firstDay = '2030-01-01';
const nextDay = '2030-01-02';
const pending = { status: 'pending', reason: 'interrupted' } as const;
const settlement = {
  status: 'settled',
  attempts: [{ input: 10, output: 0, tools: 0 }],
} as const;
const allowance = (input: number) => ({
  input,
  output: 0,
  tools: 0,
  retries: 0,
});

it.each(['day', 'mandate', 'person', 'run'] as const)(
  'enforces the %s limit across simultaneous SQLite writers, tariff change and UTC midnight',
  async (scope) => {
    const { first, second, rows } = await twoConnections();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(firstDay + 'T23:59:59.999Z'));
    const original: OfficeCostRequest = {
      ...key,
      price: {
        modelId: 'local/text',
        version: 'v1',
        input: '2',
        output: '0',
        tools: '0',
      },
      maximum: allowance(30),
      limits: {
        day: '600',
        mandate: '600',
        person: '600',
        profile: '600',
        run: '600',
        [scope]: '60',
      },
    };
    const nextPrice = { ...original.price, version: 'v2', input: '4' };
    const candidate = (label: string): OfficeCostRequest => ({
      ...original,
      personId:
        scope === 'person' || scope === 'run'
          ? key.personId
          : 'person-' + label,
      mandateId:
        scope === 'mandate' || scope === 'run'
          ? key.mandateId
          : 'mandate-' + label,
      profileId: scope === 'run' ? key.profileId : 'profile-' + label,
      runId: scope === 'run' ? key.runId : 'run-' + label,
      operationId: 'operation-' + label,
      price: nextPrice,
      maximum: allowance(scope === 'run' ? 10 : 15),
    });
    const contenders = [candidate('b'), candidate('c')] as const;

    await expect(reserveOfficeCost(first, original)).resolves.toMatchObject({
      start: true,
      day: firstDay,
      maximum: '60',
      priceVersion: 'v1',
    });
    await reconcileOfficeCost(second, key, pending, original.price);
    const beforeMidnight = await rows();
    const oldBalances = beforeMidnight.filter(
      (row) => row.kind === 'cost-balance',
    );

    await expect(
      reserveOfficeCost(second, contenders[0]),
    ).rejects.toMatchObject({ code: 'limit', scope });
    expect(await rows()).toEqual(beforeMidnight);

    vi.setSystemTime(new Date(nextDay + 'T00:00:00.001Z'));
    const replays = await Promise.allSettled([
      reserveOfficeCost(first, original),
      reserveOfficeCost(second, { ...original, price: nextPrice }),
    ]);
    expect(replays).toMatchObject([
      {
        status: 'fulfilled',
        value: {
          day: firstDay,
          status: 'pending',
          start: false,
          charged: null,
        },
      },
      { status: 'rejected', reason: { code: 'conflict' } },
    ]);
    expect(await rows()).toEqual(beforeMidnight);

    async function compete() {
      const results = await Promise.allSettled([
        reserveOfficeCost(first, contenders[0]),
        reserveOfficeCost(second, contenders[1]),
      ]);
      expect(results).toHaveLength(2);
      expect(results.filter(({ status }) => status === 'fulfilled')).toEqual([
        {
          status: 'fulfilled',
          value: expect.objectContaining({
            start: true,
            day: nextDay,
            priceVersion: 'v2',
          }),
        },
      ]);
      expect(results.filter(({ status }) => status === 'rejected')).toEqual([
        {
          status: 'rejected',
          reason: expect.objectContaining({ code: 'limit', scope }),
        },
      ]);
      const winner = results[0].status === 'fulfilled' ? 0 : 1;
      return contenders[winner];
    }

    // Only the run limit is cumulative. Daily scopes have a new allowance
    // while the prior day's unresolved charge remains reserved.
    let winner: OfficeCostRequest | undefined;
    if (scope === 'run') {
      await expect(
        reserveOfficeCost(second, contenders[0]),
      ).rejects.toMatchObject({ code: 'limit', scope });
      expect(await rows()).toEqual(beforeMidnight);
    } else {
      winner = await compete();
    }

    const beforeSettlement = await rows();
    const outcome = { ...settlement, attempts: [...settlement.attempts] };
    await expect(
      reconcileOfficeCost(second, key, outcome, nextPrice),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await rows()).toEqual(beforeSettlement);
    const results = await Promise.all([
      reconcileOfficeCost(first, key, outcome, original.price),
      reconcileOfficeCost(second, key, outcome, original.price),
    ]);
    expect(results[0]).toMatchObject({
      day: firstDay,
      charged: '20',
      status: 'settled',
      priceVersion: 'v1',
    });
    expect(results[1]).toEqual(results[0]);
    const afterSettlement = await rows();
    const added = afterSettlement.filter(
      (row) =>
        !beforeSettlement.some(
          (previous) =>
            previous.stream === row.stream &&
            previous.revision === row.revision,
        ),
    );
    expect(
      added
        .filter((row) => row.kind === 'cost-balance')
        .map((row) => row.stream),
    ).toEqual(oldBalances.map((row) => row.stream));
    expect(added.filter((row) => row.kind === 'cost-receipt')).toHaveLength(1);
    expect(added).toHaveLength(6);

    winner ??= await compete();
    const { personId, mandateId, profileId, runId, operationId } = winner;
    await expect(
      readOfficeCost(second, {
        personId,
        mandateId,
        profileId,
        runId,
        operationId,
      }),
    ).resolves.toMatchObject({
      day: nextDay,
      status: 'reserved',
      charged: null,
      maximum: scope === 'run' ? '40' : '60',
    });
    const complete = await rows();
    await expect(
      reserveOfficeCost(first, candidate('d')),
    ).rejects.toMatchObject({ code: 'limit', scope });
    await expect(reserveOfficeCost(second, original)).resolves.toMatchObject({
      start: false,
      day: firstDay,
      status: 'settled',
      charged: '20',
    });
    expect(await rows()).toEqual(complete);
  },
);
