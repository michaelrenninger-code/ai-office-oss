import '../../client/styles.css';
import { renderWithApp } from '@nocobase/app-testing/client';
import type {
  AssignedMail,
  Catalog,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import Inbox from '../../client/pages/assignment-preview/Inbox.js';

const profile: Profile = {
  ...blankProfile,
  id: 'profile',
  scope: 'mandate',
  name: 'Synthetische Ablage',
  draft: false,
  accounts: ['account'],
};
const catalog: Catalog = {
  profiles: [profile],
  scopes: [{ id: profile.scope, name: 'Mandat' }],
  accounts: [{ id: 'account', name: 'Ablage' }],
  companies: [],
  contacts: [],
};
const mail: AssignedMail = {
  id: 'mail',
  account: 'account',
  revision: 'r1',
  sender: 'Archiv',
  address: 'archive@example.test',
  subject: 'Bestellung mit umfangreichem Anhang',
  received: '2027-01-05T10:00:00Z',
  alias: 'Ablage',
  ambiguous: false,
  profile: { id: profile.id, name: profile.name },
  body: 'Synthetische Originalzeile mit einem Beleg zur eindeutigen Prüfung.\n'.repeat(
    30,
  ),
  actions: [],
  attachments: [
    {
      id: 'file',
      name: 'SynthetischerArchivbeleg'.repeat(7) + '.txt',
      size: 12,
    },
  ],
};
const api = {
  catalog: async () => catalog,
  list: async () => ({
    rows: [],
    count: 0,
    asOf: mail.received,
    complete: true,
  }),
  history: async () => [mail],
  assignedMail: async () => mail,
  assignedAttachment: async () => {
    throw Error('This fixture checks scrolling only');
  },
} as unknown as OfficeClient;

document.documentElement.lang = 'de-DE';
await renderWithApp(<Inbox api={api} />, { locale: 'de-DE' });
