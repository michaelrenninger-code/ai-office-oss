import { expect, it } from 'vitest';
import {
  evidenceView,
  sourceGrant,
} from '../../server/providers/crm/office-beleg-target.js';
import { caseReport } from '../../server/providers/crm/office-fall-view.js';
import { syntheticPurchase } from './office-b9-np-fixture.js';

it('B9-NP-01: binds the 66 t original by position, ignores the resend, and rereads only the approved wish change', async () => {
  await using f = await syntheticPurchase();
  const { d } = await sourceGrant(f.query, f.scope);
  expect(
    d.evidence.map(({ lineNumber, quantity, unit, documentId, location }) => ({
      lineNumber,
      quantity,
      unit,
      documentId,
      location,
    })),
  ).toEqual([
    {
      lineNumber: '03',
      quantity: 22,
      unit: 't',
      documentId: 'original',
      location: 'Seite 1, Zeile 1, Spalte 7',
    },
    {
      lineNumber: '01',
      quantity: 22,
      unit: 't',
      documentId: 'original',
      location: 'Seite 2, Zeile 1, Spalte 7',
    },
    {
      lineNumber: '02',
      quantity: 22,
      unit: 't',
      documentId: 'original',
      location: 'Seite 3, Zeile 1, Spalte 7',
    },
  ]);
  const plans = (await f.plans()).filter(
    ({ operation }) => operation === 'field',
  );
  expect(plans.map(({ targetId, payload }) => [targetId, payload])).toEqual([
    [
      '01',
      expect.objectContaining({
        target: {
          fieldId: 'wish',
          rowId: '01',
          tableId: 'purchase-lines',
          value: '2026-04-06',
        },
      }),
    ],
    [
      '02',
      expect.objectContaining({
        target: {
          fieldId: 'wish',
          rowId: '02',
          tableId: 'purchase-lines',
          value: '2026-04-13',
        },
      }),
    ],
    [
      '03',
      expect.objectContaining({
        target: {
          fieldId: 'wish',
          rowId: '03',
          tableId: 'purchase-lines',
          value: '2026-04-20',
        },
      }),
    ],
  ]);
  const plan = plans[1];
  expect(await f.commit(plan)).toEqual(expect.any(String));
  expect(await f.commit(plan)).toBeUndefined();
  const view = await f.view();
  expect(view.rows.map(({ lineId, values }) => [lineId, values])).toEqual([
    ['01', { wish: null, confirmed: '2026-04-07' }],
    ['02', { wish: '2026-04-13', confirmed: '2026-04-15' }],
    ['03', { wish: null, confirmed: '2026-04-22' }],
  ]);
  expect(view.changes).toEqual([
    {
      lineId: '02',
      fieldId: 'wish',
      before: null,
      after: '2026-04-13',
      at: expect.any(Number),
    },
  ]);
  const changes = await f.query
    .selectFrom('officeEvidenceEvents')
    .select('data')
    .execute();
  expect(changes).toHaveLength(1);
  expect(JSON.parse(String(changes[0].data))).toMatchObject({
    change: {
      fieldId: 'wish',
      source: {
        documentId: 'original',
        messageId: 'mail-po',
        digest: f.original.digest,
        version: 'v1',
        location: 'Seite 3, Zeile 1, Spalte 7',
      },
    },
  });
  await expect(
    evidenceView(
      f.query,
      { ...f.scope, tenantId: 'another-mandate' },
      { phrase: '', party: '' },
    ),
  ).rejects.toMatchObject({ status: 403 });
  await f.publish({ ...f.source, fields: ['confirmed', 'Menge'] }, 1);
  expect(await f.commit(plans[0])).toBeUndefined();
  const restricted = await f.view();
  expect(restricted.rows[1].values).toEqual({ confirmed: '2026-04-15' });
  expect(restricted.changes).toEqual([]);
  expect(restricted.facts).toEqual([]);
  expect(restricted.balances).toEqual([]);
}, 15_000);

