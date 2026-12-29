import '../../client/styles.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import { ControlList } from '../../client/pages/settings/office-control.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import locale from '../../client/locales/de-DE.ts';
const base = fresh('workflow');
base.definition.profileId = 'sample';
base.definition.name = 'Wareneingang';
const history = Array.from({ length: 34 }, (_, index) => ({
  ...base,
  revision: index + 1,
}));
history.push({
  ...fresh('workflow'),
  definition: { ...base.definition, name: 'Angebot prüfen' },
  revision: 1,
});
await renderWithApp(
  <div className='p-3' data-office-control=''>
    <ControlList
      scope='test'
      directory={[
        {
          profileId: 'sample',
          revision: 1,
          name: 'Beispiel',
          kind: 1,
          private: false,
        },
      ]}
      catalog={{
        profiles: [],
        scopes: [],
        accounts: [],
        companies: [],
        contacts: [],
      }}
      history={history}
    />
  </div>,
  {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: locale },
    fetch: answerApi(() => ({ data: {} })),
  },
);
