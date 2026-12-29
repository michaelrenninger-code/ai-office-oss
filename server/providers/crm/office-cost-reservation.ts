import { createHash } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { appendLedger, ledgerHead } from './office-editor-store.js';

// Server-only contract. Use canonical IDs, a stable operation per logical
// dispatch and one fixed accounting unit across all models and versions.
// Amounts are decimal integer strings even at the JSON / database boundary.
const id = z.string().regex(/^[A-Za-z0-9._:@/-]{1,160}$/);
const amount = z.string().regex(/^(0|[1-9][0-9]{0,59})$/);
const count = z.number().int().nonnegative();
const usage = z.strictObject({ input: count, output: count, tools: count });
const identity = z.strictObject({
  mandateId: id,
  profileId: id,
  personId: id,
  runId: id,
  operationId: id,
});
const price = z.strictObject({
  modelId: id,
  version: id,
  input: amount,
  output: amount,
  tools: amount,
});
const request = identity.extend({
  price,
  maximum: usage.extend({ retries: count }),
  limits: z.strictObject({
    day: amount,
    mandate: amount,
    profile: amount,
    person: amount,
    run: amount,
  }),
});
export type OfficeCostRequest = z.infer<typeof request>;
export type OfficeCostIdentity = z.infer<typeof identity>;
const pendingReason = z.enum([
  'timeout',
  'rateLimit',
  'invalidOutput',
  'interrupted',
  'unknown',
]);
const outcome = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('pending'), reason: pendingReason }),
  // An empty array requires confirmation of zero billable usage.
  z.strictObject({ status: z.literal('settled'), attempts: z.array(usage) }),
]);
export type OfficeCostOutcome = z.infer<typeof outcome>;
const receipt = z.strictObject({
  request,
  day: z.iso.date(),
  result: z.union([z.strictObject({ status: z.literal('reserved') }), outcome]),
});
type Receipt = z.infer<typeof receipt>;
type Scope = keyof OfficeCostRequest['limits'];
export class OfficeCostError extends Error {
  constructor(
    readonly code:
      'invalid' | 'conflict' | 'missing' | 'limit' | 'corrupt' | 'usage',
    readonly scope?: Scope,
  ) {
    super('office-cost-' + code);
  }
}
function parse<T>(
  schema: z.ZodType<T>,
  value: unknown,
  code: 'invalid' | 'corrupt' = 'invalid',
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new OfficeCostError(code);
  return parsed.data;
}
function stream(...parts: string[]) {
  return createHash('sha256')
    .update(JSON.stringify(['office-cost-v1', ...parts]))
    .digest('hex');
}
function operation(i: OfficeCostIdentity) {
  return stream('operation', i.mandateId, i.operationId);
}
function charge(p: OfficeCostRequest['price'], u: z.infer<typeof usage>) {
  return (
    BigInt(p.input) * BigInt(u.input) +
    BigInt(p.output) * BigInt(u.output) +
    BigInt(p.tools) * BigInt(u.tools)
  );
}
function maximum(r: OfficeCostRequest) {
  return charge(r.price, r.maximum) * (1n + BigInt(r.maximum.retries));
}
function actual(r: OfficeCostRequest, attempts: z.infer<typeof usage>[]) {
  const m = r.maximum;
  if (
    attempts.length > m.retries + 1 ||
    attempts.some(
      (a) => a.input > m.input || a.output > m.output || a.tools > m.tools,
    )
  )
    throw new OfficeCostError('usage');
  return attempts.reduce((sum, a) => sum + charge(r.price, a), 0n);
}
function summary({ request: r, day, result }: Receipt) {
  return {
    day,
    status: result.status,
    priceVersion: r.price.version,
    maximum: maximum(r).toString(),
    charged:
      result.status === 'settled'
        ? actual(r, result.attempts).toString()
        : null,
    reason: result.status === 'pending' ? result.reason : undefined,
  };
}
async function read(q: QueryAdapter, i: OfficeCostIdentity) {
  const head = await ledgerHead(q, operation(i));
  if (!head) return;
  if (head.kind !== 'cost-receipt') throw new OfficeCostError('corrupt');
  const data = parse(receipt, head.entry, 'corrupt');
  const r = data.request;
  if (
    r.mandateId !== i.mandateId ||
    r.operationId !== i.operationId ||
    r.personId !== i.personId ||
    r.profileId !== i.profileId ||
    r.runId !== i.runId
  )
    throw new OfficeCostError('conflict');
  return { revision: head.revision, data };
}

const balance = z.strictObject({ held: amount, spent: amount });
// Daily scopes use UTC at reservation, including for later reconciliation.
// Person IDs are deployment-wide, profile and run IDs are mandate-local.
// The run cap spans days and all separate operations within the run.
async function* changes(
  q: QueryAdapter,
  r: OfficeCostRequest,
  day: string,
  settled?: bigint,
) {
  const buckets: Record<Scope, string> = {
    day: stream('day', day),
    mandate: stream('mandate', day, r.mandateId),
    profile: stream('profile', day, r.mandateId, r.profileId),
    person: stream('person', day, r.personId),
    run: stream('run', r.mandateId, r.runId),
  };
  const max = maximum(r);
  for (const scope of Object.keys(buckets) as Scope[]) {
    const key = buckets[scope];
    const head = await ledgerHead(q, key);
    if (head && head.kind !== 'cost-balance')
      throw new OfficeCostError('corrupt');
    const before = head
      ? parse(balance, head.entry, 'corrupt')
      : { held: '0', spent: '0' };
    const held = BigInt(before.held) + (settled === undefined ? max : -max);
    const spent = BigInt(before.spent) + (settled ?? 0n);
    if (held < 0n) throw new OfficeCostError('corrupt');
    if (settled === undefined && held + spent > BigInt(r.limits[scope]))
      throw new OfficeCostError('limit', scope);
    yield {
      key,
      revision: (head?.revision ?? 0) + 1,
      value: {
        held: held.toString(),
        spent: spent.toString(),
      },
    };
  }
}

