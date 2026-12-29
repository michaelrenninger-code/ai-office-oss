import { expect, it } from 'vitest';
import { selectedOriginals } from '../../server/providers/crm/office-original-scope.js';
import type { OriginalCandidate } from '../../server/providers/crm/office-original-contract.js';
const selection = { companies: ['one', 'two'], contacts: ['contact'] };
const base: OriginalCandidate = {
  kind: 'crm',
  id: 'order',
  version: '1',
  label: 'one',
  refs: ['crm:companies:one'],
  fields: { orderId: 'local' },
  context: { entity: 'companies', id: 'one' },
};
it('checks the native company after projection without trusting a citation or label', () => {
  const rows = [
    base,
    { ...base, context: undefined },
    { ...base, fields: { companyId: 'two' } },
    { ...base, context: { entity: 'companies' as const, id: 'missing' } },
  ];
  expect(selectedOriginals(rows, selection, {})).toEqual([base]);
  expect(selectedOriginals(rows, { ...selection, companies: [] }, {})).toEqual(
    [],
  );
  expect(
    selectedOriginals(rows, selection, {
      context: { entity: 'companies', id: 'two' },
    }),
  ).toEqual([]);
});
it('requires both contact and company, plus the exact entry mailbox or appointment', () => {
  const mail = { accountId: 'A', messageId: 'M' };
  const calendar = { taskId: 'T', start: '2026-03-01T10:00:00Z' };
  const row = { ...base, mail, calendar, fields: { contactId: 'contact' } };
  for (const anchor of [
    { mail },
    { calendar },
    { context: { entity: 'contacts' as const, id: 'contact' } },
  ]) {
    expect(selectedOriginals([row], selection, anchor)).toEqual([row]);
    expect(
      selectedOriginals([row], { ...selection, contacts: [] }, anchor),
    ).toEqual([]);
  }
  expect(
    selectedOriginals([row], selection, { mail: { ...mail, accountId: 'B' } }),
  ).toEqual([]);
  expect(
    selectedOriginals([row], selection, {
      calendar: { ...calendar, start: '2026-03-01T11:00:00Z' },
    }),
  ).toEqual([]);
  expect(
    selectedOriginals([row], selection, {
      calendar: { ...calendar, start: '2026-03-01T11:00:00+01:00' },
    }),
  ).toEqual([row]);
});
