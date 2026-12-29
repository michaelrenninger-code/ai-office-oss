import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';
const person = { contactId: 'K17', companyId: 'Nord' };
const messages = [
  { ...person, date: '2025-06-05', kind: 'objection', ref: 'W4' },
  { ...person, contactId: 'K71', date: '2025-06-07', kind: 'reply', ref: 'W5' },
];
const drawing = { companyId: 'Nord', drawingNumber: 'Z42', revision: 'C' };
const campaign = { accountId: 'A', campaignId: 'Ak', contactId: 'K17' };
const wall = (time: string) => ({
  day: '2027-01-12',
  time,
  zone: 'Europe/Berlin',
});
const appointment = (
  id: string,
  time: string,
  location: string,
  durationMinutes: number,
) => ({
  id,
  start: wall(time),
  location,
  durationMinutes,
  bufferMinutes: 0,
  reference: 'calendar:' + id,
});
const certificate = (id: string, batch: string) => ({
  id,
  version: 'v1',
  reference: 'file:' + id,
  rows: [
    {
      position: 2,
      article: 'A9',
      batch,
      location: 'Seite 1, Zeile 4',
      reference: 'line:' + id + '-4',
    },
  ],
});
const orderId = 'purchase-6137';
const quote = (
  id: string,
  price: string,
  basis: number,
  conditional: boolean,
) => ({
  id,
  version: '1',
  from: '2026-04-20T00:00:00Z',
  ...(!conditional && { until: '2026-04-30T00:00:00Z' }),
  offer: {
    orderId,
    currency: 'EUR',
    price,
    basis,
    unit: 't',
    priceBasis: 'net',
    conditions: conditional
      ? [{ id: 'three-trucks', description: 'Drei LKW bestätigt' }]
      : [],
  },
});
export const priceInput = {
  orderId,
  at: '2026-04-29T12:00:00Z',
  conditions: [],
  offers: [quote('a1', '438.50', 1, false), quote('b1', '4322.50', 10, true)],
};
const doc = (id: string, original: string, kind = 'Lieferung') => ({
  id,
  original,
  received: '2026-05-04T10:00:00Z',
  version: '1',
  kind,
});
export const calloffInput = {
  orderId,
  at: '2026-05-06T14:00:00Z',
  policy: {
    invoiceDays: 7,
    deliveryToleranceDays: 3,
    reportStartDay: 1,
    reportEndDay: 3,
    reportFreshMinutes: 60,
    timeZone: 'Europe/Berlin',
  },
  lines: ['01', '02', '03'].map((lineId) => ({
    lineId,
    unit: 't',
    quantity: 22,
    confirmedDate: '2026-04-29',
    ...(lineId === '03' && {
      cancellation: {
        quantity: 16,
        at: '2026-04-22T13:00:00Z',
        ref: 'cancel-3',
      },
    }),
  })),
  documents: [
    doc('slip-1', '01 22 t 2026-04-24'),
    doc('slip-2', '02 12 t 2026-05-03'),
    doc('slip-2-copy', '02 12 t 2026-05-03'),
    doc('slip-3', '03 6 t 2026-04-21'),
    doc('invoice-1', '01 22 t 2026-05-04', 'Rechnung'),
    doc('avis', '02 7 t 2026-05-05', 'Avis'),
  ],
};
export const practiceCases: Record<
  CheckId,
  { source: object; branch: string; expected: object }
