import { randomUUID, createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  manualDeliveryReview,
  deliveryApprovalId,
  type DeliveryReviewPort,
} from '../../server/providers/crm/office-b-delivery.js';
import { commercialReview } from '../../server/providers/crm/office-commercial-review.js';
import {
  resolvePositionFacts,
  type PositionFact,
} from '../../server/providers/crm/office-beleg-position-facts.js';
import { captureOfficeBEvent } from '../../server/providers/crm/office-b-events.js';
import { fixture } from './helpers/office-b-fixture.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function report(quantity: number, version = '1', unit = 'kg') {
  const lineId = 'line1',
    orderId = 'case1',
    documentId = 'doc1',
    messageId = 'e1';
  const text = ['row1', quantity, unit, '1970-01-01'].join(' ');
  const digest = createHash('sha256').update(text).digest('hex');
  const cell = (column: number) => ({
    page: 1,
    line: 1,
    column,
    raw: text.split(' ')[column - 1],
  });
  const fact: PositionFact = {
    kind: 'Lieferung',
    lineId,
    unit,
    quantity,
    documentId,
    version,
    location: 'page1',
    source: {
      orderId,
      digest,
      positionId: 'row1',
      fields: { quantity: cell(2), unit: cell(3), day: cell(4) },
    },
  };
  const deliveries = await resolvePositionFacts(
    [fact, structuredClone(fact)],
    [{ orderId, lineId }],
    [
      {
        id: documentId,
        version,
        orderId,
        digest,
        messageId,
        mime: 'text/plain',
        base64: Buffer.from(text).toString('base64'),
      },
    ],
    ['Lieferung'],
    async (file) => Buffer.from(file.base64, 'base64').toString('utf8'),
    'Lieferung',
  );
  expect(deliveries.facts).toHaveLength(1);
  return commercialReview(
    {
      orderId,
      policy: {
        invoiceDays: 30,
        deliveryToleranceDays: 1,
        reportStartDay: 1,
        reportEndDay: 5,
        reportFreshMinutes: 60,
        timeZone: 'UTC',
      },
    },
    {
      lines: [
        { lineId, unit: 'kg', quantity: 1000, confirmedDate: '1970-01-01' },
      ],
      deliveries,
      invoices: { facts: [], blocked: new Set() },
      reports: [],
      now: 100002,
    },
  );
}
async function setup(f: Fixture, quantity = 400) {
  f.run.effect.actionId = 'reviewDelivery';
  f.run.effect.targetId = 'line1';
  f.grant.run = structuredClone(f.run);
  const actor = {
    id: f.run.binding.actorId,
    locale: 'de-DE',
    get scope(): Actor['scope'] {
      throw Error('No live scope');
    },
    capabilities: { 'settings.manage': true },
  } satisfies Actor;
  const state = { now: 100002, report: await report(quantity) };
  f.grant.approvedRequestId = deliveryApprovalId(f.run, state.report);
  const port: DeliveryReviewPort = {
    current: async () => f.grant,
    now: () => state.now,
    review: async () => state.report,
  };
  return {
    state,
    port,
    service: () => manualDeliveryReview(f.database(), actor, f.run, port),
  };
}
function count(f: Fixture) {
  return f
    .q()
    .selectFrom('officeEditorLedger')
    .select('stream')
    .where('kind', '=', 'office-b-delivery-review')
    .execute();
}
async function duplicate(f: Fixture) {
  const base = { source: 'mail', accountId: 'a1', mandateId: 'm1' } as const;
  return captureOfficeBEvent(
    f.database(),
    {
      ...base,
      allowed: true,
      stopped: false,
      startAt: 100000,
      startSequence: 0,
      maxAgeMs: 1000,
      maxCatchUp: 10,
      maxChainDepth: 0,
    },
    {
      ...base,
      messageId: 'e1',
      direction: 'incoming',
      sequence: 1,
      occurredAt: 100000,
      origin: 'synthetic',
      chainDepth: 0,
    },
    132000,
  );
}

