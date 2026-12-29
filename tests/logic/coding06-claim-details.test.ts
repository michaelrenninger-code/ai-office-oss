// @vitest-environment node
import { expect, it } from 'vitest';
import { caseDay } from '../../client/pages/settings/office-case-day.js';
import { report } from '../../server/providers/crm/office-fall-ledger.js';
import {
  projectCases,
  type CaseRow,
} from '../../server/providers/crm/office-fall-profile.js';
import { caseEntry } from '../../server/providers/crm/office-fall-view.js';

const today = '2026-03-20';
const now = Date.parse(today + 'T12:00:00Z');
const due = '2026-03-25';
const creditor = 'Synthetische Nord GmbH';
const contradicting = 'Synthetische Süd GmbH';
const consequence =
  '„Falls bis dahin kein Zahlungseingang vorliegt, prüfen wir weitere Schritte.“';
const grant = {
  role: 'Eigentümer' as const,
  prices: true,
  actions: 'Tabelle lesen, Anhänge, Preis',
};
const filter = {
  profile: 'private-profile',
  account: 'fixture-mailbox',
  from: '2026-03-01',
  cutoff: today,
  currency: 'EUR',
  priceBasis: 'net',
  unit: 'Stück',
  scenario: 'real',
  period: 'P1',
};

function table(id: string, patch: Record<string, string>) {
  const values = {
    subject: 'Synthetische Forderungsakte',
    account: filter.account,
    source: 'source-' + id,
    version: 'v1',
    section: 'Seite 4',
    day: '2026-03-11',
    type: 'Schreiben',
    purpose: 'Abgleich',
    expires: '2035-01-01',
    revoked: '0',
    views: '9',
    catalog: 'K',
    destination: 'Privat',
    ...patch,
  };
  return {
    id,
    name: id,
    kind: 'Eigene Tabelle',
    fields: Object.entries(values).map(([name, value]) => ({
      name,
      id: id + '-' + name,
      type: 'Text',
      read: true,
      write: false,
      protected: false,
      options: {
        fieldEN: 'case.' + name,
        recordValue: value,
        visible: ['Leitung'] as ('Leitung' | 'Vertrieb')[],
        choices: '',
        mandatory: false,
        initial: '',
        relation: '',
        legacy: false,
        currency: '',
      },
    })),
  };
}

function finance(
  id: string,
  kind: string,
  minor: string,
  patch: Record<string, string> = {},
) {
  return table(id, {
    order: 'A',
    line: '01',
    ordered: '1',
    quantity: '1',
    currency: filter.currency,
    priceBasis: filter.priceBasis,
    unit: filter.unit,
    scenario: filter.scenario,
    period: filter.period,
    from: filter.from,
    until: '2026-03-31',
    document: id,
    reference: 'ref-' + id,
    kind,
    minor,
    assigned: '1',
    receivableId: 'R-8',
    dueDay: due,
    ...patch,
  });
}

function project(tables: ReturnType<typeof table>[], prices = true) {
  return projectCases(
    {
      profileId: filter.profile,
      canReadTables: true,
      role: grant.role,
      revision: 1,
      model: { tables, receipts: [] },
    },
    'owner',
    { ...grant, prices },
    now,
  );
}

function ledger(rows: CaseRow[]) {
  return report(
    filter,
    rows.map((row) => {
      if (!row.position || !row.finance)
        throw Error('Expected projected finance evidence');
      return caseEntry(row, row.position, row.finance);
    }),
  );
}

it('V03.03 keeps explicitly recorded collection metadata on the reminder and settles 120 / 120 / 40 once', () => {
  const rows = project([
    finance('INV', 'invoice', '12000', { creditor }),
    finance('MAHN', 'reminder', '12000', {
      creditor: '  ' + creditor + '  ',
      reminderStage: 'Zweite Mahnung',
      collection: '1',
      consequenceQuote: consequence,
    }),
    finance('PAY', 'payment', '4000'),
  ]);
  expect(rows).toHaveLength(3);
  const reminder = rows.find((row) => row.id === 'MAHN');
  expect(reminder?.finance).toMatchObject({
    kind: 'reminder',
    creditor,
    reminderStage: 'Zweite Mahnung',
    collection: '1',
    consequenceQuote: consequence,
  });
  const result = ledger(rows);
  expect(result).toMatchObject({
    total: 8000,
    incomplete: false,
    items: [
      {
        id: 'R-8',
        status: 'open',
        remaining: 8000,
        dueDay: due,
        evidence: [
          { id: 'INV', kind: 'invoice' },
          { id: 'MAHN', kind: 'reminder' },
          { id: 'PAY', kind: 'payment' },
        ],
      },
    ],
    rows: [
      { id: 'INV', creditor, signed: 12000 },
      { id: 'MAHN', creditor, signed: null },
      { id: 'PAY', signed: -4000 },
    ],
  });
  expect(result.rows[2].creditor).toBeUndefined();
  expect(caseDay(rows, today, true).items).toMatchObject([
    { id: 'R-8', status: 'upcoming', due, remaining: 8000, currency: 'EUR' },
  ]);
});

