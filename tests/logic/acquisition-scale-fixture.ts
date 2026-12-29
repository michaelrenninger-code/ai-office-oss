import type {
  Bundle,
  FactInput,
} from '../../server/providers/crm/acquisition-model.js';

export function scaleBundle(): Bundle {
  const fact = (key: string, extra: Partial<FactInput> = {}): FactInput => ({
    key,
    kind: 'sourceProfile',
    label: 'Synthetic source',
    detail: '[]',
    source: 'https://example.invalid/synthetic',
    locator: key,
    scope: 'company',
    grade: 'none',
    state: 'sourceRecorded',
    ...extra,
  });
  return {
    version: 1,
    mandate: 'synthetic',
    label: 'Synthetic scale test',
    programIndustries: ['Verbindungstechnik'],
    companies: Array.from({ length: 815 }, (_, i) => ({
      externalId: 'F-' + i,
      name: 'Synthetic firm ' + i,
      industry: i % 2 ? 'Hydraulik' : 'Verbindungstechnik',
      contacts:
        i < 698
          ? [
              {
                externalId: 'K-' + i,
                name: 'Synthetic Person ' + i,
                jobTitle: 'Einkauf',
              },
            ]
          : [],
      facts: Array.from({ length: i < 64 ? 9 : 8 }, (_, j) =>
        j === 0 && i < 698
          ? fact('role', {
              kind: 'purchasing',
              label: 'Einkauf',
              state: 'verified',
              grade: 'B',
              contactExternalId: 'K-' + i,
            })
          : j === 1 && i < 698
            ? fact('email', {
                kind: 'email',
                label: 'Direct',
                state: 'direct',
                grade: 'B',
                contactExternalId: 'K-' + i,
                address: 'person' + i + '@example.invalid',
              })
            : j === 2 && i % 2 === 0
              ? fact('programme', {
                  kind: 'program',
                  label: 'Drawing-part programme',
                  state: 'verified',
                  grade: 'B',
                })
              : fact('profile-' + j),
      ),
    })),
    events: Array.from({ length: 830 }, (_, i) => ({
      externalId: 'E-' + i,
      companyExternalId: 'F-' + (i % 815),
      companyName: 'Synthetic firm ' + (i % 815),
      at: '2026-12-24T11:00',
      dateLabel: '24.12.2026',
      kind: 'EIN',
      title: 'Synthetic event',
      summary: 'Synthetic only',
      proof: 'ORIGINAL',
      assignment: 'VERKNÜPFT',
      gmailId: i === 0 ? 'abcdef1234567890' : i === 1 ? 'abcdef1234567891' : '',
      threadId: '',
      labels: [i === 0 ? '|BOUNCE|' : i === 1 ? '|AWAY|' : 'Interesse'],
      source: 'https://example.invalid',
      detail: '',
      taskReference: '',
      hints: [],
      people: Array.from({ length: i < 41 ? 2 : 1 }, (_, j) => ({
        externalId: 'P-' + i + '-' + j,
        contactExternalId: 'K-' + ((i + j) % 698),
        companyExternalId: 'F-' + ((i + j) % 698),
        role: j ? 'CC' : 'VON',
        name: 'Synthetic Person ' + ((i + j) % 698),
        detail: 'Einkauf',
        proof: 'Source test',
        source: '',
      })),
    })),
  };
}
