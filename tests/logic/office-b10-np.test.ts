// @vitest-environment node
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  evidenceView,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';
import { evidenceInput } from '../../server/providers/crm/office-beleg-service.js';
import { samplePdf } from './office-beleg-fixtures.js';
import { syntheticPurchase } from './office-b9-np-fixture.js';

const at = (value: string) => Date.parse(value);
const orderId = 'purchase-6137';
const policy = {
  invoiceDays: 7,
  deliveryToleranceDays: 3,
  reportStartDay: 1,
  reportEndDay: 3,
  reportFreshMinutes: 60,
  timeZone: 'Europe/Berlin',
};

function withDocumentDays(
  source: EvidenceSource,
  days: Record<string, string>,
) {
  for (const fact of source.facts ?? []) {
    const file = source.files.find(({ id }) => id === fact.documentId)!;
    const day = days[file.id];
    const reference = fact.source!;
    const bytes = samplePdf(
      [reference.positionId, fact.quantity, fact.unit, day].join(' '),
    );
    file.digest = createHash('sha256').update(bytes).digest('hex');
    file.base64 = bytes.toString('base64');
    reference.digest = file.digest;
    reference.fields.quantity.raw = String(fact.quantity);
    reference.fields.unit.raw = fact.unit;
    reference.fields.day = { page: 1, line: 1, column: 4, raw: day };
  }
}

function purchaseScenario(original: EvidenceSource) {
  const source = structuredClone(original);
  const [first, second, third] = source.lines;
  for (const line of source.lines) line.revision++;
  first.confirmedDate = '2026-04-27';
  second.confirmedDate = '2026-04-29';
  third.confirmedDate = '2026-04-20';
  third.commercial!.cancelled = true;
  third.commercial!.cancelledAt = at('2026-04-22T13:00:00Z');
  withDocumentDays(source, {
    'invoice-1': '2026-05-04',
    'slip-1': '2026-04-24',
    'slip-2': '2026-05-03',
    'slip-2-copy': '2026-05-03',
    'slip-3': '2026-04-21',
  });
  const receiptTimes = {
    'mail-invoice-1': '2026-05-04T15:00:00Z',
    'mail-truck-1': '2026-04-24T11:00:00Z',
    'mail-truck-2': '2026-05-03T11:00:00Z',
    'mail-truck-2-copy': '2026-05-03T11:03:00Z',
  } as Record<string, string>;
  for (const message of source.messages) {
    const received = receiptTimes[message.messageId];
    if (received) message.at = at(received);
  }
  source.commercialReports = [
    { orderId, period: '2026-04', generatedAt: at('2026-05-03T06:59:00Z') },
    { orderId, period: '2026-04', generatedAt: at('2026-05-06T12:59:00Z') },
  ];
  return source;
}

async function review(
  f: Awaited<ReturnType<typeof syntheticPurchase>>,
  date: string,
  config: Partial<
    NonNullable<Parameters<typeof evidenceView>[2]['commercial']>
  > = {},
) {
  const input = {
    action: 'view' as const,
    profileId: f.scope.profileId,
    relationshipId: f.scope.relationshipId,
    filter: {
      phrase: '',
      party: '',
      commercial: { orderId, policy, at: at(date), ...config },
    },
  };
  const validated = evidenceInput.parse(input);
  if (validated.action !== 'view') throw new Error('view expected');
  return evidenceView(f.query, f.scope, validated.filter);
}