it('T08 resumes one outstanding quantity after restart and records one decision across duplicate events and lost replies', async () => {
  await using f = await fixture();
  const { service, state, port } = await setup(f);
  const first = await service().start();
  expect(first.status).toBe('waiting');
  if (first.status !== 'waiting') throw Error('Missing question');
  expect(first.question.reason).toContain('600 kg offen');
  const answer = {
    profileId: f.run.binding.profileId,
    subject: 'run',
    subjectId: f.run.runId,
    stepId: first.stepId,
    questionId: first.question.id,
    revision: first.question.revision,
    answerId: randomUUID(),
    optionIds: ['monitor'],
  };
  await f.restart();
  state.now += 32000;
  expect((await duplicate(f)).status).toBe('duplicate');
  expect(await service().start()).toEqual(first);
  await expect(
    service().answer({ ...answer, revision: 1 }),
  ).rejects.toMatchObject({ status: 403 });
  f.grant.approved = false;
  await expect(service().answer(answer)).rejects.toMatchObject({ status: 403 });
  f.grant.approved = true;
  f.grant.run.binding.rightsId = 'revoked';
  await expect(service().start()).rejects.toMatchObject({ status: 403 });
  f.grant.run = structuredClone(f.run);
  state.report = await report(400, '2');
  await expect(service().answer(answer)).rejects.toMatchObject({ status: 403 });
  state.report = await report(400);
  const read = port.review;
  port.review = async (q, run) => {
    if (
      await q
        .selectFrom('officeEditorLedger')
        .select('stream')
        .where('kind', '=', 'office-b-delivery-review')
        .executeTakeFirst()
    )
      f.grant.stops.mandate = true;
    return read(q, run);
  };
  await expect(service().answer(answer)).rejects.toMatchObject({ status: 403 });
  expect(await count(f)).toHaveLength(0);
  expect((await f.state())?.status).toBe('waiting');
  f.grant.stops.mandate = false;
  port.review = read;
  const [result, replay] = await Promise.all([
    service().answer(answer),
    service().answer(answer),
  ]);
  expect(result).toMatchObject({
    status: 'completed',
    decision: 'monitor',
    remaining: 600,
    unit: 'kg',
  });
  expect(replay).toEqual(result);
  await f.restart();
  expect((await duplicate(f)).status).toBe('duplicate');
  expect(await service().start()).toEqual(result);
  expect(await service().answer(answer)).toEqual(result);
  await expect(
    service().answer({ ...answer, optionIds: ['clarify'] }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await f.state())?.receipts).toHaveLength(1);
  expect(await count(f)).toHaveLength(1);
  f.grant.stops.account = true;
  await expect(service().inspect()).rejects.toMatchObject({ status: 403 });
  expect(f.remote.prepare('select * from receipts').all()).toHaveLength(0);
});

it('T08 recovers an abandoned reservation, skips questions for complete deliveries and fails closed on mixed units', async () => {
  await using f = await fixture();
  const { state, service } = await setup(f, 1000);
  state.report = await report(1000, '1', 'l');
  await expect(service().start()).rejects.toMatchObject({ status: 403 });
  expect(await f.state()).toBeUndefined();
  state.report = await report(1000);
  const lease = await f.step('click').reserve(f.grant.approvedRequestId);
  expect(lease).toBeTruthy();
  await f.restart();
  expect((await service().start()).status).toBe('running');
  state.now += 31000;
  const result = await service().start();
  expect(result).toMatchObject({
    status: 'completed',
    decision: 'complete',
    remaining: 0,
  });
  expect(await service().start()).toEqual(result);
  expect(await count(f)).toHaveLength(1);
});

it('T08 checks the persisted profile assignment before reading delivery details after restart', async () => {
  await using f = await fixture();
  const { service, port } = await setup(f);
  const first = await service().start();
  expect(first.status).toBe('waiting');
  await f
    .q()
    .updateTable('officeProfileBindings')
    .where('id', '=', f.run.binding.profileId)
    .set({ revision: 2 })
    .execute();
  await f.restart();
  let reads = 0;
  const read = port.review;
  port.review = (q, run) => {
    reads++;
    return read(q, run);
  };
  await expect(service().start()).rejects.toMatchObject({ status: 403 });
  await expect(service().inspect()).rejects.toMatchObject({ status: 403 });
  expect(reads).toBe(0);
  expect(await count(f)).toHaveLength(0);
  expect((await f.state())?.status).toBe('waiting');
});
