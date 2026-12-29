import { expect, it } from 'vitest';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import {
  originalChoices,
  attachCorrespondence,
} from '../../server/providers/crm/office-originals.js';
import type { OriginalCandidate } from '../../server/providers/crm/office-original-contract.js';
const address = { accountId: 'A', contactId: 'K17', campaignId: 'Q' };
const pending = {
  ...address,
  messageId: 'D',
  confirmed: false,
  kind: 'ambiguous',
};
it.each(['optOut', 'permanentFailure'])(
  'applies %s to the recipient without inventing a confirmed reply',
  async (suppressed) => {
    const binding = { id: 'akquise-ruecklauf', version: 1 } as const;
    const source = JSON.stringify({
      ...address,
      suppressed,
      replies: [pending, pending],
    });
    expect(await reviewEvidence(binding, source)).toBeUndefined();
    const result = await reviewEvidence(binding, source, true);
    expect(result?.review.branch).toBe('blocked');
    expect(result?.review.references).toEqual(['D']);
    expect(JSON.parse(result!.review.result).steps).toEqual(
      Array(2).fill({
        state: 'blocked',
        count: 0,
        messageId: 'D',
        confirmed: false,
      }),
    );
  },
);
it('binds the fingerprint to the granted actor, definition, context and every matched message, including long originals', () => {
  const contact: OriginalCandidate = {
    id: 'K17',
    kind: 'crm',
    version: '1',
    label: 'Nora',
    refs: ['K17'],
    fields: { companyId: 'Nord', contactId: 'K17', identityRef: 'K17' },
  };
  const message = (
    id: number,
    contactId = 'K17',
    companyId = 'Nord',
  ): OriginalCandidate => ({
    id: String(id),
    kind: 'mail',
    version: '3',
    label: 'Test',
    refs: [String(id)],
    fields: {
      messages: [
        {
          contactId,
          companyId,
          date: '2026-06-05',
          kind: id === 59 ? 'objection' : 'reply',
          ref: String(id),
        },
      ],
    },
  });
  const mail = Array.from({ length: 60 }, (_, index) => message(index));
  const select = (items: OriginalCandidate[], scope = 'owner') =>
    originalChoices(attachCorrespondence([contact], items), scope)[0];
  const row = select(mail);
  expect(row.source.length).toBeGreaterThan(4000);
  expect(
    select([...mail, message(61, 'K71'), message(62, 'K17', 'Süd')]),
  ).toEqual(row);
  expect(select(mail, 'other').token).not.toBe(row.token);
  expect(select(mail.slice(0, -1)).token).not.toBe(row.token);
  expect(
    select([...mail.slice(0, -1), { ...message(59), version: '4' }]).token,
  ).not.toBe(row.token);
  expect(originalChoices([contact], 'owner')[0].context).toBeUndefined();
  expect(() => originalChoices([contact, contact], 'owner')).toThrow();
});
