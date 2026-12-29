import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { officeRequestId } from '../../server/providers/crm/office-b-runtime.js';
import {
  applyOfficeTarget,
  inspectOfficeTarget,
  prepareOfficeTarget,
  type OfficeTargetInput,
} from '../../server/providers/crm/office-b-targets.js';
import { fixture } from './helpers/office-b-fixture.js';
import {
  openOrderStore,
  seedOrderStore,
  type Order,
} from './office-b8-order-store.js';

async function orderFixture() {
  const f = await fixture();
  f.run.effect = {
    caseId: f.run.event.eventId,
    actionId: 'order',
    targetId: 'order-register',
    occurrenceId: 'original',
  };
  f.grant.run = structuredClone(f.run);
  const file = join(
    await mkdtemp(join(tmpdir(), 'office-b8-order-')),
    'orders.sqlite',
  );
  const order: Order = {
    kind: 'order',
    orderId: 'B8-4721',
    currency: 'EUR',
    lines: [
      { lineId: '14', quantity: 3, unit: 'Stück', unitPriceMinor: 995 },
      { lineId: '37', quantity: 2, unit: 'Paket', unitPriceMinor: 2342 },
    ],
    totalMinor: 7669,
  };
  const proof = {
    sourceVersion: 'validated-pdf-v7',
    targetVersion: f.run.binding.dependencyId,
    basis: { kind: 'verifiedPositions', referenceId: 'proof-4721' },
  };
  seedOrderStore(file, f, { ...proof, order });
  let store = openOrderStore(file);
  const request = {
    ...proof,
    run: structuredClone(f.run),
    action: order,
  } satisfies OfficeTargetInput;
  const checked = prepareOfficeTarget(request);
  if (checked.status !== 'ready') throw new Error('B8-O order fixture invalid');

  return {
    ...f,
    file,
    request,
    plan: checked.plan,
    target: () => store.target,
    approve() {
      f.grant.approvedRequestId = officeRequestId(checked.plan);
    },
    counts() {
      using db = new DatabaseSync(file, { readOnly: true });
      return db
        .prepare(
          `
        select (select count(*) from orders) as heads,
               (select count(*) from order_lines) as lines
      `,
        )
        .get();
    },
    async restart() {
      store.close();
      store = openOrderStore(file);
      await f.restart();
    },
    async [Symbol.asyncDispose]() {
      store.close();
      await f[Symbol.asyncDispose]();
    },
  };
}

it('B8-O / B-03 and V3a,c,d persist the verified order once despite a lost reply and concurrent ledger delivery', async () => {
  await using f = await orderFixture();
  const api = f.step();
  await expect(api.deliver(f.request, f.target())).rejects.toMatchObject({
    status: 403,
  });
  expect(f.counts()).toEqual({ heads: 0, lines: 0 });
  f.approve();

  const target = f.target();
  const write = target.submit.bind(target);
  const lookup = target.read.bind(target);
  const committed = Promise.withResolvers<void>();
  const disconnect = Promise.withResolvers<void>();
  let interrupted = false;
  const submit = vi.spyOn(target, 'submit').mockImplementation(async (plan) => {
    await write(plan);
    interrupted = true;
    committed.resolve();
    await disconnect.promise;
    throw new Error('Response lost after SQLite commit');
  });
  vi.spyOn(target, 'read').mockImplementation((plan) =>
    interrupted ? Promise.resolve({ status: 'unknown' }) : lookup(plan),
  );

  const first = api.deliver(f.request, target);
  await Promise.race([committed.promise, first]);
  try {
    expect(await f.step().deliver(f.request, target)).toEqual({
      status: 'pending',
      attempt: 1,
      receipt: undefined,
    });
  } finally {
    disconnect.resolve();
  }
  expect(await first).toEqual({
    status: 'uncertain',
    attempt: 1,
    receipt: undefined,
  });
  expect(await api.recover(f.request, target)).toBe('uncertain');
  expect(await api.deliver(f.request, target)).toMatchObject({
    status: 'uncertain',
  });
  expect(submit).toHaveBeenCalledTimes(1);

  // Independent read-only connection and aggregate with literal expected values.
  using verifier = new DatabaseSync(f.file, { readOnly: true });
  const result = verifier
    .prepare(
      `
    select o.id, o.version, o.business_id, o.mandate_id, o.target_id, o.target_version,
           o.document_id, o.document_version, o.currency, o.total_minor,
           sum(l.quantity * l.price_minor) as calculated_minor
    from orders o join order_lines l on l.order_id = o.id group by o.id
  `,
    )
    .get();
  expect(result).toEqual({
    id: expect.any(String),
    version: '1',
    business_id: 'B8-4721',
    mandate_id: 'm1',
    target_id: 'order-register',
    target_version: 'dep1',
    document_id: 'proof-4721',
    document_version: 'validated-pdf-v7',
    currency: 'EUR',
    total_minor: 7669,
    calculated_minor: 7669,
  });
  expect(
    verifier
      .prepare(
        `
    select line_id, quantity, unit, price_minor from order_lines order by ordinal
  `,
      )
      .all(),
  ).toEqual([
    { line_id: '14', quantity: 3, unit: 'Stück', price_minor: 995 },
    { line_id: '37', quantity: 2, unit: 'Paket', price_minor: 2342 },
  ]);

  await f.restart();
  f.grant.approved = false;
  await expect(f.step().recover(f.request, f.target())).rejects.toMatchObject({
    status: 403,
  });
  f.grant.approved = true;
  expect(await f.step().recover(f.request, f.target())).toBe('completed');
  expect(await f.state()).toMatchObject({
    status: 'completed',
    receipts: [result?.id],
  });
  expect(await f.step().deliver(f.request, f.target())).toEqual({
    status: 'completed',
    attempt: 1,
    receipt: result?.id,
  });
  expect(f.counts()).toEqual({ heads: 1, lines: 2 });
});