it('V03.03 does not convert an unexplained additional collection fee into a new demand or confirmed balance', () => {
  const rows = project([
    finance('INV', 'invoice', '12000', { creditor }),
    finance('MAHN', 'reminder', '13300', {
      creditor,
      collection: '1',
      reminderStage: 'Gebührenforderung',
      consequenceQuote: '„Zusätzliche Kosten: 13 EUR.“',
    }),
    finance('PAY', 'payment', '4000'),
  ]);
  expect(ledger(rows)).toMatchObject({
    total: 0,
    incomplete: true,
    items: [
      {
        id: 'R-8',
        status: 'unresolved',
        conflict: true,
        remaining: null,
        dueDay: undefined,
        evidence: [
          { id: 'INV', reference: 'ref-INV' },
          { id: 'MAHN', reference: 'ref-MAHN' },
          { id: 'PAY', reference: 'ref-PAY' },
        ],
      },
    ],
    rows: [{ signed: null }, { signed: null }, { signed: null }],
  });
  expect(caseDay(rows, today, true).items).toMatchObject([
    { id: 'R-8', status: 'review', remaining: null, due: undefined },
  ]);

  const collectionWithoutInvoice = rows.filter(({ id }) => id === 'MAHN');
  expect(ledger(collectionWithoutInvoice)).toMatchObject({
    total: 0,
    incomplete: true,
    items: [{ id: 'R-8', status: 'unresolved', remaining: null }],
  });
  expect(caseDay(collectionWithoutInvoice, today, true).items).toMatchObject([
    { id: 'R-8', status: 'review', remaining: null, due: undefined },
  ]);
});

it('V03.03 removes balance and due date only from the receivable with conflicting explicit creditors', () => {
  const rows = project([
    finance('NORD', 'invoice', '12000', { creditor }),
    finance('SÜD', 'reminder', '12000', {
      creditor: contradicting,
      collection: '1',
      reminderStage: 'Erste Mahnung',
    }),
    finance('PAY', 'payment', '4000'),
    finance('SEPARATE', 'invoice', '2000', {
      creditor: contradicting,
      receivableId: 'R-80',
    }),
  ]);
  for (const order of [rows, [...rows].reverse()]) {
    const result = ledger(order);
    expect(result).toMatchObject({ total: 2000, incomplete: true });
    expect(result.items.find(({ id }) => id === 'R-8')).toMatchObject({
      status: 'unresolved',
      conflict: true,
      remaining: null,
      dueDay: undefined,
    });
    expect(result.items.find(({ id }) => id === 'R-80')).toMatchObject({
      status: 'open',
      remaining: 2000,
      dueDay: due,
    });
    const cases = caseDay(order, today, true);
    expect(cases.items.find(({ id }) => id === 'R-8')).toMatchObject({
      status: 'review',
      remaining: null,
      due: undefined,
    });
    expect(cases.items.find(({ id }) => id === 'R-80')).toMatchObject({
      status: 'upcoming',
      remaining: 2000,
      due,
    });
  }
});

it('V03.03 keeps legacy amounts and never infers creditor, reminder stage or collection from surrounding text', () => {
  const rows = project([
    finance('INV', 'invoice', '12000', {
      type: 'Inkasso und zweite Mahnung genannt',
      hint: 'Die Firma ' + creditor + ' wird im Entwurf erwähnt.',
      correspondent: 'sender@example.test',
      consequenceQuote: consequence,
    }),
    finance('MAHN', 'reminder', '12000', {
      type: 'Inkasso',
      hint: 'Synthetischer Hinweis: Gläubiger, erste Mahnstufe.',
    }),
    finance('PAY', 'payment', '4000', { collection: '0' }),
  ]);
  expect(rows).toHaveLength(3);
  for (const { finance: recorded } of rows) {
    expect(recorded).not.toHaveProperty('creditor');
    expect(recorded).not.toHaveProperty('reminderStage');
  }
  expect(rows[0].finance).toMatchObject({
    kind: 'invoice',
    consequenceQuote: consequence,
  });
  expect(rows[1].finance).not.toHaveProperty('collection');
  expect(rows[2].finance).toMatchObject({ collection: '0' });
  expect(ledger(rows)).toMatchObject({ total: 8000, incomplete: false });
});

it.each(['invoice', 'payment', 'credit', 'claim'])(
  'V03.03 refuses collection or a reminder stage on a %s instead of silently dropping it',
  (kind) => {
    const rows = [
      finance('flag', kind, '100', { collection: '1' }),
      finance('stage', kind, '100', { reminderStage: 'Zweite Mahnung' }),
    ];
    expect(project(rows)).toEqual([]);
  },
);

it('V03.03 refuses invalid collection values and finance details without a recognized financial type', () => {
  const plain = table('visible', {});
  expect(project([plain])[0]?.finance).toBeUndefined();
  expect(
    project([
      finance('bad-flag', 'reminder', '12000', { collection: 'yes' }),
      finance('bad-kind', 'collection', '12000', { creditor, collection: '1' }),
      table('creditor-only', { creditor }),
      table('stage-only', { reminderStage: 'Zweite Mahnung' }),
      table('flag-only', { collection: '0' }),
      table('quote-only', { consequenceQuote: consequence }),
      plain,
    ]).map(({ id }) => id),
  ).toEqual(['visible']);
});

it('V03.03 requires price rights and withholds the whole finance row when new metadata is not readable', () => {
  const values = {
    creditor,
    collection: '1',
    reminderStage: 'Zweite Mahnung',
    consequenceQuote: consequence,
  };
  const make = () => finance('hidden', 'reminder', '12000', values);
  expect(project([make()], false)).toEqual([]);
  for (const key of Object.keys(values)) {
    const source = make();
    const field = source.fields.find(({ name }) => name === key);
    if (!field) throw Error('Missing fixture field');
    field.options.visible = ['Vertrieb'];
    expect(project([source])).toEqual([]);
  }
  const source = make();
  const field = source.fields.find(({ name }) => name === 'creditor');
  if (!field) throw Error('Missing fixture creditor');
  field.protected = true;
  expect(project([source])).toEqual([]);
  field.protected = false;
  field.read = false;
  expect(project([source])).toEqual([]);
});
