import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import { useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { MailChat } from '../../client/pages/settings/office-mail-chat.js';
import { previewConfig } from '../../client/pages/settings/office-preview-config.js';
import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';

const namespace = 'office-mail-preview-fixture';
const i18n = new I18nRuntime({
  defaultLocale: 'de-DE',
  locales: ['de-DE'],
  applicationNamespace: namespace,
});
i18n.registerApplicationNamespace(namespace, { 'de-DE': async () => ({}) });
await i18n.init();
const sample = previewConfig({
  primary: 'North Works',
  second: 'South Works',
  num: 'K-17',
  code: 'PO 4719',
  account: 'mail-account',
  scope: 'north-range',
  brand: 'Synthetische Werkstatt',
  forward: 'long-forward-recipient@a-synthetic-partner-name.example.test',
  signature: 'Werkstatt',
  allowPrice: '1',
});
const letters = [
  {
    id: 'M-82',
    subject: 'Bestellung Nord',
    address: 'north@buyer.example.test',
  },
  {
    id: 'M-83',
    subject: 'Bestellung Süd',
    address: 'south@buyer.example.test',
  },
];
const profile = {
  data: {
    profileId: 'fixture',
    revision: 1,
    proof: {
      kind: 'proposal',
      target: {
        tableId: 'orders',
        fieldId: 'date',
        rowId: 'line-2',
        value: '2027-01-12',
      },
      original: {
        sender: letters[0].address,
        messageId: 'M-82',
        tenantId: 'tenant',
        receivedAt: Date.UTC(2026, 11, 18),
        numberRangeId: sample.scope,
        accountId: sample.account,
        documentId: 'doc-a',
        location: 'page-2',
        customerNumber: 'K-17',
      },
      relationshipId: 'relationship',
      companyId: 'company',
      contactId: 'contact',
      orderId: 'order',
      confirmedDate: '2027-01-10',
    },
  },
} as ComponentProps<typeof MailChat>['profile'];

export function Fixture() {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState('1');
  return (
    <main id='ak9' data-open=''>
      <button onClick={() => setOpen(true)}>Fachchat öffnen</button>
      {open && (
        <MailChat
          launch={
            <button onClick={() => setRead('0')}>Leserecht entziehen</button>
          }
          profileName={sample.brand}
          question={false}
          sourceBlocked={false}
          navigate={() => {}}
          letters={letters}
          sample={{ ...sample, read }}
          selection={['M-82']}
          profile={profile}
          close={() => {
            setOpen(false);
            requestAnimationFrame(() =>
              document.querySelector('button')?.focus(),
            );
          }}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <I18nProvider runtime={i18n}>
    <Fixture />
  </I18nProvider>,
);
