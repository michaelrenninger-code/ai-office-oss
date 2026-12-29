import { expect, it } from 'vitest';
import {
  reviewMailHistory,
  type HistoryMessage,
} from '../../server/providers/crm/mail-history-review.js';

function mail(
  id: string,
  subject: string,
  extra: Partial<HistoryMessage> = {},
): HistoryMessage {
  return {
    id,
    direction: 'inbound',
    from: ' Info+List@Example.ORG ',
    to: ['me@example.org'],
    date: '2025-12-01T04:02:00+02:00',
    subject,
    ...extra,
  };
}
const ad = mail('ad', 'Newsletter Rabatt', { listUnsubscribe: true });
it('P02 separates transaction, reply, attachment and unknown from promotions without folding alias or domain', () => {
  const results = reviewMailHistory([
    ad,
    ad,
    mail('bill', 'Newsletter Jahresrechnung', { listUnsubscribe: true }),
    mail('reply', 'AW: Rabatt', { spamFlag: true }),
    mail('doc', 'Rabatt', { hasAttachments: true, listUnsubscribe: true }),
    mail('unknown', '?'),
    mail('other', 'Newsletter', { from: 'info@example.org' }),
  ]);
  expect(results).toHaveLength(2);
  expect(results.find((r) => r.count === 5)).toMatchObject({
    address: 'info+list@example.org',
    category: 'unclear',
    rule: 'message',
    candidates: ['ad'],
    exceptions: ['bill', 'reply', 'doc', 'unknown'],
    first: '2025-12-01T02:02:00.000Z',
  });
  expect(results.find((r) => r.count === 1)).toMatchObject({
    category: 'unclear',
    rule: 'none',
  });
});
it('P02 treats sent recipients only as evidence for keeping correspondence and gives manual exceptions priority', () => {
  const sent = mail('out', 'Newsletter', {
    direction: 'sent',
    from: 'me@example.org',
    to: [ad.from, ad.from, 'friend@example.org'],
    date: '2026-01-02T00:00:00Z',
  });
  expect(reviewMailHistory([ad, sent])).toMatchObject([
    {
      address: 'friend@example.org',
      count: 0,
      sentCount: 1,
      category: 'legitimate',
      candidates: [],
    },
    {
      address: 'info+list@example.org',
      count: 1,
      sentCount: 1,
      category: 'legitimate',
      rule: 'none',
      last: '2026-01-02T00:00:00.000Z',
    },
  ]);
  expect(reviewMailHistory([sent, ad], [ad.from])[1]).toMatchObject({
    category: 'protected',
    candidates: [],
    exceptions: ['ad'],
  });
});
it('P02 requires corroboration, reserves address proposals for repeated homogeneous evidence and never trusts From alone', () => {
  expect(reviewMailHistory([ad, { ...ad, id: 'ad2' }])[0]).toMatchObject({
    category: 'advertising',
    rule: 'address',
  });
  const spam = mail('junk', 'Casino Bonus', { spamFlag: true });
  expect(reviewMailHistory([spam])[0]).toMatchObject({
    category: 'spam',
    rule: 'message',
  });
  expect(
    reviewMailHistory([mail('junk', 'Casino Bonus', { date: '' })])[0],
  ).toMatchObject({ category: 'unclear', first: null, last: null });
  expect(reviewMailHistory([{ ...spam, from: 'invalid' }])).toEqual([]);
});
it('P02 recognizes two distinct newsletter offers without headers but keeps mixed bills and repeated identical subjects', () => {
  const jan = mail('jan', 'Newsletter Januar – Rabatt');
  const feb = mail('feb', 'Newsletter Februar – jetzt sparen');
  expect(reviewMailHistory([jan, { ...jan, id: 'other' }])[0].rule).toBe(
    'none',
  );
  expect(
    reviewMailHistory([
      jan,
      feb,
      mail('bill', 'Newsletter Jahresrechnung Rabatt'),
    ])[0],
  ).toMatchObject({
    category: 'unclear',
    rule: 'message',
    candidates: ['jan', 'feb'],
    exceptions: ['bill'],
  });
});