it('B8-O V3b rolls back a failed position and retries the original effect only after confirming absence', async () => {
  await using f = await orderFixture();
  f.approve();
  using fault = new DatabaseSync(f.file);
  fault.exec(`
    create table injected_fault (enabled integer not null) strict;
    insert into injected_fault values (1);
    create trigger reject_second_position before insert on order_lines
    when new.ordinal = 1 and (select enabled from injected_fault) = 1
    begin
      select raise(abort, 'Isolated failure on second position');
    end;
  `);
  const submit = vi.spyOn(f.target(), 'submit');
  const api = f.step();
  expect(await api.deliver(f.request, f.target())).toMatchObject({
    status: 'uncertain',
  });
  expect(f.counts()).toEqual({ heads: 0, lines: 0 });
  expect(await api.recover(f.request, f.target())).toBe('retry');
  expect(await api.deliver(f.request, f.target())).toMatchObject({
    status: 'retry',
  });
  expect(submit).toHaveBeenCalledTimes(1);
  fault.prepare('update injected_fault set enabled = 0').run();
  f.advance(1001);
  expect(await api.deliver(f.request, f.target())).toMatchObject({
    status: 'completed',
    attempt: 2,
  });
  expect(submit.mock.calls.map(([plan]) => plan.effectKey)).toEqual([
    f.plan.effectKey,
    f.plan.effectKey,
  ]);
  expect(f.counts()).toEqual({ heads: 1, lines: 2 });
});

it('B8-O the target serializes competing submissions across independent connections', async () => {
  await using f = await orderFixture();
  const second = openOrderStore(f.file);
  const authorized = async () => true;
  const bothReady = Promise.withResolvers<void>();
  let submissions = 0;
  try {
    for (const target of [f.target(), second.target]) {
      const write = target.submit.bind(target);
      vi.spyOn(target, 'submit').mockImplementation(async (plan) => {
        if (++submissions === 2) bothReady.resolve();
        await bothReady.promise;
        return write(plan);
      });
    }
    const replay = { ...f.plan, run: { ...f.plan.run, runId: randomUUID() } };
    const [first, repeated] = await Promise.all([
      applyOfficeTarget(f.plan, f.target(), authorized),
      applyOfficeTarget(replay, second.target, authorized),
    ]);
    expect(first).toMatchObject({
      status: 'accepted',
      receipt: { effectKey: f.plan.effectKey },
    });
    expect(repeated).toEqual(first);
    expect(submissions).toBe(2);
    expect(f.counts()).toEqual({ heads: 1, lines: 2 });

    using db = new DatabaseSync(f.file);
    db.prepare('update order_lines set quantity = 4 where ordinal = 0').run();
    await expect(inspectOfficeTarget(f.plan, second.target)).resolves.toEqual({
      status: 'uncertain',
      reason: 'conflictingReceipt',
    });
  } finally {
    second.close();
  }
});

