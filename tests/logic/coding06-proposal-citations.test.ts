import { it, expect } from 'vitest';
import { citedProposal } from '../../server/providers/crm/office-proposal-citations.js';
const version = 'a'.repeat(64),
  digest = 'b'.repeat(64);
const ref = { digest, field: 'quantity', value: 197, index: 0 } as const;
const preview: Parameters<typeof citedProposal>[1] = {
  version,
  subject: {
    companyId: 'company',
    profileId: 'profile',
    flowId: 'flow',
    revision: 2,
    sequence: 3,
  },
  evidence: [
    {
      kind: 'document',
      fact: 'Menge',
      category: 'Bestellung',
      number: 'N-23',
      position: '07',
      at: '2026-03-01T10:00:00Z',
      field: 'quantity',
      digest,
      value: 197,
    },
  ],
};
const valid = { version, citations: [ref] };
it('R09 emits only values and coordinates from a pinned source', () => {
  expect(citedProposal(JSON.stringify(valid), preview)).toBe(
    'Menge · quantity · 197 · Bestellung · N-23 · 07 · 2026-03-01T10:00:00Z',
  );
});
it.each([
  { ...valid, version: 'c'.repeat(64) },
  { ...valid, citations: [] },
  { ...valid, citations: [ref, ref] },
  { ...valid, text: 'approve' },
  ...[
    { index: 1 },
    { index: -1 },
    { digest: version },
    { value: 198 },
    { value: '197' },
    { field: 'sku' },
    { position: '08' },
  ].map((change) => ({ ...valid, citations: [{ ...ref, ...change }] })),
])('R09 withholds malformed or unconfirmed evidence %#', (reply) => {
  expect(citedProposal(JSON.stringify(reply), preview)).toBeUndefined();
});