> = {
  'demometal-employer': {
    source: {
      ...person,
      messages,
      roles: [
        { ...person, role: 'Einkauf', from: '2025-01-10', ref: 'R1' },
        {
          contactId: 'K71',
          companyId: 'Süd',
          role: 'Einkauf',
          from: '2025-06-07',
          ref: 'R5',
        },
      ],
    },
    branch: 'employer-change-unconfirmed',
    expected: { contactStop: { blocked: true, ref: 'W4' } },
  },
  'demometal-follow-up': {
    source: { ...person, messages },
    branch: 'follow-up-stopped',
    expected: { contactId: 'K17' },
  },
  'demometal-project': {
    source: {
      request: { ...drawing, ref: 'ANF' },
      projects: [
        {
          ...drawing,
          number: 'P1',
          date: '2025-06-04',
          status: 'open',
          ref: 'V1',
        },
      ],
    },
    branch: 'project-quantity-question',
    expected: { indexComparison: 'equal' },
  },
  'demometal-potenzial': {
    source: {
      companyId: 'Nord',
      companyEvidence: {
        companyId: 'Nord',
        drawingNumber: 'Z42',
        ref: 'NORD-Z42',
      },
      claims: [],
    },
    branch: 'potential-open',
    expected: { industry: null, partClass: null, contactQuality: 'open' },
  },
  'akquise-ruecklauf': {
    source: {
      ...campaign,
      replies: ['first', 'first', 'stop'].map((messageId) => ({
        ...campaign,
        messageId,
        confirmed: true,
        kind: messageId === 'stop' ? 'optOut' : 'inquiry',
      })),
    },
    branch: 'blocked',
    expected: {
      steps: [
        { state: 'paused', count: 1 },
        { state: 'paused', count: 1 },
        { state: 'blocked', count: 2 },
      ],
    },
  },
  'np-visit-change': {
    source: {
      confirmed: appointment('V2', '15:00', 'B', 30),
      requested: {
        ...appointment('V2', '14:15', 'B', 30),
        reference: 'request:V2',
      },
      previous: appointment('V1', '13:00', 'A', 60),
      following: [],
      tour: { end: wall('17:00'), location: 'B', reference: 'route:1' },
      travel: [{ from: 'A', to: 'B', minutes: 40, reference: 'travel:A-B' }],
      freeWindows: [],
    },
    branch: 'conflict',
    expected: { missingMinutes: 25, earliestStart: '2027-01-12T13:40:00.000Z' },
  },
  'np-batch': {
    source: {
      position: 2,
      article: 'A9',
      batch: 'C3',
      documents: [certificate('Z4', 'C3'), certificate('Z5', 'C30')],
    },
    branch: 'match',
    expected: { documentId: 'Z4', location: 'Seite 1, Zeile 4' },
  },
  'np-calloff': {
    source: calloffInput,
    branch: 'open',
    expected: {
      positions: [
        { received: 22, open: 0, unbilled: 0 },
        { received: 12, open: 10, unbilled: 12 },
        { received: 6, open: 0, unbilled: 6, cancelled: 16 },
      ],
    },
  },
  'np-antwort': {
    source: priceInput,
    branch: 'compared',
    expected: {
      internalSelection: 'a1',
      perUnit: '438.50',
      customerDraft: null,
    },
  },
};

export const alternateIds = {
  'demometal-employer': { rename: { K17: 'K173' }, expected: { contactId: 'K173' } },
  'demometal-follow-up': {
    rename: { K17: 'K175' },
    expected: { contactId: 'K175' },
  },
  'demometal-project': {
    rename: { P1: 'P137' },
    expected: { projectNumber: 'P137' },
  },
  'demometal-potenzial': {
    rename: { Nord: 'West', 'NORD-Z42': 'WEST-Z42' },
    expected: { companyId: 'West' },
    reference: 'WEST-Z42',
  },
  'akquise-ruecklauf': {
    rename: { stop: 'reply-853' },
    reference: 'reply-853',
  },
  'np-visit-change': {
    rename: {
      V2: 'V37',
      'calendar:V2': 'calendar:V37',
      'request:V2': 'request:V37',
    },
    expected: { id: 'V37' },
    reference: 'request:V37',
  },
  'np-batch': {
    rename: { Z4: 'Z930', 'file:Z4': 'file:Z930', 'line:Z4-4': 'line:Z930-4' },
    expected: { documentId: 'Z930' },
    reference: 'file:Z930',
  },
  'np-calloff': {
    rename: { 'purchase-6137': 'purchase-7891' },
    reference: 'purchase-7891',
  },
  'np-antwort': {
    rename: { a1: 'quote-310' },
    expected: { internalSelection: 'quote-310' },
    reference: 'quote-310',
  },
} satisfies Record<
  CheckId,
  { rename: Record<string, string>; expected?: object; reference?: string }
>;

