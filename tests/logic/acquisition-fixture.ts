import type {Bundle} from '../../server/providers/crm/acquisition-model.js';
export function fixture(id: string): Bundle {
  return {
    version: 1,
    mandate: 'synthetic',
    label: 'Synthetic',
    programIndustries: ['Verbindungstechnik'],
    companies: [
      {
        externalId: id,
        name: 'Firm ' + id,
        industry: 'Hydraulik',
        contacts: [{ externalId: 'P' + id, name: 'Person ' + id }],
        facts: [
          {
            key: 'profile',
            kind: 'sourceProfile',
            label: 'Synthetic source',
            detail: 'base',
            source: 'https://example.invalid/synthetic',
            locator: id,
            scope: 'company',
            grade: 'none',
            state: 'sourceRecorded',
          },
        ],
      },
      {
        externalId: 'Z' + id,
        name: 'Second ' + id,
        industry: 'Hydraulik',
        contacts: [],
        facts: [],
      },
    ],
    events: [
      {
        externalId: id,
        companyExternalId: id,
        companyName: 'Firm ' + id,
        at: '2026-12-24T11:00',
        dateLabel: '24.12.2026',
        kind: 'EIN',
        title: 'Synthetic event',
        summary: 'base',
        proof: 'ORIGINAL',
        assignment: 'VERKNÜPFT',
        gmailId: '',
        threadId: '',
        labels: [],
        source: 'https://example.invalid',
        detail: '',
        taskReference: '',
        hints: [],
        people: [
          {
            externalId: 'edge' + id,
            contactExternalId: 'P' + id,
            companyExternalId: id,
            role: 'VON',
            name: 'Person ' + id,
            detail: '',
            proof: 'Source test',
            source: '',
          },
        ],
      },
    ],
  };
}