it('B10-NP-01: checks calendar due dates, actual receipts, confirmed cancellation and prior-month freshness from SQLite evidence', async () => {
  await using f = await syntheticPurchase();
  await f.publish(purchaseScenario(f.source), 1);
  const before = await f.query
    .selectFrom('officeEvidenceEvents')
    .select('data')
    .execute();
  const morning = (await review(f, '2026-05-03T08:00:00Z')).commercial!;
  expect(morning.lines).toMatchObject([
    {
      lineId: '01',
      window: { from: '2026-04-24', until: '2026-04-30' },
      delivery: {
        delivered: 22,
        open: 0,
        entries: [{ timing: 'within', documentId: 'slip-1' }],
      },
      invoice: {
        dueDay: '2026-05-04',
        open: 22,
        invoiced: 0,
        status: 'open',
        entries: [],
      },
    },
    {
      lineId: '02',
      delivery: { delivered: 0, open: 22, entries: [] },
      invoice: { status: 'no-delivery' },
    },
    {
      lineId: '03',
      cancelled: true,
      cancelledQuantity: 16,
      delivery: { delivered: 6, open: 0 },
      invoice: { open: 6, status: 'overdue' },
    },
  ]);
  expect(morning.report).toMatchObject({
    from: '2026-04-01',
    until: '2026-04-30',
    inWindow: true,
    freshness: 'stale',
    lines: [
      {
        lineId: '01',
        confirmedInPeriod: true,
        deliveries: [{ documentId: 'slip-1' }],
        invoices: [],
      },
      { lineId: '02', confirmedInPeriod: true, deliveries: [], invoices: [] },
      { lineId: '03', deliveries: [{ documentId: 'slip-3' }] },
    ],
  });
  const exactFreshness = (await review(f, '2026-05-03T07:59:00Z')).commercial!;
  expect(exactFreshness.report.freshness).toBe('fresh');

  const due = (await review(f, '2026-05-06T14:00:00Z')).commercial!;
  expect(due.report).toMatchObject({ inWindow: false, freshness: 'stale' });
  expect(due.lines).toMatchObject([
    {
      lineId: '01',
      invoice: {
        open: 0,
        invoiced: 22,
        status: 'complete',
        entries: [{ timing: 'within' }],
      },
    },
    {
      lineId: '02',
      delivery: {
        delivered: 12,
        open: 10,
        entries: [{ timing: 'late', documentId: 'slip-2' }],
      },
      invoice: { dueDay: '2026-05-06', open: 12, status: 'due' },
    },
    { lineId: '03', cancelled: true, invoice: { open: 6, status: 'overdue' } },
  ]);
  expect(due.report.lines[1].deliveries).toEqual([]);
  const overdue = (await review(f, '2026-05-06T22:00:00Z')).commercial!;
  expect(overdue.lines[1].invoice.status).toBe('overdue');
  const effects = await f.query
    .selectFrom('officeEvidenceEvents')
    .select('data')
    .execute();
  expect(effects).toEqual(before);
}, 15_000);

it('B10-NP-02: another order context uses independent month/time/quantity limits and verified partial cancellation', async () => {
  await using f = await syntheticPurchase();
  const source = purchaseScenario(f.source);
  const differentOrder = 'workshop-repair-order';
  for (const line of source.lines) line.orderId = differentOrder;
  for (const file of source.files) file.orderId = differentOrder;
  for (const fact of source.facts ?? []) fact.source!.orderId = differentOrder;
  for (const report of source.commercialReports ?? [])
    report.orderId = differentOrder;
  source.rows = source.rows.map((row) =>
    row === orderId ? differentOrder : row,
  );
  source.lines[1].quantity = 125.5;
  source.lines[1].unit = 'm';
  source.lines[1].commercial!.cancelledAt = at('2026-05-04T11:00:00Z');
  source.lines[1].commercial!.cancelledQuantity = 15.25;
  for (const fact of source.facts ?? []) {
    if (fact.lineId === '02') {
      fact.unit = 'm';
      fact.quantity = 25.75;
    }
  }
  withDocumentDays(source, {
    'invoice-1': '2026-05-04',
    'slip-1': '2026-04-24',
    'slip-2': '2026-05-03',
    'slip-2-copy': '2026-05-03',
    'slip-3': '2026-04-21',
  });
  await f.publish(source, 1);
  const result = await review(f, '2026-05-06T22:00:00Z', {
    orderId: differentOrder,
    policy: {
      invoiceDays: 11,
      deliveryToleranceDays: 4,
      reportStartDay: 6,
      reportEndDay: 10,
      reportFreshMinutes: 600,
      timeZone: 'America/New_York',
    },
  });
  expect(result.commercial).toMatchObject({
    report: { inWindow: true, freshness: 'fresh' },
    lines: [
      {},
      {
        lineId: '02',
        unit: 'm',
        ordered: 125.5,
        cancelled: false,
        cancelledQuantity: 15.25,
        window: { from: '2026-04-25', until: '2026-05-03' },
        delivery: {
          delivered: 25.75,
          open: 84.5,
          entries: [{ timing: 'within' }],
        },
        invoice: { dueDay: '2026-05-10', open: 25.75, status: 'open' },
      },
      expect.objectContaining({ lineId: '03' }),
    ],
  });
}, 15_000);