it('B9-NP-02: reads distinct delivery and invoice facts, and requires provider state before suppressing a cancelled position', async () => {
  await using f = await syntheticPurchase();
  const prior = await f.view('Bitte Position 03 stornieren');
  expect(prior.mail.hits).toEqual([
    { messageId: 'mail-request', revision: 1, offset: 0 },
  ]);
  expect(
    prior.facts.map(({ kind, lineId, quantity, documentId, messageId }) => [
      kind,
      lineId,
      quantity,
      documentId,
      messageId,
    ]),
  ).toEqual([
    ['Rechnung', '01', 22, 'invoice-1', 'mail-invoice-1'],
    ['Lieferung', '01', 22, 'slip-1', 'mail-truck-1'],
    ['Lieferung', '02', 12, 'slip-2', 'mail-truck-2'],
    ['Lieferung', '03', 6, 'slip-3', 'mail-truck-3'],
  ]);
  expect(prior.balances).toEqual([
    { lineId: '01', unit: 't', open: 0, excess: 0 },
    { lineId: '02', unit: 't', open: 10, excess: 0 },
    { lineId: '03', unit: 't', open: 16, excess: 0 },
  ]);
  const lines = structuredClone(f.source.lines);
  lines[0].confirmedDate = '2026-04-08';
  lines[0].revision = 2;
  lines[2].commercial!.cancelled = true;
  lines[2].revision = 2;
  await f.publish({ ...f.source, lines }, 1);
  const updated = await f.view();
  expect(updated.rows[0].values).toEqual({
    wish: null,
    confirmed: '2026-04-08',
  });
  expect(updated.changes).toEqual([
    {
      lineId: '01',
      fieldId: 'confirmed',
      before: '2026-04-07',
      after: '2026-04-08',
      at: expect.any(Number),
    },
  ]);
  expect(updated.balances.find(({ lineId }) => lineId === '03')).toEqual({
    lineId: '03',
    unit: 't',
    open: null,
    excess: null,
  });
  expect(
    updated.facts.some(
      ({ lineId, documentId }) => lineId === '03' && documentId === 'slip-3',
    ),
  ).toBe(true);
  expect(await f.plans()).toEqual([
    expect.objectContaining({ operation: 'field', targetId: '01' }),
    expect.objectContaining({ operation: 'field', targetId: '02' }),
    expect.objectContaining({
      operation: 'task',
      payload: expect.objectContaining({ messageId: 'mail-request' }),
    }),
  ]);
}, 15_000);

it('B9-NP-03: reads approved price sources only within their individual validity periods', async () => {
  await using f = await syntheticPurchase();
  const at = (date: string) => Date.parse(date + 'T09:00:00Z');
  expect(
    (await f.view('', 'offer-a', at('2026-04-19'))).knowledge,
  ).toBeUndefined();
  expect((await f.view('', 'offer-a', at('2026-04-20'))).knowledge).toEqual({
    documentId: 'offer-a',
    version: 'a1',
    location: 'Seite 1',
    text: '66 t zu 438,50 EUR/t, Abnahme in drei Abrufen',
  });
  expect((await f.view('', 'offer-b', at('2026-04-29'))).knowledge).toEqual({
    documentId: 'offer-b',
    version: 'b1',
    location: 'Seite 2',
    text: '66 t zu 432,25 EUR/t, nur bei Abruf aller drei LKW',
  });
  expect(
    (await f.view('', 'offer-a', at('2026-04-30'))).knowledge,
  ).toBeUndefined();
  expect(
    (await f.view('', 'offer-b', at('2026-04-30'))).knowledge,
  ).toBeDefined();
  expect(
    (await f.view('', 'offer-b', at('2026-05-04'))).knowledge,
  ).toBeUndefined();
  await f.publish(
    { ...f.source, rows: f.source.rows.filter((row) => row !== 'offer-b') },
    1,
  );
  expect(
    (await f.view('', 'offer-b', at('2026-04-29'))).knowledge,
  ).toBeUndefined();
}, 15_000);