export const requiredEvidence = {
  'demometal-employer': 'ref',
  'demometal-follow-up': 'ref',
  'demometal-project': 'ref',
  'demometal-potenzial': 'companyEvidence',
  'akquise-ruecklauf': 'messageId',
  'np-visit-change': 'reference',
  'np-batch': 'reference',
  'np-calloff': 'original',
  'np-antwort': 'offers',
} satisfies Record<CheckId, string>;

export const newAccount = {
  accountId: 'A2',
  campaignId: 'Ak2',
  contactId: 'K921',
};
const oldCompany = { contactId: 'K173', companyId: 'West' };
const localTime = (time: string) => ({
  day: '2027-01-12',
  time,
  zone: 'Europe/Berlin',
});

export const changedInputs = {
  'demometal-employer': {
    patch: {
      ...oldCompany,
      messages: [],
      roles: [
        {
          ...oldCompany,
          role: 'Technik',
          from: '2024-01-01',
          until: '2025-06-05',
          ref: 'R6',
        },
        {
          ...oldCompany,
          companyId: 'Ost',
          role: 'Technik',
          from: '2025-06-07',
          ref: 'R7',
        },
      ],
    },
    branch: 'employer-change-supported',
    expected: {
      history: [{ ...oldCompany, ref: 'R6' }],
      currentRole: { companyId: 'Ost', ref: 'R7' },
    },
  },
  'demometal-follow-up': {
    patch: {
      messages: [
        {
          contactId: 'K17',
          companyId: 'Nord',
          kind: 'reply',
          date: '2025-06-05',
          ref: 'W7',
        },
      ],
    },
    branch: 'follow-up-owner-question',
    expected: { lastReply: { ref: 'W7' } },
  },
  'demometal-project': {
    patch: {
      request: {
        companyId: 'Nord',
        drawingNumber: 'Z42',
        revision: 'D',
        ref: 'ANF-D',
      },
    },
    branch: 'project-revision-question',
    expected: { indexComparison: 'different' },
  },
  'demometal-potenzial': {
    patch: {
      claims: [
        {
          companyId: 'Nord',
          scope: 'company',
          grade: 'A',
          field: 'industry',
          value: 'Maschinenbau',
          ref: 'Quelle-A',
        },
        {
          companyId: 'Nord',
          scope: 'company',
          grade: 'B',
          field: 'part-class',
          value: 'Verbindungselemente',
          ref: 'Quelle-B',
        },
      ],
    },
    branch: 'potential-supported',
    expected: { industry: 'Maschinenbau', partClass: 'Verbindungselemente' },
  },
  'akquise-ruecklauf': {
    patch: {
      ...newAccount,
      replies: [
        {
          ...newAccount,
          messageId: 'Ungeprüft',
          confirmed: false,
          kind: 'optOut',
        },
      ],
    },
    branch: 'review',
    expected: { steps: [{ state: 'review', count: 0 }] },
  },
  'np-visit-change': {
    patch: {
      travel: [
        { from: 'A', to: 'B', minutes: 15, reference: 'travel:A-B-new' },
      ],
      freeWindows: [
        {
          start: localTime('14:10'),
          end: localTime('15:10'),
          location: 'B',
          reference: 'Fenster-B1',
        },
      ],
    },
    branch: 'available',
    expected: { missingMinutes: 0, earliestStart: '2027-01-12T13:15:00.000Z' },
  },
  'np-batch': {
    patch: { batch: 'C30' },
    branch: 'match',
    expected: { documentId: 'Z5', batch: 'C30' },
  },
  'np-calloff': {
    patch: {
      documents: calloffInput.documents.map((doc) =>
        doc.id === 'slip-1' ? { ...doc, original: '01 25 t 2026-04-24' } : doc,
      ),
    },
    branch: 'excess',
    expected: {
      positions: [
        { lineId: '01', received: 25, open: 0, excess: 3, unbilled: 3 },
        { lineId: '02', received: 12, open: 10 },
        { lineId: '03', received: 6, open: 0, cancelled: 16 },
      ],
    },
  },
  'np-antwort': {
    patch: { conditions: ['three-trucks'] },
    branch: 'compared',
    expected: {
      internalSelection: 'b1',
      perUnit: '432.25',
      basis: { unit: 't', quantity: 10 },
      customerDraft: null,
    },
  },
} satisfies Record<
  CheckId,
  { patch: object; branch: string; expected: object }
>;
