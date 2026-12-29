import { expect, it } from 'vitest';
import { officeReviewOutcomeText } from '../../client/locales/office-review-outcome.js';
import { readOutcome } from '../../client/pages/settings/office-business-outcome-values.js';
import { calloffMailDocument } from '../../server/providers/crm/office-original-mail-calloff.js';
import { calloffCheck } from '../../server/providers/crm/office-commercial-checks.js';
import { calloffInput } from './helpers/coding06-cases.js';

function example(orderId = 'purchase-01', unit = 'kg', invoiceDays = 7) {
  const receipt = (id: string, original: string, kind = 'Lieferung') => ({
    id,
    version: 'v1',
    kind,
    original,
    received: '2026-11-12T10:00:00Z',
  });
  const first = receipt('slip-1', '01 20000 ' + unit + ' 2026-11-12');
  return {
    orderId,
    at: '2026-11-17T10:00:00Z',
    policy: { ...calloffInput.policy, invoiceDays },
    lines: ['01', '02', '03'].map((lineId, i) => ({
      lineId,
      quantity: 20000,
      unit,
      confirmedDate: '2026-11-' + (12 + i * 2),
    })),
    documents: [
      first,
      { ...first, id: 'slip-1-copy' },
      receipt('slip-2', '02 3000 ' + unit + ' 2026-11-12'),
      receipt('invoice-1', '01 6000 ' + unit + ' 2026-11-12', 'Rechnung'),
    ],
  };
}

it('T03 T07 T09 isolates a partial cancellation from the invoiced and untouched calloffs', async () => {
  const base = example();
  const review = await calloffCheck(base);
  expect(review?.values.positions).toMatchObject([
    { received: 20000, open: 0, unbilled: 14000 },
    { received: 3000, open: 17000, unbilled: 3000 },
    { received: 0, open: 20000, unbilled: 0 },
  ]);
  const amended = {
    ...base,
    lines: base.lines.map((l, i) =>
      i === 1
        ? {
            ...l,
            cancellation: {
              ref: 'cancel-2',
              quantity: 5000,
              at: '2026-11-17T09:00:00Z',
            },
          }
        : l,
    ),
  };
  const corrected = await calloffCheck(amended);
  expect(corrected?.values.positions[1]).toMatchObject({
    received: 3000,
    cancelled: 5000,
    orderRemainder: 15000,
    unbilled: 3000,
    open: 12000,
  });
  for (const i of [0, 2])
    expect(corrected?.values.positions[i]).toEqual(review?.values.positions[i]);
  expect(
    await calloffCheck({ ...amended, at: '2026-11-17T08:59:59Z' }),
  ).toEqual(review);
  expect(
    await calloffCheck({
      ...base,
      documents: [...base.documents, ...base.documents],
    }),
  ).toEqual(review);
});

it.each([
  ['2026-11-16T22:59:59Z', 'open', 'Offen', false],
  ['2026-11-16T23:00:00Z', 'open', 'Bald fällig', true],
  ['2026-11-18T23:00:00Z', 'due', 'Fällig', true],
  ['2026-11-19T22:59:59Z', 'due', 'Fällig', true],
  ['2026-11-19T23:00:00Z', 'overdue', 'Überfällig', false],
] as const)(
  'T10 uses the confirmed day and local Berlin cutoff at %s',
  async (at, status, label, soon) => {
    const report = await calloffCheck({ ...example(), at });
    if (!report) throw Error('Missing calloff result');
    const first = report.values.positions[0];
    expect(first).toMatchObject({
      invoiceStatus: status,
      invoiceDueDay: '2026-11-19',
      unbilled: 14000,
    });
    expect(Boolean(first.invoiceDueSoon)).toBe(soon);
    const outcome = readOutcome(
      'np-calloff',
      report.branch,
      JSON.stringify(report.values),
      'de-DE',
      officeReviewOutcomeText('de-DE').field,
    );
    expect(outcome?.outstanding?.find((x) => x.id === '01')?.status).toBe(
      label,
    );
    expect(outcome?.groups?.[0].rows[0]).toContainEqual([
      'invoiceStatus',
      label,
    ]);
  },
);

it('T10 T23 recalculates after confirmation changes and reuses the mechanism for another order unit and policy', async () => {
  const next = example('cables', 'm', 11);
  const check = async (confirmedDate: string | null) =>
    (
      await calloffCheck({
        ...next,
        lines: [{ ...next.lines[0], confirmedDate }, ...next.lines.slice(1)],
      })
    )?.values.positions[0];
  expect(await check('2026-11-12')).toMatchObject({
    invoiceDueDay: '2026-11-23',
    invoiceStatus: 'open',
    unbilled: 14000,
  });
  expect(await check('2026-11-08')).toMatchObject({
    invoiceDueDay: '2026-11-19',
    invoiceDueSoon: true,
    unbilled: 14000,
  });
  expect(await check(null)).toMatchObject({
    invoiceDueDay: null,
    invoiceStatus: 'missing-confirmation',
  });
  expect(
    await calloffCheck({
      ...next,
      policy: { ...next.policy, invoiceDays: undefined },
    }),
  ).toBeUndefined();
});

it('T09 distinguishes the order remainder from the unbilled delivery balance', async () => {
  const base = example();
  const delivery = { ...base.documents[0], original: '01 8000 kg 2026-11-12' };
  const partial = await calloffCheck({
    ...base,
    documents: [delivery, base.documents[3]],
  });
  expect(partial?.values.positions[0]).toMatchObject({
    received: 8000,
    open: 12000,
    unbilled: 2000,
    orderRemainder: 14000,
  });
});

it.each([
  'Gutschrift',
  'Credit memo',
  'Stornorechnung',
  'Sammelrechnung',
  'Rechnung\nPositionen:\n01 2000 kg 2026-11-12\n02 1000 kg 2026-11-12',
])(
  'T09 does not silently allocate an ambiguous invoice or unlinked correction (%s)',
  (kind) => {
    expect(
      calloffMailDocument('Bestellnummer: O1\nBelegart: ' + kind, 'client', {
        id: 'doc',
        version: 'v1',
        received: '2026-11-12T12:00:00Z',
      }),
    ).toEqual({ status: 'incomplete', orderId: 'O1' });
  },
);
