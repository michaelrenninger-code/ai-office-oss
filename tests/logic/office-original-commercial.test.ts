import { potentialChoices } from '../../server/providers/crm/office-originals.js';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import { commercialOriginals } from '../../server/providers/crm/office-original-commercial.js';
import type { OriginalCandidate } from '../../server/providers/crm/office-original-contract.js';
import { practiceCases } from './helpers/coding06-cases.js';
const companyId = randomUUID();
function record(
  fields: Record<string, unknown>,
  kind: OriginalCandidate['kind'] = 'crm',
): OriginalCandidate {
  const id = randomUUID();
  return {
    kind,
    id,
    label: 'Synthetic',
    version: '1',
    refs: [id],
    fields: { companyId, orderId: 'local', ...fields },
  };
}
it.each(['np-calloff', 'np-batch', 'np-antwort'] as const)(
  'binds %s by company and order, collapses exact copies and refuses conflicting editions',
  async (id) => {
    const fixture = practiceCases[id];
    const field = id === 'np-antwort' ? 'offers' : 'documents';
    const source = fixture.source as Record<string, unknown>;
    const entries = source[field] as { id: string; version: string }[];
    const target = record({ ...source, [field]: undefined });
    const rows = entries.map((item) =>
      record({ orderId: target.fields.orderId, [field]: [item] }, 'document'),
    );
    const other = record(
      { ...rows[0].fields, companyId: randomUUID() },
      'document',
    );
    const join = (items: OriginalCandidate[]) =>
      commercialOriginals(id, [target], items);
    expect(join([other])).toEqual([]);
    const [bound] = join([...rows, other, rows[0]]);
    expect(bound.refs).not.toContain(other.id);
    const finding = await reviewEvidence(
      { id, version: 1 },
      JSON.stringify(bound.fields),
      true,
    );
    expect(finding?.review.branch).toBe(fixture.branch);
    expect(JSON.parse(finding!.review.result)).toMatchObject(fixture.expected);
    const conflict = record(
      {
        ...rows[0].fields,
        [field]: [
          { ...entries[0], version: entries[0].version, reference: 'other' },
        ],
      },
      'document',
    );
    expect(() => join([...rows, conflict])).toThrow('conflict');
    const mail = { accountId: 'A', messageId: 'M' };
    const tagged = [{ ...rows[0], mail }, ...rows.slice(1)];
    const attached = { ...mail, attachmentId: 'file-1', excerpt: 'one' };
    const first = { ...rows[0], mail: attached };
    const second = {
      ...rows[0],
      id: randomUUID(),
      refs: ['copy'],
      mail: { ...mail, attachmentId: 'file-2', excerpt: 'two' },
    };
    expect(commercialOriginals(id, [target], [first], mail)[0].mail).toEqual(
      attached,
    );
    for (const sources of [
      [first, second],
      [second, first],
    ]) {
      const [combined] = commercialOriginals(id, [target], sources, mail);
      expect(combined.mail).toEqual(mail);
      expect(combined.context).toEqual({ entity: 'companies', id: companyId });
      expect(combined.refs).toEqual(
        expect.arrayContaining(
          id === 'np-batch' ? [mail.messageId] : [first.id, 'copy'],
        ),
      );
      expect(combined.fields[field]).toHaveLength(1);
    }
    expect(
      commercialOriginals(id, [target], tagged, { ...mail, accountId: 'B' }),
    ).toEqual([]);
    expect(commercialOriginals(id, [target], tagged, mail)[0].fields).toEqual(
      bound.fields,
    );
  },
);
it('makes a missing exact batch explicit without accepting an unverified manual match', async () => {
  const source = JSON.stringify({
    ...practiceCases['np-batch'].source,
    batch: 'C300',
  });
  const binding = { id: 'np-batch', version: 1 } as const;
  expect(await reviewEvidence(binding, source)).toBeUndefined();
  const result = await reviewEvidence(binding, source, true);
  expect(result?.review.branch).toBe('clarification');
  expect(JSON.parse(result!.review.result)).toMatchObject({
    missing: true,
    matches: [],
  });
});
it('limits certificate details and row references to the requested article and position', () => {
  const target = record({ position: 2, article: 'A9', batch: 'C3' });
  const other = {
    position: 1,
    article: 'other',
    batch: 'private',
    location: 'page1',
    reference: 'unrelated',
  };
  const candidate = record({
    documents: [
      {
        id: 'D',
        version: '1',
        reference: 'D1',
        rows: [
          other,
          {
            ...other,
            position: 2,
            article: 'A9',
            batch: 'C3',
            reference: 'match',
          },
        ],
      },
    ],
  });
  const [out] = commercialOriginals('np-batch', [target], [candidate]);
  expect(out.refs).toContain('match');
  expect(JSON.stringify(out)).not.toMatch(/unrelated|private/u);
});
it.each([{ currency: 'USD' }, { unit: 'm' }, { priceBasis: 'gross' }])(
  'checks commercial terms against the authoritative order %o',
  async (patch) => {
    const binding = { id: 'np-antwort', version: 1 } as const;
    const source = JSON.stringify({
      ...practiceCases['np-antwort'].source,
      comparison: { currency: 'EUR', unit: 't', priceBasis: 'net', ...patch },
    });
    expect(await reviewEvidence(binding, source)).toBeUndefined();
    const result = await reviewEvidence(binding, source, true);
    expect(result?.review.branch).toBe('incomparable');
    expect(JSON.parse(result!.review.result)).toMatchObject({
      internalSelection: null,
      customerDraft: null,
    });
  },
);

it('isolates certificate editions by delivery before matching a repeated position', async () => {
  const first = record({
    deliveryNumber: 'L1',
    deliveryRequired: true,
    position: 2,
    article: 'A9',
    batch: 'C3',
  });
  const other = record({ ...first.fields, deliveryNumber: 'L10' });
  const cert = (deliveryNumber?: string) =>
    record(
      {
        documents: [
          {
            id: 'D',
            version: '1',
            reference: 'D1',
            deliveryNumber,
            rows: [
              {
                position: 2,
                article: 'A9',
                batch: 'C3',
                location: 'page 1',
                reference: 'row1',
              },
            ],
          },
        ],
      },
      'document',
    );
  const join = (rows: OriginalCandidate[]) =>
    commercialOriginals('np-batch', [first, other], rows);
  expect(join([cert()])).toEqual([]);
  expect(join([cert('L100')])).toEqual([]);
  const [bound] = join([cert('L1')]);
  expect(bound.id).toBe(first.id);
  expect(JSON.stringify(bound.fields)).not.toContain('delivery');
  expect(
    (
      await reviewEvidence(
        { id: 'np-batch', version: 1 },
        JSON.stringify(bound.fields),
        true,
      )
    )?.review.branch,
  ).toBe('match');
  expect(join([cert('L1'), cert('L10')])).toHaveLength(2);
});
it.each(['industry', 'part-class'])(
  'keeps unresolved %s evidence local to the business and dimension',
  (field) => {
    const claims = ['industry', 'part-class', 'contact'].map((field) => ({
      field,
    }));
    const customer = record({ claims });
    const other = record({ companyId: randomUUID(), claims });
    const notice = record({ unresolvedPotential: [field] }, 'document');
    const [open, unchanged] = potentialChoices([customer, other], [notice]);
    expect(open.fields.claims).toEqual(claims.filter((c) => c.field !== field));
    expect(open.refs).toContain(notice.id);
    expect(unchanged).toEqual(other);
  },
);
