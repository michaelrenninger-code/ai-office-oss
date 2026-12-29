import { stat, statfs } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import type { Knex } from 'knex';
import { storageBudget } from './office-storage-budget.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { conflict, digest, type Context } from './c-profile.js';

const MiB = 1024 * 1024;
type Policy = {
  file: string;
  snapshot: string;
  quota: number;
  recovery: number;
  verified: boolean;
  id: string;
  owner: string;
  profile: string;
  revision: number;
};
// Provisioned by the trusted local recovery process only, never by a request.
// Losing the process loses the evidence. A new measurement is then required.
const evidence = new WeakMap<DatabaseManager, Readonly<Policy>>();
export function bindContactStorage(
  db: DatabaseManager,
  proof: Omit<Policy, 'id'>,
) {
  evidence.set(db, Object.freeze({ ...proof, id: randomUUID() }));
}

async function sqliteSize(connection: DatabaseConnection, file: string) {
  if (connection.dialect !== 'sqlite') return;
  const client = await connection.client<Knex>();
  const paths: { name: string; file: string }[] = await client.raw(
    'pragma database_list',
  );
  if (!file || paths.find((row) => row.name === 'main')?.file !== file) return;
  const [size]: { page_size: number }[] = await client.raw('pragma page_size');
  const [count]: { page_count: number }[] =
    await client.raw('pragma page_count');
  return { page: size.page_size, used: count.page_count * size.page_size };
}
type Batch = { id: string; revision: number; contacts: string[] };
export async function contactStorage(
  ctx: Context,
  p: Batch,
  rows: readonly unknown[],
) {
  const unknown = { view: storageBudget(null), binding: null };
  const database = ctx.service.database;
  const policy = evidence.get(database);
  if (
    !policy ||
    policy.owner !== ctx.actor.id ||
    policy.profile !== p.id ||
    policy.revision !== p.revision
  )
    return unknown;
  try {
    const connection =
      (ctx.actor.transaction as DatabaseConnection | undefined) ??
      database.connection();
    const size = await sqliteSize(connection, policy.file);
    if (!size) return unknown;
    const disk = await statfs(policy.file);
    const bytes = disk.bavail * disk.bsize;
    // Bound page growth for this schema only. Include link, CRM history, index
    // splits, profile reserialization and receipt. There are no blobs here.
    const payload = Buffer.byteLength(JSON.stringify([p, rows]), 'utf8');
    const growth =
      (64 + rows.length * 32 + Math.ceil((payload * 8) / size.page)) *
      size.page;
    const journal = 2 * (size.used + growth) + MiB;
    const limit = (
      maximum: number,
      used: number,
      peak: number,
      reserve = 0,
    ) => ({ limit: maximum, used, peak, reserve, reserved: 0 });
    const view = storageBudget({
      measuredAt: new Date().toISOString(),
      recoveryVerified:
        policy.verified && (await stat(policy.snapshot)).isFile(),
      limits: {
        storage: limit(bytes, 0, growth + journal, 112 * MiB),
        quota: limit(policy.quota, size.used, growth),
        recovery: limit(
          Math.min(policy.recovery, 128 * MiB),
          size.used,
          growth,
        ),
      },
    });
    return {
      view,
      binding: policy.id,
      used: size.used,
      growth,
      connection,
      policy,
    };
  } catch {
    return unknown;
  }
}

// The native submission receipt has already obtained the SQLite writer lock.
// Keep that lock through verification, insertion, remeasurement and receipt.
// Throwing rolls the entire reservation and all CRM rows back together.
export async function reserveContacts(
  ctx: Context,
  plan: Awaited<ReturnType<typeof contactStorage>>,
  operation: string,
) {
  if (
    !('policy' in plan) ||
    !plan.policy ||
    plan.view.status !== 'ready' ||
    !ctx.actor.transaction ||
    plan.connection !== ctx.actor.transaction ||
    !operation
  )
    conflict();
  const { policy, used, growth, connection } = plan;
  const stream = digest('office-storage', 'contact-lists');
  const revision = (await ledgerHead(ctx.q, stream))?.revision ?? 0;
  const receipt = digest(ctx.actor.id, operation);
  await appendLedger(ctx.q, stream, revision + 1, 'contactReserve', {
    receipt,
    used,
    growth,
  });
  return async () => {
    const after = await sqliteSize(connection, policy.file);
    if (
      !after ||
      after.used > used + growth ||
      evidence.get(ctx.service.database) !== policy
    )
      conflict();
    await appendLedger(ctx.q, stream, revision + 2, 'contactUsage', {
      receipt,
      used: after.used,
      reserved: 0,
    });
    const final = await sqliteSize(connection, policy.file);
    if (!final || final.used > used + growth) conflict();
  };
}
