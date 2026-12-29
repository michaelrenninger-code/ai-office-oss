import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import '../../client/pages/settings/flow-workspace.css';
import '../../client/pages/settings/office-areas.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  authenticationClientToken,
  AuthenticationProvider,
} from '@nocobase/app-plugin-authentication/client';
import { Button } from '../../client/components/ui/button.js';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import { profileId, versions } from './office-launch-data.js';
import de from '../../client/locales/de-DE.ts';

const session = () => ({
  data: { user: { id: 'local', name: 'Testperson' }, session: { id: 'local' } },
});
const history = new URLSearchParams(location.search).has('empty')
  ? []
  : versions.slice(0, 3).map((version, index) => ({
      ...version,
      active: index === 0,
      ...(index === 0 && { launchBlocked: true }),
      definition: {
        ...version.definition,
        kind: ['automation', 'workflow', 'chat'][index],
        name: ['Eingangsprüfung', 'Projektfreigabe', 'Aktenauskunft'][index],
      },
    }));
const responses = {
  'workspace/accessRevision': 'test',
  'systemSettings/officeFlows': history,
  'systemSettings/officeTables': [],
  'systemSettings/officeProfile': {
    profileId,
    model: { tables: [] },
    revision: 1,
  },
  'users/me/preferences': {},
};
window.unexpected = [];
await renderWithApp(
  <AuthenticationProvider>
    <div className='office-surface pointer' data-section='0' data-workspace>
      <OfficeFlows
        workspace
        subject={new URLSearchParams(location.search).get('subject')}
        returnToSubject={() => {}}
        profileId={profileId}
        profileName='Synthetisches Testprofil'
        profile={
          <Button type='button' variant='ghost' id='fBadge'>
            <span>Synthetisches Testprofil</span>
          </Button>
        }
        tools={<></>}
        brand={<></>}
        modules={<></>}
        close={() => {}}
        openHistory={() => {}}
      />
    </div>
  </AuthenticationProvider>,
  {
    route: location.pathname,
    locale: 'de-DE',
    namespace: 'crm',
    application: { namespace: 'crm', resources: de },
    fetch: answerApi(({ method, path }) => {
      if (method === 'GET' && Object.hasOwn(responses, path))
        return { data: responses[path] };
      window.unexpected.push(method + ' ' + path);
      throw Error(method + ' ' + path);
    }),
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      }),
  },
);