async function book(
  q: QueryAdapter,
  r: OfficeCostRequest,
  day: string,
  settled?: bigint,
) {
  for await (const step of changes(q, r, day, settled))
    await appendLedger(q, step.key, step.revision, 'cost-balance', step.value);
}
async function checkPrice(q: QueryAdapter, r: OfficeCostRequest) {
  const key = stream('price', r.price.modelId, r.price.version);
  const head = await ledgerHead(q, key);
  if (!head) return key;
  if (
    head.kind !== 'cost-price' ||
    JSON.stringify(parse(price, head.entry, 'corrupt')) !==
      JSON.stringify(r.price)
  )
    throw new OfficeCostError('conflict');
}

// Informational only. The atomic reservation repeats every check at dispatch.
// Never expose remaining balances or another user's activity to the caller.
export async function previewOfficeCost(
  db: DatabaseManager,
  input: OfficeCostRequest,
) {
  try {
    const r = parse(request, input);
    const q = db.query();
    if (await read(q, r)) return null;
    await checkPrice(q, r);
    for await (const step of changes(
      q,
      r,
      new Date().toISOString().slice(0, 10),
    )) {
      parse(balance, step.value);
    }
    return maximum(r).toString();
  } catch (error) {
    if (error instanceof OfficeCostError && error.code !== 'corrupt')
      return null;
    throw error;
  }
}

// The ledger PK (stream, revision) rejects competing successors. Restart
// only a rolled-back contention failure, never a provider call.
async function atomic<T>(
  db: DatabaseManager,
  fn: (q: QueryAdapter) => Promise<T>,
) {
  for (let retry = 0; ; retry++) {
    try {
      return await db.transaction(({ query }) => fn(query));
    } catch (error) {
      const code =
        error instanceof Error && 'code' in error ? String(error.code) : '';
      if (
        retry >= 3 ||
        ![
          '23505',
          '40001',
          '40P01',
          'ER_DUP_ENTRY',
          'ER_LOCK_DEADLOCK',
          'SQLITE_CONSTRAINT_PRIMARYKEY',
          'SQLITE_BUSY',
          'SQLITE_BUSY_SNAPSHOT',
        ].includes(code)
      )
        throw error;
    }
  }
}

// Call outside any enclosing transaction. Only start === true from this
// committed reservation authorizes a dispatch, never a replay or a lookup.
export async function reserveOfficeCost(
  db: DatabaseManager,
  input: OfficeCostRequest,
) {
  const r = parse(request, input);
  return atomic(db, async (q) => {
    const existing = await read(q, r);
    if (existing) {
      if (JSON.stringify(existing.data.request) !== JSON.stringify(r))
        throw new OfficeCostError('conflict');
      return { ...summary(existing.data), start: false };
    }
    const day = new Date().toISOString().slice(0, 10);
    const priceKey = await checkPrice(q, r);
    if (priceKey) await appendLedger(q, priceKey, 1, 'cost-price', r.price);
    const data: Receipt = { request: r, day, result: { status: 'reserved' } };
    await appendLedger(q, operation(r), 1, 'cost-receipt', data);
    await book(q, r, day);
    return { ...summary(data), start: true };
  });
}

// Validate an existing reservation in the same transaction as the step.
// This read never grants permission to issue a second model call.
export async function officeCostHeld(q: QueryAdapter, key: OfficeCostIdentity) {
  const current = await read(q, parse(identity, key));
  return current?.data.result.status === 'reserved';
}

export async function readOfficeCost(
  db: DatabaseManager,
  key: OfficeCostIdentity,
) {
  const current = await read(db.query(), parse(identity, key));
  return current ? summary(current.data) : undefined;
}

// Pass final, authoritative usage for ALL attempts, even on invalid output.
// Ambiguous failures and process crashes retain the entire hold indefinitely.
// When usage evidence names a tariff, compare its full snapshot before accepting it.
export async function reconcileOfficeCost(
  db: DatabaseManager,
  key: OfficeCostIdentity,
  input: OfficeCostOutcome,
  expectedPrice?: OfficeCostRequest['price'],
) {
  const i = parse(identity, key);
  const result = parse(outcome, input);
  const tariff =
    expectedPrice === undefined ? undefined : parse(price, expectedPrice);
  return atomic(db, async (q) => {
    const current = await read(q, i);
    if (!current) throw new OfficeCostError('missing');
    const { revision, data } = current;
    if (tariff && JSON.stringify(data.request.price) !== JSON.stringify(tariff))
      throw new OfficeCostError('conflict');
    if (JSON.stringify(data.result) === JSON.stringify(result))
      return summary(data);
    if (
      data.result.status === 'settled' ||
      result.status === data.result.status
    )
      throw new OfficeCostError('conflict');
    // Claim this transition first. Under READ COMMITTED a concurrent
    // settlement may already have released the hold since read().
    const next = { ...data, result };
    await appendLedger(q, operation(i), revision + 1, 'cost-receipt', next);
    if (result.status === 'settled')
      await book(
        q,
        data.request,
        data.day,
        actual(data.request, result.attempts),
      );
    return summary(next);
  });
}
