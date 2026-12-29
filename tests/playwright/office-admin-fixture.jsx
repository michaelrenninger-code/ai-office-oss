import '../../client/styles.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { authorizationSettingsProvider } from '/node_modules/@nocobase/app-plugin-authorization/client/service-provider.ts';
import { defineClientPlugin } from '@nocobase/app-client/plugins';
import { Route, Routes } from 'react-router';
import Users from '../../client/overrides/@nocobase/app-plugin-users/pages/users/users.tsx';
import UserForm from '/node_modules/@nocobase/app-plugin-users/client/pages/users/user-form.tsx';
import Roles from '/node_modules/@nocobase/app-plugin-authorization/client/settings/roles.tsx';
import Keys from '/node_modules/@nocobase/app-plugin-api-keys/client/pages/personal-keys.tsx';
import en from '../../client/locales/en-US.ts';
import users from '/node_modules/@nocobase/app-plugin-users/client/locales/en-US.ts';
import authz from '/node_modules/@nocobase/app-plugin-authorization/client/locales/en-US.ts';
import keys from '/node_modules/@nocobase/app-plugin-api-keys/client/locales/en-US.ts';
const admin = !location.search.includes('reader');
const session = {
  data: { session: { id: 'local' }, user: { id: admin ? 'admin' : 'reader' } },
};
const alice = {
  id: 'alice',
  name: 'Alice',
  email: 'alice@example.test',
  disabledAt: null,
  roleScopes: { app: ['review'] },
};
const roles = [{ key: 'review', title: 'Review team', unrestricted: false }];
const responses = {
  'authorization/permissions': {
    data: {
      unrestricted: admin,
      permissions: admin
        ? []
        : [
            {
              resource: { type: 'user', id: '*' },
              actions: ['read'],
            },
            {
              resource: {
                type: 'settings',
                id: 'authorization.permission-sets',
              },
              actions: ['read'],
            },
          ],
    },
  },
  'authorization/permissionSets': { data: roles },
  'users/options': {
    data: {
      roleScopes: [
        {
          key: 'app',
          label: 'Roles',
          selection: 'multiple',
          requiredOnCreate: true,
          options: [{ value: 'review', label: 'Review team' }],
        },
      ],
    },
  },
  'users/invitations': {
    data: [
      {
        id: 'p',
        email: 'pending@example.test',
        invitedBy: { name: 'Alice' },
        summary: [],
        expiresAt: '2030-01-01T00:00:00Z',
        status: 'pending',
      },
    ],
  },
  'users/alice': { data: alice },
  users: { data: [alice], meta: { total: 1 } },
  apiKeys: {
    data: [
      {
        id: 'sample',
        name: 'Example only',
        description: null,
        start: null,
        enabled: true,
        createdAt: '2026-01-01T00:00:00Z',
        expiresAt: null,
        lastUsedAt: null,
        scope: null,
        permissions: null,
      },
    ],
    meta: { mayCreate: admin },
  },
};
const mod = location.pathname.startsWith('/settings/users')
  ? 'users'
  : location.pathname.endsWith('roles')
    ? 'authorization'
    : 'api-keys';
const ns = '@nocobase/app-plugin-';
const settings = defineClientPlugin({
  packageName: 'fixture-settings',
  serviceProviders: [authorizationSettingsProvider({})],
});
window.calls = [];
await renderWithApp(
  <AuthenticationProvider>
    <Routes>
      <Route path='/settings/users' element={<Users />}>
        <Route path='create' element={<UserForm />} />
        <Route path=':userId/edit' element={<UserForm />} />
      </Route>
      <Route path='/settings/roles' element={<Roles />}>
        <Route path=':key/edit' element={null} />
      </Route>
      <Route path='/me/api-keys' element={<Keys />} />
    </Routes>
  </AuthenticationProvider>,
  {
    route: location.pathname,
    namespace: ns + mod,
    plugins: [settings()],
    application: { namespace: 'crm', resources: en },
    namespaces: Object.fromEntries(
      Object.entries({ users, authorization: authz, 'api-keys': keys }).map(
        ([name, value]) => [
          ns + name,
          { 'en-US': async () => ({ default: value }) },
        ],
      ),
    ),
    fetch: answerApi(({ method, path }) => {
      const ok = method === 'GET' && Object.hasOwn(responses, path);
      window.calls.push({ method, path, ok });
      if (!ok) throw Error(method + ' ' + path);
      return responses[path];
    }),
    services: (app) => {
      app.container.instance(authenticationClientToken, {
        getSession: async () => session,
        useSession: { get: () => session, subscribe: () => () => {} },
      });
      app.container.singleton(
        authorizationClientToken,
        (r) => new AuthorizationClient(r.resolve(apiClientToken)),
      );
    },
  },
);
