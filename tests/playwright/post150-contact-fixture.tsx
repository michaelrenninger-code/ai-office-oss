import '../../client/styles.css';
import { renderWithApp } from '@nocobase/app-testing/client';
import { useState } from 'react';
import { blankProfile } from '../../client/c-transfer.js';
import type {
  Catalog,
  MailDetail,
  Profile,
  Selection,
} from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import { InboxDecision } from '../../client/pages/assignment-preview/InboxDecision.js';

const t = inboxText('de-DE');
const profile: Profile = {
  ...blankProfile,
  id: 'profile',
  scope: 'mandate',
  name: 'Kanzleipost',
  revision: 1,
  accounts: ['account'],
  contacts: ['buyer-a', 'buyer-b'],
  companies: ['company'],
  labels: [
    {
      id: 'type-a',
      name: 'Kanzleiperson',
      kind: 'contact',
      color: 'sand',
      icon: 'user',
      related: [],
      active: true,
    },
  ],
  draft: false,
};
const catalog: Catalog = {
  profiles: [profile],
  writeScopes: [profile.scope],
  scopes: [{ id: profile.scope, name: 'Mandat' }],
  accounts: [{ id: 'account', name: 'Postfach' }],
  contacts: ['buyer-a', 'buyer-b'].map((id, i) => ({
    id,
    name: 'Synthetische Kanzleiperson ' + (i ? 'B' : 'A'),
    scope: profile.scope,
    companyId: 'company',
    email: 'archive@example.test',
  })),
  companies: [
    { id: 'company', scope: profile.scope, name: 'Synthetische Kanzlei' },
  ],
};
const mail: MailDetail = {
  id: 'mail',
  revision: 'r1',
  sender: 'Archiv',
  address: 'archive@example.test',
  subject: 'Bestellung',
  received: '2027-01-05T10:00:00Z',
  account: 'account',
  alias: 'Ablage',
  ambiguous: false,
  body: 'Synthetischer Text',
  replyTo: 'archive@example.test',
  profiles: [profile],
  matches: [],
};

export function Fixture() {
  const [draft, setDraft] = useState<Selection>({
    id: mail.id,
    revision: mail.revision,
    profileId: profile.id,
    profileRevision: profile.revision,
    afterAssignment: 'receipt',
  });
  const noop = () => undefined;
  return (
    <section
      className='mail-desk mx-auto max-w-[46rem] p-3'
      data-office-region='page'
    >
      <div className='desk-side p-3'>
        <InboxDecision
          profile={profile}
          mail={mail}
          catalog={catalog}
          draft={draft}
          change={(patch) => setDraft((current) => ({ ...current, ...patch }))}
          ready
          pending={false}
          preview={noop}
          confirm={noop}
          back={noop}
          later={noop}
          onMore={noop}
          onNext={noop}
          date={(value) => value}
          t={t}
        />
      </div>
    </section>
  );
}

document.documentElement.lang = 'de-DE';
await renderWithApp(<Fixture />, { locale: 'de-DE' });
