import '../../client/styles.css';
import { renderWithApp } from '@nocobase/app-testing/client';
import type { OfficeClient } from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import Inbox from '../../client/pages/assignment-preview/Inbox.js';

const profiles = ['Einkauf', 'Vertrieb'].map((name, i) => ({
  ...blankProfile,
  id: 'p' + i,
  scope: 'mandate',
  name,
  draft: false,
  accounts: ['account'],
}));
const catalog = {
  profiles,
  scopes: [{ id: 'mandate', name: 'Mandat' }],
  accounts: [{ id: 'account', name: 'Privat' }],
  companies: [],
  contacts: [],
};
const rows = Array.from({ length: 8 }, (_, i) => ({
  id: 'm' + i,
  account: 'account',
  revision: 'r1',
  sender: 'Synthetisches Archiv',
  address: 'archiv@example.test',
  alias: 'Privat',
  subject: 'Prüfung ' + (i + 1),
  received: '2026-01-05T10:00:00Z',
  ambiguous: false,
}));
const grouped = Array.from({ length: 22 }, (_, index) => ({
  ...rows[0],
  id: 'g' + index,
  subject: 'Beleg ' + (index + 1),
  operationId: 'group',
  groupSize: 22,
  move: {
    from: {
      profileId: 'p0',
      profileRevision: 0,
      account: 'account',
      operationId: 'group',
      groupVersion: 'v1',
    },
    targets: [],
  },
}));
const all = [
  ...rows,
  ...Array.from({ length: 19 }, (_, i) => ({
    ...rows[0],
    id: 'h' + i,
    subject: 'Einzelpost ' + (i + 1),
  })),
  ...grouped,
];
const api = {
  catalog: async () => catalog,
  detail: async (id: string) => ({
    ...rows.find((row) => row.id === id),
    body: 'Synthetische Originalnachricht',
    replyTo: 'archiv@example.test',
    profiles,
    matches: [],
  }),
  list: async ({ search }: { search?: string }) => ({
    rows: rows.filter((row) => row.subject.includes(search ?? '')),
    count: 8,
    asOf: rows[0].received,
    complete: true,
  }),
  history: async (id: string) => (id === 'p0' ? all : []),
  assignedMail: async ({ id }: { id: string }) => {
    const row = all.find((item) => item.id === id);
    if (!row || id === 'g20') throw Object.assign(Error(), { status: 403 });
    return {
      ...row,
      body: 'Original zu ' + row.subject,
      profile: { id: 'p0', name: 'Einkauf' },
      actions: [],
    };
  },
} as unknown as OfficeClient;
document.documentElement.lang = 'de-DE';
await renderWithApp(<Inbox api={api} />, { locale: 'de-DE' });
