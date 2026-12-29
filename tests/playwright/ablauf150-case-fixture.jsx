import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import '../../client/pages/settings/office-areas.css';
import '../../client/pages/settings/flow-workspace.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  authenticationClientToken,
  AuthenticationProvider,
} from '@nocobase/app-plugin-authentication/client';
import { CasePanel } from '../../client/pages/settings/office-fall-panel.js';
import { DocumentProbe } from '../../client/pages/settings/office-document.js';
import de from '../../client/locales/de-DE.ts';

const query = new URLSearchParams(location.search);
const locked = query.has('locked');
const documentProbe = query.has('documents');
const letter = {
  account: 'test',
  profile: 'case-profile',
  subject: 'Synthetische Prüfakte',
  purpose: 'Antrag',
  expires: Date.parse('2099-01-01'),
  id: 'akte-a',
  type: 'Anfrage',
  source: 'Absender-' + 'ZusammenhängenderDateititel'.repeat(7),
  version: 'v2',
  section: 'Seite 4',
  day: '2026-03-01',
  required: [],
  deadline: { id: 'Antwort', day: '2026-03-03', state: 'open' },
};
const copy = {
  ...letter,
  id: 'akte-b',
  source: 'Belegkopie.pdf',
  deadline: { ...letter.deadline, day: '2026-03-04' },
};
const other = {
  ...letter,
  id: 'akte-c',
  subject: 'Zweite synthetische Akte',
  source: 'Bericht.pdf',
  section: 'Seite 6',
};
const session = () => ({
  data: { user: { id: 'local' }, session: { id: 'local' } },
});
const flow = {
  flowId: 'test-flow',
  revision: 1,
  definition: { kind: 'workflow', profileId: 'case-profile' },
};
const documentView = (
  <div className='office-surface office-settings'>
    <div id='f7' data-page8='flow'>
      <div id='sheet7' className='p-4'>
        <DocumentProbe version={flow} />
      </div>
    </div>
  </div>
);
const caseView = (
  <div className='office-surface'>
    <div id='ak9' data-open>
      <div className='aTop'>Synthetischer Aktenbereich</div>
      <div className='aRoot'>
        <div className='aNav'>Akte</div>
        <div className='aGrid r-work' data-r9-part='workBody'>
          <section
            aria-label='Akte und Belege'
            className='aWork'
            data-r9-part='workBody'
          >
            <CasePanel
              data={{
                profileId: 'case-profile',
                cases: [letter, copy, other],
                appendCase: () => {},
              }}
              c={{
                account: 'test',
                access: '1',
                read: locked ? '0' : '1',
                crm: '1',
              }}
              view={9}
              results={[]}
              go={() => {}}
              render={() => null}
            />
          </section>
          <section className='aContent' />
        </div>
        <div className='aFoot' />
      </div>
    </div>
  </div>
);
await renderWithApp(
  <AuthenticationProvider>
    {documentProbe ? documentView : caseView}
  </AuthenticationProvider>,
  {
    route: location.pathname + location.search,
    locale: 'de-DE',
    namespace: 'crm',
    application: { namespace: 'crm', resources: de },
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      }),
    fetch: answerApi(({ method, path, json }) => {
      if (method === 'GET' && path === 'workspace/accessRevision')
        return { data: 'local' };
      if (method === 'GET' && path === 'companies')
        return {
          data: [{ id: 'test-company', name: 'Synthetischer Betrieb Nord' }],
        };
      if (
        method === 'POST' &&
        path === 'systemSettings/officeFlows/document' &&
        !json.confirm
      )
        return {
          data: {
            status: 'preview',
            reason: 'Synthetischer Beleg zur Sichtprüfung.',
            items: [{ position: '01', sku: 'PROBE-01', quantity: 2 }],
          },
        };
      throw Error(method + ' ' + path);
    }),
  },
);
