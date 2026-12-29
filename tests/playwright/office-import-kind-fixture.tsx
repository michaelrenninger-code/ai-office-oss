import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  NativeSelect,
  NativeSelectOption,
} from '../../client/components/ui/native-select.js';
import { blankProfile } from '../../client/c-transfer.js';
import type { Catalog, Profile } from '../../client/c-contract.js';
import ImportPanel from '../../client/pages/profile-preview/ImportPanel.js';
import '../../client/styles.css';

const i18n = new I18nRuntime({
  defaultLocale: 'de-DE',
  locales: ['de-DE'],
  applicationNamespace: 'test',
});
await i18n.init();
const scope = 'test';
const catalog: Catalog = {
  profiles: [],
  accounts: [],
  scopes: [{ id: scope, name: 'Test' }],
  companies: [{ scope, id: 'A', name: 'Beispielfirma' }],
  contacts: ['eins', 'zwei', 'gesperrt', 'fremd'].map((id) => ({
    id,
    scope: id === 'fremd' ? 'other' : scope,
    companyId: 'A',
    email: (id === 'gesperrt' ? 'gesperrt' : 'geteilt') + '@example.test',
    name: 'Testkontakt ' + id,
  })),
};
const empty = (id: string): Profile => ({
  ...blankProfile,
  scope,
  id,
  name: 'Privat',
  excluded: ['gesperrt@example.test'],
});
export function Fixture() {
  const [id, setId] = useState('one');
  const [drafts, setDrafts] = useState([empty('one'), empty('two')]);
  const [changes, setChanges] = useState<Partial<Profile>[]>([]);
  return (
    <main className='p-4'>
      <NativeSelect
        aria-label='Testprofil'
        value={id}
        onChange={(event) => setId(event.currentTarget.value)}
      >
        {drafts.map((profile) => (
          <NativeSelectOption key={profile.id} value={profile.id}>
            {profile.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <div className='desk-relevance grid min-w-0 gap-4'>
        <ImportPanel
          disabled={false}
          catalog={catalog}
          profile={drafts.find((profile) => profile.id === id)!}
          patch={(change) => {
            setChanges((previous) => [...previous, change]);
            setDrafts((previous) =>
              previous.map((profile) =>
                profile.id === id ? { ...profile, ...change } : profile,
              ),
            );
          }}
        />
      </div>
      <output aria-label='Änderungen' className='break-all'>
        {JSON.stringify(changes)}
      </output>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(
  <I18nProvider runtime={i18n}>
    <Fixture />
  </I18nProvider>,
);
