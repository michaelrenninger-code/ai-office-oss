import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import '../../client/pages/settings/flow-workspace.css';
import '../../client/pages/settings/office-areas.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  authenticationClientToken,
  AuthenticationProvider,
} from '@nocobase/app-plugin-authentication/client';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { Shell } from './office-test-shell.jsx';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import { Link, useLocation, useNavigate } from 'react-router';
import en from '../../client/locales/en-US.ts';
export function Editor() {
  const navigate = useNavigate();
  const { search } = useLocation();
  return (
    <div className='office-surface pointer' data-section='0' data-workspace=''>
      <OfficeFlows
        subject={new URLSearchParams(search).get('subject')}
        returnToSubject={navigate}
        workspace
        profileId='north'
        profileName='Northern office'
        profile={<span>Northern office</span>}
        tools={<></>}
        brand={<></>}
        modules={<></>}
        close={() => navigate('/contacts')}
        openHistory={() => {
          throw Error('unused');
        }}
      />
    </div>
  );
}
const resource = { type: 'settings', id: 'crm' };
const routes = [
  {
    name: 'settingsHome',
    path: '/settings',
    surface: 'systemSettings',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
  },
  ...['schedules', 'crm-settings'].map((name) => ({
    name,
    path: '/settings/' + name,
    surface: 'systemSettings',
    navigation: { title: name },
    authz: { resource, action: 'manage' },
    componentLoader: async () => ({ default: () => null }),
  })),
  {
    name: 'crm-contacts',
    path: '/contacts',
    navigation: { title: 'Directory' },
    authz: 'skip',
    componentLoader: async () => ({
      default: () => (
        <>
          <h1>Local directory</h1>
          <Link to='/ablaeufe'>Open authorized flows</Link>
        </>
      ),
    }),
  },
  {
    name: 'office-flows',
    path: '/ablaeufe',
    navigation: { title: 'Flow library' },
    authz: { resource, action: 'manage' },
    componentLoader: async () => ({ default: Editor }),
  },
].map((r) => ({
  ...r,
  id: r.name,
  source: 'application',
  packageName: 'crm',
  auth: 'required',
}));
const session = () => ({
  data: { user: { id: 'local' }, session: { id: 'local' } },
});
let allowed = !location.search.includes('denied');
let pending;
const data = {
  workspace: {},
  'systemSettings/officeDirectory': [],
  'workspace/accessRevision': 'test',
  'systemSettings/officeFlows': [],
  'systemSettings/officeTables': [],
  'users/me/preferences': {},
  'systemSettings/officeProfile': {
    profileId: 'north',
    model: { tables: [] },
    revision: 1,
  },
};
window.calls = [];
await renderWithApp(
  <AuthenticationProvider>
    <Shell routes={routes} />
  </AuthenticationProvider>,
  {
    namespace: 'crm',
    application: {
      namespace: 'crm',
      resources: {
        ...en,
        Directory: 'Directory',
        'Flow library': 'Flow library',
      },
    },
    fetch: answerApi(async ({ path, method, json }) => {
      if (
        window.askLocal &&
        method === 'POST' &&
        path === 'systemSettings/officeFlows/proposal/develop'
      ) {
        const context = 'local-question';
        const ok =
          json.definition?.profileId === 'north' &&
          (!json.goal ||
            (json.goal === 'Local request' &&
              json.context === context &&
              !json.resolution));
        window.calls.push({ method, path, ok });
        if (!ok) throw Error('Unexpected request');
        return {
          data: {
            version: 1,
            context,
            options: [],
            configured: [],
            effective: [],
            ...(json.goal
              ? {
                  status: 'blocked',
                  reason: 'Which local field?',
                  clarification: { id: 'local', kind: 'scope' },
                }
              : { status: 'catalog' }),
          },
        };
      }
      const ok =
        method === 'GET' &&
        (path === 'authorization/permissions' || Object.hasOwn(data, path));
      window.calls.push({ method, path, ok });
      if (!ok) throw Error(method + ' ' + path);
      if (path === 'authorization/permissions') {
        await pending;
        return {
          data: {
            unrestricted: false,
            permissions: [
              { resource, actions: ['manage'] },
              ...(allowed
                ? [
                    {
                      resource: { type: 'crm', id: 'settings' },
                      actions: ['manage'],
                    },
                  ]
                : []),
            ],
          },
        };
      }
      return { data: data[path] };
    }),
    services: (app) => {
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      });
      app.container.singleton(authorizationClientToken, (r) => {
        const client = new AuthorizationClient(r.resolve(apiClientToken));
        window.recheck = () => {
          pending = new Promise((resolve) => {
            window.finish = (value) => {
              allowed = value;
              resolve();
            };
          });
          client.invalidate();
        };
        return client;
      });
    },
  },
);
