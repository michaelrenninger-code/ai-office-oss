import { describe, expect, it } from 'vitest';

import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import type { CheckId } from '../../server/providers/crm/office-check-contract.js';
import {
  calloffInput,
  newAccount,
  practiceCases,
  priceInput,
} from './helpers/coding06-cases.js';

async function finding(id: CheckId, source: object) {
  const result = await reviewEvidence(
    { id, version: 1 },
    JSON.stringify(source),
  );
  if (!result) return;
  return {
    ...result.review,
    values: JSON.parse(result.review.result) as unknown,
    text: result.text,
  };
}

describe('business findings and original references', () => {
  it('states both campaign stop reasons and retains an unrelated review need', async () => {
    const report = await finding('akquise-ruecklauf', {
      ...newAccount,
      replies: [
        { ...newAccount, messageId: 'M1', confirmed: true, kind: 'optOut' },
        { ...newAccount, messageId: 'M2', confirmed: false, kind: 'ambiguous' },
        {
          ...newAccount,
          messageId: 'M3',
          confirmed: true,
          kind: 'permanentFailure',
        },
      ],
    });
    expect(report).toMatchObject({
      branch: 'blocked',
      references: ['M1', 'M2', 'M3'],
      values: {
        steps: [
          { state: 'blocked', count: 1 },
          { state: 'blocked', count: 1 },
          { state: 'blocked', count: 2 },
        ],
      },
    });
    expect(report?.text).toContain('Bestätigter Widerspruch');
    expect(report?.text).toContain('Bestätigte dauerhafte Unzustellbarkeit');
    expect(report?.text).toContain('Offene Antworten');
  });

  it.each([
    ['2026-05-05T14:00:00Z', 'open', 'noch nicht fällig'],
    ['2026-05-05T22:00:00Z', 'due', 'fällig am'],
    ['2026-05-06T22:00:00Z', 'overdue', 'überfällig'],
  ])(
    'keeps fully delivered but unbilled quantities open at %s',
    async (at, invoiceStatus, message) => {
      const report = await finding('np-calloff', {
        ...calloffInput,
        at,
        lines: [calloffInput.lines[0]],
        documents: [calloffInput.documents[0]],
      });
      expect(report).toMatchObject({
        branch: 'open',
        references: [calloffInput.orderId, 'slip-1'],
        values: {
          positions: [
            {
              open: 0,
              unbilled: 22,
              invoiceStatus,
              invoiceDueDay: '2026-05-06',
            },
          ],
        },
      });
      expect(report?.text).toContain(message);
    },
  );

  it('keeps included quantity evidence distinct from future rows and cites unit conflicts', async () => {
    const onlyFirstLine = {
      ...calloffInput,
      lines: [calloffInput.lines[0]],
      documents: [calloffInput.documents[0], calloffInput.documents[4]],
    };
    const future = {
      ...calloffInput.documents[0],
      id: 'later',
      original: '01 16000 kg 2026-05-07',
    };
    const accepted = await finding('np-calloff', {
      ...onlyFirstLine,
      documents: [...onlyFirstLine.documents, future],
    });
    expect(accepted).toMatchObject({
      branch: 'complete',
      references: [calloffInput.orderId, 'slip-1', 'invoice-1'],
    });
    const conflict = await finding('np-calloff', {
      ...onlyFirstLine,
      documents: [
        ...onlyFirstLine.documents,
        { ...future, original: '01 16000 kg 2026-05-06' },
      ],
    });
    expect(conflict).toMatchObject({
      branch: 'clarification',
      references: [calloffInput.orderId, 'slip-1', 'invoice-1', 'later'],
      values: { positions: [{ received: null }] },
    });
  });

  it('compares contradictory copies of a call-off document before applying the receipt cutoff', async () => {
    const source = calloffInput.documents[0];
    await expect(
      finding('np-calloff', {
        ...calloffInput,
        documents: [
          ...calloffInput.documents,
          { ...source, received: '2026-05-07T01:00:00Z' },
        ],
      }),
    ).resolves.toBeUndefined();
  });

  it('shows both a known timing conflict and an unknown onward drive', async () => {
    const source = practiceCases['np-visit-change'].source as {
      tour: { end: object; reference: string; location: string };
    };
    const report = await finding('np-visit-change', {
      ...source,
      tour: { ...source.tour, location: 'C' },
    });
    expect(report).toMatchObject({
      branch: 'clarification',
      values: {
        missingMinutes: 25,
        missingTravel: [{ from: 'B', to: 'C' }],
        alternatives: [],
      },
    });
    expect(report?.text).toContain('fehlen 25 Minuten');
    expect(report?.text).toContain('B → C');
  });

  it('requires an independent excerpt for a wish and a documented row location distinct from the document', async () => {
    const visit = practiceCases['np-visit-change'].source as {
      confirmed: { reference: string };
      requested: object;
    };
    await expect(
      finding('np-visit-change', {
        ...visit,
        requested: { ...visit.requested, reference: visit.confirmed.reference },
      }),
    ).resolves.toBeUndefined();
    const batch = practiceCases['np-batch'].source as {
      documents: Array<{ reference: string; rows: object[] }>;
    };
    const [document, other] = batch.documents;
    await expect(
      finding('np-batch', {
        ...batch,
        documents: [
          {
            ...document,
            rows: [{ ...document.rows[0], reference: other.reference }],
          },
          other,
        ],
      }),
    ).resolves.toBeUndefined();
  });

  it('shows the original price basis when an exact unit price cannot be displayed', async () => {
    const {
      offers: [original],
    } = priceInput;
    const report = await finding('np-antwort', {
      ...priceInput,
      offers: [
        { ...original, offer: { ...original.offer, price: '1.00', basis: 3 } },
      ],
    });
    expect(report).toMatchObject({
      branch: 'compared',
      references: [priceInput.orderId, original.id],
      values: {
        internalSelection: original.id,
        perUnit: null,
        basis: { price: '1.00', quantity: 3, currency: 'EUR', unit: 't' },
        customerDraft: null,
      },
    });
    expect(report?.text).toContain('1,00 EUR je 3 t');
  });

  it('explains why offers in differing currencies cannot produce a price', async () => {
    const [first, second] = priceInput.offers;
    const report = await finding('np-antwort', {
      ...priceInput,
      conditions: ['three-trucks'],
      offers: [
        first,
        { ...second, offer: { ...second.offer, currency: 'USD' } },
      ],
    });
    expect(report).toMatchObject({
      branch: 'incomparable',
      references: [priceInput.orderId, first.id, second.id],
      values: {
        internalSelection: null,
        perUnit: null,
        basis: null,
        customerDraft: null,
      },
    });
    expect(report?.text).toContain('Währung');
  });
});

it('asks for both the original and the version when a charge matches two distinct documents', async () => {
  const batch = practiceCases['np-batch'].source as {
    documents: Array<{
      id: string;
      version: string;
      reference: string;
      rows: Array<{ reference: string }>;
    }>;
  };
  const [first, second] = batch.documents;
  const report = await finding('np-batch', {
    ...batch,
    documents: [
      first,
      {
        ...second,
        rows: [{ ...first.rows[0], reference: second.rows[0].reference }],
      },
    ],
  });
  expect(report).toMatchObject({
    branch: 'clarification',
    references: [
      first.reference,
      first.rows[0].reference,
      second.reference,
      second.rows[0].reference,
    ],
    values: { matches: [{ documentId: first.id }, { documentId: second.id }] },
  });
  expect(report?.text).toContain('Welches Dokument in welcher Fassung');
});