it.each([
  ['mandateId', 'foreign-mandate'],
  ['profileId', 'a6000000-0000-4000-8000-000000000002'],
  ['actorId', 'foreign-actor'],
  ['rightsId', 'foreign-rights'],
] as const)(
  'B8-O %s mismatch cannot read or create the scoped order',
  async (field, value) => {
    await using f = await orderFixture();
    const run = structuredClone(f.run);
    run.binding[field] = value;
    const foreign = prepareOfficeTarget({ ...f.request, run });
    if (foreign.status !== 'ready')
      throw new Error('Invalid foreign test request');
    const target = f.target();
    const submit = vi.spyOn(target, 'submit');
    const authorized = async () => true;
    expect(
      await applyOfficeTarget(foreign.plan, target, authorized),
    ).toMatchObject({ status: 'uncertain' });
    expect(f.counts()).toEqual({ heads: 0, lines: 0 });
    expect(await applyOfficeTarget(f.plan, target, authorized)).toMatchObject({
      status: 'accepted',
    });
    expect(await inspectOfficeTarget(foreign.plan, target)).toEqual({
      status: 'uncertain',
      reason: 'acceptanceUnknown',
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(f.counts()).toEqual({ heads: 1, lines: 2 });
  },
);

it.each([
  ['write grant revoked', 'update approved_documents set can_write = 0'],
  [
    'proof version changed',
    "update approved_documents set source_version = 'validated-pdf-v8'",
  ],
  [
    'target version changed',
    "update approved_documents set target_version = 'dep2'",
  ],
] as const)(
  'B8-O checks access and document version again inside the target transaction (%s)',
  async (_reason, change) => {
    await using f = await orderFixture();
    f.approve();
    const target = f.target();
    const write = target.submit.bind(target);
    const submit = vi
      .spyOn(target, 'submit')
      .mockImplementationOnce(async (plan) => {
        using db = new DatabaseSync(f.file);
        db.exec(change);
        return write(plan);
      });

    const api = f.step();
    expect(await api.deliver(f.request, target)).toMatchObject({
      status: 'uncertain',
    });
    expect(await api.recover(f.request, target)).toBe('uncertain');
    expect((await f.state())?.receipts).toEqual([]);
    expect(f.counts()).toEqual({ heads: 0, lines: 0 });
    expect(submit).toHaveBeenCalledTimes(1);
  },
);

it('B8-O rejects an unverified line even with a matching sum, and rejects malformed or silent orders at preparation', async () => {
  await using f = await orderFixture();
  const target = f.target();
  const submit = vi.spyOn(target, 'submit');
  const altered = structuredClone(f.request);
  altered.action.lines[0].unit = 'Karton';
  const alteredPlan = prepareOfficeTarget(altered);
  if (alteredPlan.status !== 'ready')
    throw new Error('Test needs a valid unverified order');
  f.grant.approvedRequestId = officeRequestId(alteredPlan.plan);
  expect(await f.step().deliver(altered, target)).toMatchObject({
    status: 'uncertain',
  });

  const badSum = { ...f.request.action, totalMinor: 7670 };
  const duplicate = structuredClone(f.request.action);
  duplicate.lines[1].lineId = duplicate.lines[0].lineId;
  for (const action of [badSum, duplicate]) {
    expect(prepareOfficeTarget({ ...f.request, action })).toEqual({
      status: 'blocked',
      reason: 'invalidActionDetails',
    });
  }
  const run = {
    ...f.run,
    event: { ...f.run.event, source: 'missingReply' as const },
  };
  expect(prepareOfficeTarget({ ...f.request, run })).toEqual({
    status: 'blocked',
    reason: 'silenceIsNotOrder',
  });
  expect(submit).not.toHaveBeenCalled();
  expect(f.counts()).toEqual({ heads: 0, lines: 0 });
});