it('B9-NP-04: invoice-based reporting requires explicit position selection for an April purchase', () => {
  const cutoff = '2026-04-30';
  const now = Date.parse('2026-05-01');
  const scope = {
    profile: 'synthetic-profile',
    account: 'synthetic-account',
    subject: 'purchase-6137',
    purpose: 'Synthetische Beschaffung',
  };
  const selection = {
    ...scope,
    from: '2026-04-01',
    cutoff,
    period: '2026-04',
    scenario: 'actual',
    order: scope.subject,
  };
  const rows = [
    { id: 'slip-3', line: '03', quantity: 6, day: '2026-04-21' },
    { id: 'slip-1', line: '01', quantity: 22, day: '2026-04-06' },
    { id: 'slip-2', line: '02', quantity: 12, day: '2026-04-14' },
    { id: 'invoice-1', line: '01', quantity: 22, day: '2026-04-08' },
    { id: 'outside', line: '02', quantity: 10, day: '2026-05-01' },
  ].map(({ id, line, quantity, day }) => ({
    ...scope,
    id,
    day,
    version: 'v1',
    source: 'original',
    section: 'Seite 1',
    type: id === 'invoice-1' ? 'Rechnung' : 'Lieferung',
    expires: Date.parse('2027-01-01'),
    required: [],
    hint: undefined,
    // The existing source projects unpriced documents as generic position records.
    position: {
      order: scope.subject,
      line,
      ordered: 22,
      quantity,
      unit: 't',
      document: id,
    },
    finance:
      id === 'invoice-1'
        ? {
            currency: 'EUR',
            priceBasis: 'net',
            scenario: 'actual',
            minor: 964700,
            kind: 'invoice' as const,
            assigned: '1' as const,
            truck: 'truck-1',
            period: '2026-04',
            from: '2026-04-01',
            until: cutoff,
            reference: 'R1',
          }
        : undefined,
  }));
  expect(() => caseReport(rows, selection, now)).toThrow('Position wählen');
  const position = caseReport(rows, { ...selection, line: '02' }, now);
  expect(position.history.map(({ id }) => id)).toEqual([
    'slip-1',
    'invoice-1',
    'slip-2',
    'slip-3',
  ]);
  expect(position.totals).toEqual({
    billed: 12,
    open: 10,
    excess: 0,
    sources: ['slip-2'],
  });
  expect(position.summary).toMatchObject({
    quantity: 22,
    deliveries: 1,
    total: 964700,
  });
});

it('B9-NP-05: a conflicting quantity on a repeated original blocks only the disputed position', async () => {
  await using f = await syntheticPurchase();
  const facts = f.source.facts!.map((fact) =>
    fact.documentId === 'slip-2-copy' ? { ...fact, quantity: 13 } : fact,
  );
  await f.publish({ ...f.source, facts }, 1);
  const view = await f.view();
  expect(view.balances).toEqual([
    { lineId: '01', unit: 't', open: 0, excess: 0 },
    { lineId: '02', unit: 't', open: null, excess: null },
    { lineId: '03', unit: 't', open: 16, excess: 0 },
  ]);
  expect(view.facts.filter(({ lineId }) => lineId === '02')).toEqual([]);

  const reassigned = f.source.facts!.map((fact) =>
    fact.documentId === 'slip-2-copy' ? { ...fact, lineId: '03' } : fact,
  );
  await f.publish({ ...f.source, facts: reassigned }, 2);
  const disputed = await f.view();
  expect(disputed.balances).toEqual([
    { lineId: '01', unit: 't', open: 0, excess: 0 },
    { lineId: '02', unit: 't', open: null, excess: null },
    { lineId: '03', unit: 't', open: null, excess: null },
  ]);
  expect(disputed.facts.map(({ lineId }) => lineId)).toEqual(['01', '01']);

  // Legacy document-level assignments lack cell citations. Two differing
  // quantities for the same bytes and location must still require review.
  const legacyFacts = f.source.facts!.map((fact) => {
    if (fact.lineId !== '02') return fact;
    const { source: _positionCitation, ...legacy } = fact;
    return {
      ...legacy,
      quantity: legacy.documentId === 'slip-2-copy' ? 13 : 12,
    };
  });
  await f.publish({ ...f.source, facts: legacyFacts }, 3);
  const legacy = await f.view();
  expect(legacy.balances).toEqual(view.balances);
  expect(legacy.facts.filter(({ lineId }) => lineId === '02')).toEqual([]);
}, 15_000);
