// @vitest-environment node
import { expect, it } from 'vitest';
import { proposeDeliveryDate } from '../../server/providers/crm/order-evidence.js';

const key = {
  tenantId: 'tenant',
  profileId: 'a',
  sourceId: 'erp',
  numberRangeId: 'clients',
  customerNumber: '0017',
  plantId: 'west',
  orderNumber: '4711',
  lineNumber: '02',
};
const mail = {
  ...key,
  accountId: 'inbox',
  messageId: 'm',
  documentId: 'pdf',
  location: 'page 2',
  sender: 'buyer@example.invalid',
  receivedAt: 100,
};
const line = {
  ...key,
  relationshipId: 'rel',
  companyId: 'north',
  contactId: 'buyer',
  contactCompanyId: 'north',
  roleAddress: mail.sender,
  contactActive: true,
  validFrom: 100,
  validUntil: 200,
  orderId: 'order',
  lineId: 'second',
  tableId: 'items',
  requestedDateFieldId: 'requested',
  confirmedDateFieldId: 'confirmed',
  confirmedDate: '2027-01-10',
};
const date = '2027-01-12';
it('targets only the requested date on the evidenced line and preserves the confirmation', () => {
  const rows = [
    { ...line, lineId: 'first', lineNumber: '01' },
    line,
    { ...line, profileId: 'b', companyId: 'south' },
  ];
  const snapshot = structuredClone(rows);
  expect(proposeDeliveryDate(mail, rows, date)).toMatchObject({
    kind: 'proposal',
    companyId: 'north',
    original: mail,
    confirmedDate: '2027-01-10',
    target: {
      tableId: 'items',
      rowId: 'second',
      fieldId: 'requested',
      value: date,
    },
  });
  expect(rows).toEqual(snapshot);
});
it.each([
  { tenantId: 'other' },
  { profileId: 'b' },
  { customerNumber: '17' },
  { numberRangeId: 'b' },
  { sourceId: 'b' },
  { plantId: 'east' },
  { contactActive: false },
  { roleAddress: 'ricardo@example.invalid' },
  { contactCompanyId: 'south' },
  { validUntil: 100 },
  { validFrom: 101 },
  { orderNumber: 'other' },
  { lineNumber: '01' },
  { requestedDateFieldId: 'confirmed' },
])('withholds the target on conflict %o', (change) => {
  const result = proposeDeliveryDate(mail, [{ ...line, ...change }], date);
  expect(result.kind).toBe('clarify');
  expect(result).not.toHaveProperty('target');
});
it('does not pick the first match or accept an impossible date', () => {
  expect(
    proposeDeliveryDate(mail, [line, { ...line, lineId: 'another' }], date),
  ).toEqual({ kind: 'clarify', reason: 'ambiguous' });
  expect(proposeDeliveryDate(mail, [line], '2027-02-29').kind).toBe('clarify');
});
it('requires the plant when even a single candidate is plant-specific', () => {
  for (const plantId of [undefined, '', ' '])
    expect(proposeDeliveryDate({ ...mail, plantId }, [line], date).kind).toBe(
      'clarify',
    );
  expect(
    proposeDeliveryDate(
      { ...mail, plantId: undefined },
      [{ ...line, plantId: undefined }],
      date,
    ).kind,
  ).toBe('proposal');
});
it.each([
  ['P-17', 'M-4', '01'],
  ['P-17', 'M-5', '01'],
  ['O-88', 'M-82', '03'],
])(
  'keeps %s / %s independent of the adjacent line %s',
  (orderId, messageId, other) => {
    const rows = [
      {
        ...line,
        orderId,
        lineId: 'L-' + other,
        lineNumber: other,
        confirmedDate: other === '03' ? '2027-01-19' : '2027-01-08',
      },
      { ...line, orderId, lineId: 'L-02' },
    ];
    const original = { ...mail, messageId, location: 'Seite 2 · Position 02' };
    const before = structuredClone({ rows, original });
    const result = proposeDeliveryDate(original, rows, date);
    expect(result).toMatchObject({
      kind: 'proposal',
      orderId,
      original: before.original,
      confirmedDate: '2027-01-10',
      target: { rowId: 'L-02', fieldId: 'requested', value: date },
    });
    expect({ rows, original }).toEqual(before);
    expect(
      proposeDeliveryDate(
        { ...original, sender: 'ricardo@example.invalid' },
        rows,
        date,
      ).kind,
    ).toBe('clarify');
  },
);
