import { expect, it } from 'vitest';
import {
  batchDay,
  weekOf,
} from '../../server/providers/crm/office-sales-logic.js';
import { exampleMail } from '../../server/providers/crm/office-sales-mail.js';
it('keeps week 53 and week 1 separate, respects the minimum and Tuesday', () => {
  expect(weekOf('2027-01-01')).toBe(53);
  expect(weekOf('2027-01-04')).toBe(1);
  expect(batchDay('2027-01-01', '', true)).toBe('2027-01-12');
  expect(batchDay('2027-01-04', '', true)).toBe('2027-01-19');
  expect(batchDay('2027-01-04', '', false)).toBe('2027-01-12');
  expect(batchDay('2027-01-04', '2027-01-20', false)).toBe('2027-01-26');
});
it('keeps both attachment revisions tied to the correct simulated mailbox', () => {
  for (const [id, provider] of [
    [3, 'IMAP'],
    [11, 'Graph'],
  ] as const) {
    const m = exampleMail(id, true)[2];
    expect(m.providerId.startsWith(provider)).toBe(true);
    expect(m.file).toContain('RFQ-' + id + ' ·');
    expect(m.file).toContain('Rev. B');
    expect(m.file).toContain('Rev. A');
  }
});
