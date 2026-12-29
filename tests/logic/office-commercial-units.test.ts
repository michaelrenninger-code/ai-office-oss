import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  commercialReview,
  type CommercialOffer,
} from '../../server/providers/crm/office-commercial-review.js';
import {
  resolvePositionFacts,
  type PositionFact,
} from '../../server/providers/crm/office-beleg-position-facts.js';

const orderId = 'synthetic-order';
const lineId = 'synthetic-line';
const day = '2026-03-30';
const now = Date.parse('2026-04-03T11:00:00Z');
const selection = {
  orderId,
  policy: {
    invoiceDays: 2,
    deliveryToleranceDays: 1,
    reportStartDay: 1,
    reportEndDay: 5,
    reportFreshMinutes: 60,
    timeZone: 'UTC',
  },
};

function document(
  kind: PositionFact['kind'],
  documentId: string,
  raw: string,
  unit: string,
  prior?: { original: { version: string; digest: string } },
) {
  const values = [lineId, raw, unit, day];
  const text = values.join(' ');
  const digest = createHash('sha256').update(text).digest('hex');
  const version = prior ? '2' : '1';
  const cell = (column: number) => ({
    page: 1,
    line: 1,
    column,
    raw: values[column - 1],
  });
  const fact: PositionFact = {
    lineId,
    kind,
    documentId,
    quantity: Number(raw),
    unit,
    version,
    location: 'page 1',
    source: {
      orderId,
      digest,
      positionId: lineId,
      fields: { quantity: cell(2), unit: cell(3), day: cell(4) },
      ...(prior && {
        replaces: {
          documentId,
          version: prior.original.version,
          digest: prior.original.digest,
          positionId: lineId,
        },
      }),
    },
  };
  return {
    fact,
    original: {
      id: documentId,
      orderId,
      version,
      digest,
      messageId: documentId,
      mime: 'text/plain',
      base64: Buffer.from(text).toString('base64'),
    },
  };
}

async function review(
  unit: string,
  quantity: number,
  documents: ReturnType<typeof document>[],
  offers?: CommercialOffer[],
) {
  const line = { orderId, lineId, unit, quantity, confirmedDate: day };
  const facts = documents.map(({ fact }) => fact);
  const originals = documents.map(({ original }) => original);
  const resolve = (kind: PositionFact['kind']) =>
    resolvePositionFacts(
      facts,
      [line],
      originals,
      [kind],
      async ({ base64 }) => Buffer.from(base64, 'base64').toString('utf8'),
      kind,
    );
  return commercialReview(selection, {
    now,
    lines: [line],
    reports: [],
    deliveries: await resolve('Lieferung'),
    invoices: await resolve('Rechnung'),
    quotes: offers?.map((offer, index) => ({
      ...offer,
      documentId: 'quote-' + index,
      version: '1',
      validFrom: now,
      location: 'page 1',
    })),
  });
}

it('T04 combines exact kg and t partial quantities in either order unit and cites each original', async () => {
  const documents = [
    document('Lieferung', 'delivery-kg', '400.00', 'kg'),
    document('Lieferung', 'delivery-t', '0.6', 't'),
    document('Rechnung', 'invoice-t', '0.7', 't'),
    document('Rechnung', 'invoice-kg', '300', 'kg'),
  ];
  for (const [unit, quantity] of [
    ['t', 1],
    ['kg', 1000],
  ] as const) {
    const result = await review(unit, quantity, documents);
    expect(result.lines[0]).toMatchObject({
      unit,
      delivery: { delivered: quantity, open: 0, excess: 0 },
      invoice: { invoiced: quantity, open: 0, excess: 0, status: 'complete' },
    });
    expect(result.report.lines[0]).toMatchObject({
      complete: true,
      deliveries: [
        {
          documentId: 'delivery-kg',
          quantity: 400,
          unit: 'kg',
          quantityCell: { column: 2, raw: '400.00' },
          unitCell: { column: 3, raw: 'kg' },
        },
        { documentId: 'delivery-t', quantity: 0.6, unit: 't' },
      ],
      invoices: [
        { documentId: 'invoice-t', quantity: 0.7, unit: 't' },
        { documentId: 'invoice-kg', quantity: 300, unit: 'kg' },
      ],
    });
  }
});

it('T04 keeps the billionth-tonne remainder and does not double-count the original version', async () => {
  const prior = document('Lieferung', 'delivery', '999.999999', 'kg');
  const old = await review('t', 1, [prior]);
  expect(old.lines[0].delivery).toMatchObject({
    delivered: 0.999999999,
    open: 0.000000001,
    entries: [
      { version: '1', quantityCell: { raw: '999.999999' }, unit: 'kg' },
    ],
  });
  const replacement = document('Lieferung', 'delivery', '1.000', 't', prior);
  const current = await review('t', 1, [prior, replacement]);
  expect(current.lines[0].delivery).toMatchObject({
    delivered: 1,
    open: 0,
    excess: 0,
    entries: [{ version: '2', quantityCell: { raw: '1.000' }, unit: 't' }],
  });
});

