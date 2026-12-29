// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  authorizationToken,
  type AppAuthorization,
} from '@nocobase/app-plugin-authorization/server';
import { bindAppCommand, runAppCommand } from '@nocobase/app-testing/cli';
import {
  createDatabaseManager,
  databaseManagerToken,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite, sqliteDriver } from '@nocobase/db-sqlite';
import { ServiceContainer } from '@nocobase/service-provider';
import { afterEach, expect, it, vi } from 'vitest';
import OfficeModelReceipts from '../../cli/commands/office-model-receipts.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import mandates from '../../database/main/migrations/202612240001_office_acquisition.js';
import {
  reconcileOfficeCost,
  reserveOfficeCost,
} from '../../server/providers/crm/office-cost-reservation.js';
import { appendLedger } from '../../server/providers/crm/office-editor-store.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'office-model-receipts-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const config = {
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    drivers: { sqlite: sqliteDriver },
  };
  const db = createDatabaseManager({
    ...config,
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  cleanup.push(() => db.destroy());
  await db.connect();
  const builder = db.builder();
  for (const migration of [profiles, ledger, mandates])
    await migration.up({ builder } as never);
  for (const [table, [key, ...fields]] of Object.entries({
    user: ['id', 'disabledAt', 'deletedAt'],
    authorizationPermissionSetAssignments: [
      'id',
      'subjectId',
      'subjectType',
      'permissionSetKey',
    ],
    authorizationPermissionSets: ['key', 'revision'],
  })) {
    await builder.createCollection(table, (collection) => {
      collection.string(key);
      for (const field of fields) collection.string(field);
      collection.primary(key);
    });
  }

  const q = db.query();
  const grants = new Set<string>();
  const authorization: Pick<AppAuthorization, 'for'> = {
    for: (identity) =>
      ({
        identity,
        can: async () => grants.has(identity.principal.id),
      }) as unknown as ReturnType<AppAuthorization['for']>,
  };
  const container = new ServiceContainer();
  container.instance(databaseManagerToken, db);
  container.instance(authorizationToken, authorization as AppAuthorization);
  const registerProviders = vi.fn();
  const start = vi.fn();
  const Bound = bindAppCommand(OfficeModelReceipts, {
    rootDir: directory,
    id: 'app:office-model-receipts',
    loadRuntime: async () =>
      ({ env: {}, scope: { destroy: async () => {} } }) as never,
    createApp: () =>
      ({
        container,
        config: new Map([['database', config]]),
        paths: { deploymentRootDir: directory, storageDir: directory },
        registerProviders,
        start,
        shutdown: async () => {},
      }) as never,
  });

  async function subject(personId: string, mandateId: string, runId: string) {
    const profileId = randomUUID();
    await q.insertInto('user').values({ id: personId }).execute();
    await q
      .insertInto('authorizationPermissionSetAssignments')
      .values({
        id: randomUUID(),
        subjectType: 'user',
        subjectId: personId,
        permissionSetKey: 'root',
      })
      .execute();
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: personId,
        slug: personId,
        label: 'Synthetic mandate',
        programIndustries: '[]',
      })
      .execute();
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: personId,
        profileId,
        revision: 1,
        model: '{}',
      })
      .execute();
    grants.add(personId);
    return { personId, mandateId, profileId, runId };
  }
  type Target = Awaited<ReturnType<typeof subject>>;
  const reserve = async (target: Target, withRun = true) => {
    if (withRun) {
      await appendLedger(q, target.runId, 1, 'opened', {
        runId: target.runId,
        revision: 1,
        status: 'opened',
        count: 1,
        stamp: 'd'.repeat(64),
        at: '2026-12-26T14:00:00.000Z',
        requestHash: 'e'.repeat(64),
      });
    }
    const identity = { ...target, operationId: target.runId };
    const limits = '500';
    await reserveOfficeCost(db, {
      ...identity,
      price: {
        modelId: 'local/internal-canary',
        version: 'v1-canary',
        input: '2',
        output: '3',
        tools: '0',
      },
      maximum: { input: 10, output: 5, tools: 0, retries: 0 },
      limits: {
        day: limits,
        mandate: limits,
        profile: limits,
        person: limits,
        run: limits,
      },
    });
    return identity;
  };
  const inspect = ({ personId, mandateId, profileId, runId }: Target) =>
    runAppCommand(Bound, [
      '--person',
      personId,
      '--mandate',
      mandateId,
      '--profile',
      profileId,
      '--run',
      runId,
      '--json',
    ]);
  return {
    q,
    db,
    grants,
    subject,
    reserve,
    inspect,
    registerProviders,
    start,
    ledger: () =>
      q
        .selectFrom('officeEditorLedger')
        .selectAll()
        .orderBy('stream')
        .orderBy('revision')
        .execute(),
  };
}

