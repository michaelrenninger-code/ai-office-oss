import { expect, it } from 'vitest';
import {
  previewOfficeMasters,
  type MasterSnapshot,
} from '../../server/providers/crm/office-master-preview.js';
function sample(): MasterSnapshot {
  return {
    profileId: 'np',
    companies: [],
    contacts: [],
    sources: [
      {
        sheet: 'CUSTOMER_LOOKUP',
        sourceId: 'verified',
        rows: [
          {
            domain: 'EXAMPLE.TEST',
            customer_no: '0012',
            customer_name: 'Test GmbH',
            Land: 'DE',
            'Company Registration': 'HR-12',
            status: 'verified',
            manual_lock: 'false',
            confidence: 'high',
            Straße: 'Testweg 4',
            PLZ: '01234',
            Ort: 'Teststadt',
          },
        ],
      },
      {
        sheet: 'KONTAKTE',
        sourceId: 'directory',
        rows: [
          {
            'EMAIL ADRESSE': 'Mia@example.test',
            FullName: 'Mia Test',
            Funktion: 'Einkauf',
            Durchwahl: '0412',
            Mobil: '01477',
            customer_no: '0012',
            LOOKUP_STATUS: 'matched',
          },
        ],
      },
      {
        sheet: 'CUSTOMER_LOOKUP',
        sourceId: 'comparison',
        reference: true,
        rows: [{ customer_no: '0012', customer_name: 'Test GmbH' }],
      },
    ],
  };
}
it('T02 keeps textual source keys, provenance and an independent assignment for each entity without writing', () => {
  const s = sample();
  const before = structuredClone(s);
  const plan = previewOfficeMasters(s);
  expect(s).toEqual(before);
  expect(plan.companies.rows[0]).toMatchObject({
    action: 'create',
    addProfile: 'np',
    fields: {
      domain: 'example.test',
      address: 'Testweg 4',
      city: 'Teststadt',
      postalCode: '01234',
    },
    identifiers: { customerNumber: '0012' },
    evidence: [
      { sourceId: 'verified', row: 2 },
      { sourceId: 'comparison', row: 2 },
    ],
  });
  expect(plan.contacts.rows[0]).toMatchObject({
    action: 'create',
    addProfile: 'np',
    fields: {
      kind: 'person',
      jobTitle: 'Einkauf',
      phone: '0412',
      mobile: '01477',
    },
    employer: { source: { sourceId: 'verified', row: 2 } },
  });
  expect(previewOfficeMasters(s)).toEqual(plan);
});
it('T01 proposes additive profile markers on stable IDs, preserves the other supplier number and is idempotent on readback', () => {
  const s = sample();
  const c = {
    id: 'crm1',
    name: 'Test GmbH',
    profileIds: ['demometal'],
    customerNumbers: { demometal: '1200' },
    registration: 'HR-12',
    country: 'DE',
  };
  const p = {
    id: 'crm2',
    name: 'Mia Test',
    profileIds: ['demometal'],
    companyId: c.id,
    email: 'mia@example.test',
  };
  s.companies = [c];
  s.contacts = [p];
  const plan = previewOfficeMasters(s);
  expect(plan.companies.rows[0]).toMatchObject({
    crmId: 'crm1',
    addProfile: 'np',
    identifiers: { customerNumber: '0012' },
  });
  expect(plan.contacts.rows[0]).toMatchObject({
    crmId: 'crm2',
    addProfile: 'np',
    employer: { crmId: 'crm1' },
  });
  expect(c.profileIds).toEqual(['demometal']);
  s.companies = [
    {
      ...c,
      ...plan.companies.rows[0].fields,
      customerNumbers: { ...c.customerNumbers, np: '0012' },
      profileIds: ['demometal', 'np'],
    },
  ];
  s.contacts = [
    {
      ...p,
      ...plan.contacts.rows[0].fields,
      kind: 'person',
      profileIds: ['demometal', 'np'],
    },
  ];
  const repeat = previewOfficeMasters(s);
  for (const group of [repeat.companies, repeat.contacts])
    expect(group.summary).toEqual({
      read: 1,
      reused: 1,
      created: 0,
      updated: 0,
      assigned: 0,
      unresolved: 0,
    });
  s.contacts = [];
  s.sources[1].rows = [];
  expect(previewOfficeMasters(s).contacts.rows).toEqual([]);
});
it.each([
  ['manual_lock', 'true', 'locked'],
  ['status', 'obsolete', 'status'],
  ['confidence', 'low', 'confidence'],
  ['customer_no', '', 'identity'],
])(
  'blocks %s before assigning the employer or contacts',
  (key, value, issue) => {
    const s = sample();
    s.sources[0].rows[0][key] = value;
    const r = previewOfficeMasters(s);
    expect(r.companies.rows[0]).toMatchObject({ action: 'review', issue });
    expect(r.contacts.rows[0].issue).toBe('employer');
  },
);
it('never merges by domain or cross-profile number, and treats conflicting business addresses as review only', () => {
  const s = sample();
  s.companies = [
    {
      id: 'one',
      name: 'Other',
      profileIds: ['demometal'],
      customerNumbers: { demometal: '0012' },
      domain: 'example.test',
    },
  ];
  expect(previewOfficeMasters(s).companies.rows[0].issue).toBe('ambiguous');
  s.companies = [
    {
      id: 'one',
      name: 'Test GmbH',
      profileIds: ['np'],
      customerNumbers: { np: '0012' },
      address: 'Alte Straße',
    },
  ];
  expect(previewOfficeMasters(s).companies.rows[0].issue).toBe('conflict');
  s.companies[0].locked = true;
  expect(previewOfficeMasters(s).companies.rows[0].issue).toBe('locked');
  s.companies = [];
  s.sources[2].rows[0].customer_name = 'Wrong';
  expect(previewOfficeMasters(s).companies.rows[0].issue).toBe('conflict');
});
it('blocks duplicate inputs on both sides, independent of order', () => {
  const s = sample();
  s.sources[0].rows.push({ ...s.sources[0].rows[0], customer_name: 'Other' });
  expect(previewOfficeMasters(s).companies.summary.unresolved).toBe(2);
  s.sources[0].rows.pop();
  s.sources[1].rows.push({ ...s.sources[1].rows[0], FullName: 'Other' });
  expect(previewOfficeMasters(s).contacts.summary.unresolved).toBe(2);
});
it('keeps generic addresses as mailboxes and blocks employer changes', () => {
  const s = sample();
  s.sources[1].rows[0]['EMAIL ADRESSE'] = 'Info@example.test';
  expect(previewOfficeMasters(s).contacts.rows[0].fields).toMatchObject({
    kind: 'mailbox',
    name: 'info@example.test',
  });
  s.contacts = [
    {
      id: '2',
      companyId: 'different',
      name: 'info@example.test',
      profileIds: ['demometal'],
      email: 'info@example.test',
    },
  ];
  expect(previewOfficeMasters(s).contacts.rows[0].issue).toBe('employer');
});
it('rejects history sheets, mixed fields, numeric customer IDs and hidden secondary primary sources', () => {
  const s = sample();
  for (const sheet of ['PO', 'RECHNUNGEN', 'PREISE', 'MAIL'])
    expect(() =>
      previewOfficeMasters({
        ...s,
        sources: [...s.sources, { sheet, sourceId: 'blocked', rows: [] }],
      } as MasterSnapshot),
    ).toThrow();
  expect(() =>
    previewOfficeMasters({ ...s, sources: [...s.sources, s.sources[0]] }),
  ).toThrow();
  s.sources[0].rows[0].invoice = '1';
  expect(() => previewOfficeMasters(s)).toThrow();
  const n = sample();
  Object.assign(n.sources[0].rows[0], { customer_no: 12 });
  expect(() => previewOfficeMasters(n)).toThrow();
});
it('does not trust domain-only or contradictory contact evidence even when a customer number is filled', () => {
  const s = sample();
  const row = s.sources[1].rows[0];
  row.MATCH_METHOD = 'DOMAIN_ONLY';
  expect(previewOfficeMasters(s).contacts.rows[0].issue).toBe('identity');
  row.MATCH_METHOD = 'customer_no';
  row.FirmName = 'Third Company';
  expect(previewOfficeMasters(s).contacts.rows[0].issue).toBe('employer');
});