it.each([
  { unit: 'm', part: 'mm', first: '100', second: '900' },
  { unit: 'l', part: 'ml', first: '100', second: '900' },
  { unit: 'h', part: 'min', first: '1', second: '59' },
])(
  'T04 sums supported $part parts before rendering in $unit',
  async ({ unit, part, first, second }) => {
    const result = await review(unit, 1, [
      document('Lieferung', 'partial-1', first, part),
      document('Lieferung', 'partial-2', second, part),
      document('Rechnung', 'invoice', '1', unit),
    ]);
    expect(result.lines[0]).toMatchObject({
      delivery: {
        delivered: 1,
        open: 0,
        entries: [
          { unit: part, quantityCell: { raw: first } },
          { unit: part, quantityCell: { raw: second } },
        ],
      },
      invoice: { invoiced: 1, open: 0, status: 'complete' },
    });
  },
);

it('T04 withholds a recurring decimal in the line unit', async () => {
  const result = await review('h', 1, [
    document('Lieferung', 'minute', '1', 'min'),
  ]);
  expect(result.lines[0]).toMatchObject({
    delivery: {
      delivered: null,
      open: null,
      excess: null,
      entries: [{ quantityCell: { raw: '1' }, unit: 'min' }],
    },
    invoice: { open: null, status: 'unverified' },
  });
});

it('T04 withholds a total the numeric result cannot serialize without losing a partial quantity', async () => {
  const result = await review('t', 9_000_000_001, [
    document('Lieferung', 'large', '9000000000', 't'),
    document('Lieferung', 'tiny', '0.000001', 'kg'),
  ]);
  expect(result.lines[0]).toMatchObject({
    delivery: { delivered: null, open: null, excess: null },
    invoice: { open: null, status: 'unverified' },
  });
});

it.each(['m', 'EUR'])(
  'T04 withholds an aggregate containing an incompatible %s entry',
  async (unit) => {
    const result = await review('kg', 1000, [
      document('Lieferung', 'known', '0.4', 't'),
      document('Lieferung', 'incompatible', '1', unit),
      document('Rechnung', 'invoice', '1', 't'),
    ]);
    expect(result.lines[0]).toMatchObject({
      delivery: { delivered: null, open: null, excess: null, entries: [] },
      invoice: { invoiced: 1000, open: null, status: 'unverified' },
    });
    expect(result.report.lines[0].complete).toBe(false);
  },
);

it('T04 declines currency comparisons without an explicit exchange basis', async () => {
  const offer: Omit<CommercialOffer, 'currency'> = {
    orderId,
    price: '10.05',
    basis: 1,
    unit: 'kg',
    priceBasis: 'net',
    conditions: [],
  };
  const result = await review(
    'kg',
    1000,
    [],
    [
      { ...offer, currency: 'EUR' },
      { ...offer, price: '9.85', currency: 'USD' },
    ],
  );
  expect(result.prices).toMatchObject({
    status: 'incomparable',
    selection: null,
  });
});

it('T04 compares compatible offer bases exactly while preserving the original terms', async () => {
  const offer: CommercialOffer = {
    orderId,
    price: '1.000001',
    basis: 1,
    currency: 'EUR',
    unit: 'kg',
    priceBasis: 'net',
    conditions: [],
  };
  const tonne = { ...offer, price: '1000.001', unit: 't' };
  expect((await review('kg', 1000, [], [offer, tonne])).prices).toMatchObject({
    status: 'tie',
    selection: null,
    offers: [
      { unit: 'kg', basis: 1, price: '1.000001' },
      { unit: 't', basis: 1, price: '1000.001' },
    ],
  });
  expect(
    (await review('kg', 1000, [], [tonne, { ...offer, price: '1' }])).prices,
  ).toMatchObject({ status: 'compared', selection: 'quote-1' });
  for (const conflicting of [
    { ...tonne, unit: 'm' },
    { ...tonne, currency: 'USD' },
    { ...tonne, priceBasis: 'gross' as const },
  ]) {
    expect(
      (await review('kg', 1000, [], [offer, conflicting])).prices,
    ).toMatchObject({ status: 'incomparable', selection: null });
  }
});

it('rejects fractional pieces on each cited row before totals, including invoices and cancellations', async () => {
  const halves = [
    document('Lieferung', 'one', '0.5', 'piece'),
    document('Lieferung', 'two', '1.5', 'piece'),
  ];
  expect((await review('piece', 2, halves)).lines[0].delivery.open).toBeNull();
  const whole = document('Lieferung', 'whole', '2.00', 'piece');
  expect((await review('piece', 2, [whole])).lines[0].delivery.open).toBe(0);
  expect(
    (await review('piece', 2.5, [whole])).lines[0].delivery.open,
  ).toBeNull();
  expect(
    (
      await review('piece', 2, [
        whole,
        document('Rechnung', 'invoice', '0.5', 'piece'),
      ])
    ).lines[0].invoice.open,
  ).toBeNull();
  const summary = commercialReview(selection, {
    now,
    lines: [
      {
        lineId,
        unit: 'piece',
        quantity: 2,
        confirmedDate: day,
        cancellation: { full: false, quantity: 0.5, at: now },
      },
    ],
    reports: [],
    deliveries: { facts: [], blocked: new Set() },
    invoices: { facts: [], blocked: new Set() },
  });
  expect(summary.lines[0].delivery.open).toBeNull();
});