it('reports holds and unresolved interruption without changing any ledger entry or starting the app', async () => {
  const f = await fixture();
  const target = await f.subject(
    'synthetic-person',
    'a'.repeat(64),
    'c'.repeat(64),
  );
  const identity = await f.reserve(target);
  const reservedLedger = await f.ledger();
  const reserved = await f.inspect(target);
  expect(reserved.json()).toMatchObject({
    ok: true,
    result: { status: 'reserved', maximum: '35', providerUsage: 'unverified' },
  });
  expect(await f.ledger()).toEqual(reservedLedger);

  await reconcileOfficeCost(f.db, identity, {
    status: 'pending',
    reason: 'interrupted',
  });
  const pendingLedger = await f.ledger();
  const pending = await f.inspect(target);
  expect(pending.json()).toMatchObject({
    ok: true,
    result: {
      status: 'pending',
      maximum: '35',
      reason: 'interrupted',
      providerUsage: 'unverified',
    },
  });
  expect(JSON.stringify(pending.json())).not.toMatch(
    /canary|synthetic-person|charged|requestHash/u,
  );
  expect(await f.ledger()).toEqual(pendingLedger);

  await reconcileOfficeCost(f.db, identity, {
    status: 'settled',
    attempts: [{ input: 2, output: 1, tools: 0 }],
  });
  expect((await f.inspect(target)).json()).toMatchObject({
    ok: true,
    status: 'success-noop',
    result: { status: 'no-open-receipt' },
  });
  expect(f.registerProviders).toHaveBeenCalledTimes(3);
  expect(f.start).not.toHaveBeenCalled();
});

it('fails closed across person, mandate, profile and run boundaries and on revoked access', async () => {
  const f = await fixture();
  const target = await f.subject(
    'synthetic-person',
    'a'.repeat(64),
    'c'.repeat(64),
  );
  const other = await f.subject(
    'synthetic-other',
    'b'.repeat(64),
    'd'.repeat(64),
  );
  await f.reserve(target);
  await f.reserve(other);
  const orphan = { ...target, runId: 'e'.repeat(64) };
  await f.reserve(orphan, false);
  // An operation with another exact identity under an otherwise authorized
  // mandate is indistinguishable from a missing or settled receipt.
  const conflictingRun = {
    ...other,
    mandateId: target.mandateId,
    runId: 'f'.repeat(64),
  };
  await f.reserve(conflictingRun);
  const before = await f.ledger();
  expect((await f.inspect({ ...target, runId: '*' })).json()).toMatchObject({
    ok: false,
    error: { code: 'INVALID_RECEIPT_SCOPE' },
  });
  expect(f.registerProviders).not.toHaveBeenCalled();
  for (const scope of [
    { ...target, personId: other.personId },
    { ...target, mandateId: other.mandateId },
    { ...target, profileId: other.profileId },
  ]) {
    expect((await f.inspect(scope)).json()).toMatchObject({
      ok: false,
      error: { code: 'RECEIPT_SCOPE_UNAVAILABLE' },
    });
  }
  for (const scope of [
    { ...target, runId: other.runId },
    { ...target, runId: conflictingRun.runId },
    orphan,
  ]) {
    expect((await f.inspect(scope)).json()).toMatchObject({
      ok: true,
      result: { status: 'no-open-receipt' },
    });
  }
  f.grants.delete(target.personId);
  expect((await f.inspect(target)).json()).toMatchObject({
    ok: false,
    error: { code: 'RECEIPT_SCOPE_UNAVAILABLE' },
  });
  f.grants.add(target.personId);
  await f.q
    .updateTable('user')
    .set({ disabledAt: new Date().toISOString() })
    .where('id', '=', target.personId)
    .execute();
  expect((await f.inspect(target)).json()).toMatchObject({
    ok: false,
    error: { code: 'RECEIPT_SCOPE_UNAVAILABLE' },
  });
  expect(await f.ledger()).toEqual(before);
});