it('B10-NP-03: offers honor edition validity, scope, pricing basis and conditions with no output under revocation', async () => {
  await using f = await syntheticPurchase();
  const source = purchaseScenario(f.source);
  source.editions[0].offer = {
    orderId,
    currency: 'EUR',
    price: '438.50',
    basis: 1,
    unit: 't',
    priceBasis: 'net',
    conditions: [],
  };
  source.editions[1].offer = {
    orderId,
    currency: 'EUR',
    price: '4322.50',
    basis: 10,
    unit: 't',
    priceBasis: 'net',
    conditions: [{ id: 'three-trucks', description: 'Abruf aller drei LKW' }],
  };
  await f.publish(source, 1);
  const quoteIds = ['offer-a', 'offer-b'];
  const date = '2026-04-29T12:00:00Z';
  const base = (await review(f, date, { quoteIds })).commercial!;
  expect(base.prices).toMatchObject({
    selection: 'offer-a',
    offers: [
      { documentId: 'offer-a', applies: true },
      { documentId: 'offer-b', applies: false, location: 'Seite 2' },
    ],
  });
  const conditional = (
    await review(f, date, { quoteIds, confirmedConditions: ['three-trucks'] })
  ).commercial!;
  expect(conditional.prices?.selection).toBe('offer-b');
  const expiry = (await review(f, '2026-04-30T09:00:00Z', { quoteIds }))
    .commercial!;
  expect(expiry.prices).toMatchObject({
    status: 'conditions-unconfirmed',
    selection: null,
    offers: [{ documentId: 'offer-b' }],
  });

  source.editions[1].offer!.priceBasis = 'gross';
  await f.publish(source, 2);
  const incomparable = (
    await review(f, date, { quoteIds, confirmedConditions: ['three-trucks'] })
  ).commercial!;
  expect(incomparable.prices).toMatchObject({
    status: 'incomparable',
    selection: null,
  });
  await f.publish({ ...source, readPrices: false }, 3);
  const revoked = await review(f, date, { quoteIds });
  expect(revoked.commercial).not.toHaveProperty('prices');
  expect(revoked.priceReviews).toEqual([]);
  const quoteDocument = await evidenceView(f.query, f.scope, {
    phrase: '',
    party: '',
    documentId: 'offer-b',
    at: at(date),
  });
  expect(quoteDocument.knowledge).toBeUndefined();
  expect(JSON.stringify(revoked)).not.toContain('4322.50');
  await f.publish(
    { ...source, rows: source.rows.filter((row) => row !== orderId) },
    4,
  );
  await expect(review(f, date, { quoteIds })).rejects.toMatchObject({
    status: 403,
  });
}, 15_000);

it('B10-NP-04: incorrect invoice day or a revoked original blocks that evidence without rewriting other positions', async () => {
  await using f = await syntheticPurchase();
  const source = purchaseScenario(f.source);
  source.facts!.find(
    ({ documentId }) => documentId === 'invoice-1',
  )!.source!.fields.day!.raw = '2026-05-02';
  await f.publish(source, 1);
  const date = '2026-05-06T14:00:00Z';
  const tampered = (await review(f, date)).commercial!;
  expect(tampered.lines[0]).toMatchObject({
    delivery: { delivered: 22, open: 0 },
    invoice: { invoiced: null, status: 'unverified', entries: [] },
  });
  expect(tampered.lines[1].invoice.status).toBe('due');
  await f.publish(
    {
      ...purchaseScenario(f.source),
      rows: source.rows.filter(
        (row) => !['slip-2', 'slip-2-copy'].includes(row),
      ),
    },
    2,
  );
  const revoked = (await review(f, date)).commercial!;
  expect(revoked.lines[1]).toMatchObject({
    delivery: { delivered: null, open: null, entries: [] },
    invoice: { open: null, status: 'unverified' },
  });
  expect(revoked.lines[0].invoice.status).toBe('complete');
}, 15_000);
