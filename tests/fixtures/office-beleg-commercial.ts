import type { PriceReview } from '../../client/pages/settings/office-beleg-price-review.js';

export const commercialPrice: PriceReview = {
  orderId: 'Auftrag A',
  lineId: '02',
  fileId: 'Bestellung-A',
  revision: 3,
  version: 'v2',
  location: { page: 1, line: 2, column: 8 },
  amounts: {
    currency: 'EUR',
    scale: 2,
    total: '23940',
    delivered: '7982',
    open: '15958',
    invoiced: '7982',
    credited: '983',
    invoiceNet: '6999',
  },
  quantities: { ordered: 12000, delivered: 4001, open: 7999, unit: 'kg' },
  fingerprint: 'commercial-a-02',
  deliverySources: [
    {
      id: 'Teilbeleg-1',
      version: '3',
      positionId: 'POS-02',
      fields: {
        quantity: { page: 2, line: 4, column: 2, raw: '4001' },
        unit: { page: 2, line: 4, column: 3, raw: 'kg' },
      },
    },
  ],
  settlementSources: [
    {
      kind: 'credit',
      id: 'Gutschrift-A',
      version: '2',
      positionId: 'CN-02',
      fields: {
        amount: { page: 5, line: 6, column: 2, raw: '9.83' },
        currency: { page: 5, line: 6, column: 3, raw: 'EUR' },
      },
      appliesTo: { id: 'Rechnung-A', version: '4', positionId: 'INV-02' },
    },
  ],
};
