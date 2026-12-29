import { expect, it } from 'vitest';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import { originalWindow } from '../../server/providers/crm/office-original-limits.js';
import {
  practiceCases,
  priceInput,
  calloffInput,
} from './helpers/coding06-cases.js';

it.each(['demometal-employer', 'demometal-follow-up'] as const)(
  'preserves the final objection across all verified pages for %s',
  async (id) => {
    const messages = Array.from({ length: originalWindow }, (_, i) => ({
      contactId: 'K17',
      companyId: 'Nord',
      date: '2026-03-05',
      ref: 'w' + i,
      kind: i === originalWindow - 1 ? 'objection' : 'automatic',
    }));
    const input = () =>
      JSON.stringify({ ...practiceCases[id].source, messages });
    const binding = { id, version: 1 } as const;
    expect(await reviewEvidence(binding, input())).toBeUndefined();
    const result = await reviewEvidence(binding, input(), true);
    expect(JSON.parse(result!.review.result).contactStop).toMatchObject({
      blocked: true,
      ref: 'w' + (originalWindow - 1),
    });
    messages.push({ ...messages[0], ref: 'outside' });
    expect(await reviewEvidence(binding, input(), true)).toBeUndefined();
  },
);
it('keeps the only valid quote after multiple pages of expired ones and refuses overflow', async () => {
  const offers: typeof priceInput.offers = Array.from(
    { length: originalWindow - 1 },
    (_, i) => ({
      ...priceInput.offers[0],
      id: 'expired' + i,
      until: '2026-04-21T00:00:00Z',
    }),
  );
  offers.push(priceInput.offers[0]);
  const input = () => JSON.stringify({ ...priceInput, offers });
  const binding = { id: 'np-antwort', version: 1 } as const;
  expect(await reviewEvidence(binding, input())).toBeUndefined();
  const result = await reviewEvidence(binding, input(), true);
  expect(JSON.parse(result!.review.result)).toMatchObject({
    internalSelection: 'a1',
    customerDraft: null,
  });
  offers.push({ ...offers[0], id: 'outside' });
  expect(await reviewEvidence(binding, input(), true)).toBeUndefined();
});
it('counts a receipt on the final page without treating notices as deliveries', async () => {
  const documents = Array.from({ length: originalWindow - 1 }, (_, i) => ({
    ...calloffInput.documents[5],
    id: 'notice' + i,
  }));
  documents.push(calloffInput.documents[1]);
  const input = () => JSON.stringify({ ...calloffInput, documents });
  const binding = { id: 'np-calloff', version: 1 } as const;
  expect(await reviewEvidence(binding, input())).toBeUndefined();
  const result = await reviewEvidence(binding, input(), true);
  expect(JSON.parse(result!.review.result).positions[1]).toMatchObject({
    received: 12,
    open: 10,
  });
  documents.push({ ...documents[0], id: 'outside' });
  expect(await reviewEvidence(binding, input(), true)).toBeUndefined();
});
it('retains the last exact certificate and rejects a conflicting edition', async () => {
  const documents = Array.from({ length: originalWindow }, (_, i) => ({
    id: 'doc' + i,
    version: 'v1',
    reference: 'file' + i,
    rows: [
      {
        reference: 'ref' + i,
        position: 2,
        article: 'A9',
        batch: i === originalWindow - 1 ? 'C3' : 'C30',
        location: 'page 1',
      },
    ],
  }));
  const input = () =>
    JSON.stringify({ ...practiceCases['np-batch'].source, documents });
  const binding = { id: 'np-batch', version: 1 } as const;
  expect(await reviewEvidence(binding, input())).toBeUndefined();
  const result = await reviewEvidence(binding, input(), true);
  expect(JSON.parse(result!.review.result)).toMatchObject({
    documentId: 'doc' + (originalWindow - 1),
  });
  documents[0].id = documents.at(-1)!.id;
  expect(await reviewEvidence(binding, input(), true)).toBeUndefined();
});
it('marks all conflicting company claims across a large corpus and keeps unrelated dimensions intact', async () => {
  const proof = { companyId: 'Nord', scope: 'company', grade: 'A' };
  const claims = Array.from({ length: originalWindow }, (_, i) => ({
    ...proof,
    ref: 'claim' + i,
    field: 'industry',
    value: 'Metall',
  }));
  claims.push({
    ...proof,
    ref: 'part',
    field: 'part-class',
    value: 'Verbindungselemente',
  });
  const binding = { id: 'demometal-potenzial', version: 1 } as const;
  const source = () =>
    JSON.stringify({ ...practiceCases['demometal-potenzial'].source, claims });
  expect(await reviewEvidence(binding, source())).toBeUndefined();
  expect((await reviewEvidence(binding, source(), true))?.review.branch).toBe(
    'potential-supported',
  );
  claims.push({ ...proof, ref: 'other', field: 'industry', value: 'Textil' });
  const review = (await reviewEvidence(binding, source(), true))!.review;
  expect(review.branch).toBe('potential-open');
  const values = JSON.parse(review.result);
  expect(values).toMatchObject({
    industry: null,
    partClass: 'Verbindungselemente',
  });
  expect(values.claims[0].status).toBe('conflict');
  expect(values.claims.at(-1).status).toBe('conflict');
  expect(values.claims.at(-2).status).toBe('accepted');
});
