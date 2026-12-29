import DefaultAccess from '@nocobase/app-plugin-authz-default-access/client';
import Sharing from '@nocobase/app-plugin-authz-sharing-rules/client';
import Restrictions from '@nocobase/app-plugin-authz-restriction-rules/client';
import DataRules from '/node_modules/@nocobase/app-plugin-authorization/client/settings/data-rules.tsx';
import Check from '../../client/overrides/@nocobase/app-plugin-authorization/permission-check.js';
import { lazy } from 'react';
import { loadRoleEditor } from '../../client/role-editor-loader.js';
import { authenticationClientSettingsToken } from '/node_modules/@nocobase/app-plugin-authentication/client/tokens.ts';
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
import Roles from '/node_modules/@nocobase/app-plugin-authorization/client/settings/roles.tsx';
import RoleForm from '/node_modules/@nocobase/app-plugin-authorization/client/settings/role-form.tsx';
import Systems from '/node_modules/@nocobase/app-plugin-api-keys/client/pages/system-keys.tsx';
import Rules from '/node_modules/@nocobase/app-plugin-api-keys/client/pages/key-rules.tsx';
import Members from '/node_modules/@nocobase/app-plugin-api-keys/client/pages/member-keys.tsx';
import Security from '/node_modules/@nocobase/app-plugin-authentication/client/pages/account-security-page.tsx';
import Methods from '/node_modules/@nocobase/app-plugin-authentication/client/pages/authentication-settings-page.tsx';
import Sso from '/node_modules/@nocobase/app-plugin-authentication/client/pages/sso-guide-page.tsx';
import Passkeys from '/node_modules/@nocobase/app-plugin-authentication/client/pages/passkey-guide-page.tsx';
import TwoFactor from '/node_modules/@nocobase/app-plugin-authentication/client/pages/two-factor-guide-page.tsx';
import en from '../../client/locales/en-US.ts';
import authentication from '/node_modules/@nocobase/app-plugin-authentication/client/locales/en-US.ts';
import authorization from '/node_modules/@nocobase/app-plugin-authorization/client/locales/en-US.ts';
import keys from '/node_modules/@nocobase/app-plugin-api-keys/client/locales/en-US.ts';
export const EditRole = lazy(loadRoleEditor);
const admin = !location.search.includes('reader');
const resource = { type: 'sample', id: 'directory' };
const role = {
  key: 'review',
  title: 'Review team',
  revision: 'synthetic',
  unrestricted: false,
  grants: [{ resource, actions: [{ action: 'read' }] }],
};
const catalog = {
  sections: [
    {
      name: 'business',
      title: 'Business',
      order: 1,
      subsections: [
        {
          name: 'sample',
          title: 'Sample',
          resources: [
            {
              ...resource,
              title: 'Directory example',
              actions: [
                { name: 'read', title: 'Read sample' },
                { name: 'update', title: 'Update sample' },
              ],
            },
          ],
        },
      ],
    },
  ],
  subjectTypes: [],
  recordAccess: [],
  collections: [],
};
const origin = { path: 'synthetic', source: 'default' };
const setting = (value) => ({ value, origin });
const config = {
  issues: [],
  app: {
    publicOrigin: setting(null),
    authBasePath: '/api/auth',
    authBaseUrl: null,
  },
  methods: [],
  signInPage: { password: true, signUp: false, forgotPassword: false },
  registration: {
    selfSignUp: setting(false),
    autoSignIn: setting(false),
    requireEmailVerification: setting(false),
  },
  password: { minLength: setting(12), maxLength: setting(80), username: null },
  passwordReset: {
    available: false,
    passwordSignIn: true,
    enabled: setting(false),
    customSender: false,
    sender: { configured: false, origin, kind: 'none' },
    publicOrigin: false,
  },
  session: {
    expiresIn: setting(86400),
    updateAge: setting(3600),
    storage: setting('database'),
    cookieCache: setting(false),
    cookie: { secure: true, sameSite: 'lax', httpOnly: true, origin },
  },
  security: {
    signingKeys: {
      kind: 'authSecret',
      origin,
      versions: [],
      currentVersion: null,
      legacySecret: false,
    },
    encryptOAuthTokens: setting(true),
    rateLimit: { enabled: true, window: 60, max: 30, origin },
  },
};
const account = { id: 'reader', name: 'Sample', email: 'sample@example.test' };
const device = {
  id: 'device',
  token: 'example-only',
  updatedAt: '2026-01-01T10:00:00Z',
};
const summary = {
  id: 'example',
  identityId: 'service',
  name: 'Example service',
  description: null,
  start: null,
  enabled: true,
  createdAt: device.updatedAt,
  expiresAt: null,
  lastUsedAt: null,
  scope: null,
  permissions: { grants: [] },
  owner: null,
  managedBy: null,
  createdById: null,
};
const responses = {
  'authorization/permissions': {
    data: {
      unrestricted: admin,
      permissions: admin
        ? []
        : ['authorization.permission-sets', 'apiKeys'].map((id) => ({
            resource: { type: 'settings', id },
            actions: ['read'],
          })),
    },
  },
  'authorization/permissionSets': { data: [role] },
  'authorization/permissionSets/review': { data: role },
  'authorization/permissionSets/options': { data: catalog },
  'authorization/permissionSets/review/assignments': { data: [] },
  'authentication/settings': { data: config },
  'authentication/providers': { data: [] },
  systemApiKeys: { data: [summary], meta: { total: 1 } },
  'apiKeys/rules': {
    data: {
      allowSameAsMe: false,
      personalMaxDays: 90,
      personalDefaultDays: 30,
      idleDisableDays: null,
      idleSince: null,
      saved: true,
    },
  },
  'apiKeys/members': { data: [], meta: { total: 0 } },
};
const membership =
  window.visitInspector || location.search.includes('membership');
const people = [
  { id: 'alex+one', title: 'Alex Example' },
  { id: 'bea', title: 'Bea Example' },
];
if (membership) {
  catalog.subjectTypes = [
    { type: 'user', title: 'User', selection: { type: 'collection' } },
  ];
  const assignment = {
    id: 'local',
    subject: { type: 'user', id: people[0].id },
  };
  responses['authorization/permissionSets'].data.push({
    ...role,
    key: 'observer',
    title: 'Observer team',
  });
  responses['authorization/permissionSets/review/assignments'].data.push(
    assignment,
  );
  responses['authorization/permissionSets/observer/assignments'] = {
    data: [{ ...assignment, id: 'second' }],
  };
}
const inherit = window.visitInspector || location.search.includes('inherit');
if (inherit) {
  for (const path of ['defaultAccess', 'sharingRules', 'restrictionRules'])
    responses['authorization/' + path] = { data: [] };
  const rule = {
    key: 'local',
    title: 'Regional records',
    resource,
    actions: [{ action: 'read' }],
    subjects: [{ type: 'team', id: 'local-group' }],
  };
  responses['authorization/sharingRules'].data = [
    rule,
    {
      ...rule,
      key: 'other',
      title: 'Other team records',
      subjects: [{ type: 'team', id: 'other' }],
    },
  ];
  people.push({ id: 'casey', title: 'Casey Example' });
  responses['authorization/permissionSets'].data = responses[
    'authorization/permissionSets'
  ].data.filter((r) => r.key !== 'observer');
}
const rules = ['default-access', 'sharing-rules', 'restriction-rules'];
const rulePage = rules.some((path) => location.pathname.endsWith('/' + path));
const existing = rulePage && location.search.includes('existing');
if (rulePage) {
  const options = {
    ...catalog,
    collections: [{ name: 'sample', title: 'Synthetic records', fields: [] }],
    subjectTypes: [
      { type: 'user', title: 'User', selection: { type: 'collection' } },
    ],
  };
  for (const path of ['defaultAccess', 'sharingRules', 'restrictionRules']) {
    const defaultRule = path === 'defaultAccess';
    const initial = {
      key: 'sample-rule',
      resource: { type: 'database.collection', id: 'sample' },
      actions: [
        {
          action: 'read',
          selection:
            path === 'sharingRules'
              ? { type: 'records', ids: ['local'] }
              : { type: 'all' },
        },
      ],
      ...(defaultRule
        ? {}
        : {
            title: 'Sample policy',
            reason: 'Previous reason',
            subjects: [{ type: 'user', id: people[0].id }],
          }),
    };
    responses['authorization/' + path] = { data: existing ? [initial] : [] };
    responses['authorization/' + path + '/options'] = { data: options };
  }
  if (!admin)
    responses['authorization/permissions'].data.permissions = rules.map(
      (key) => ({
        resource: { type: 'settings', id: 'authorization.' + key },
        actions: ['read'],
      }),
    );
}
const mod =
  rulePage || location.pathname.includes('/roles')
    ? 'authorization'
    : location.pathname.includes('api-keys')
      ? 'api-keys'
      : 'authentication';
const ns = '@nocobase/app-plugin-';
const route = {
  name: 'sample',
  source: 'application',
  packageName: 'crm',
  path: '/companies',
  navigation: { title: 'crm.entities.companies' },
  authz: { resource: { type: 'page', id: 'sample-list' }, action: 'access' },
  componentLoader: async () => {
    throw Error('Unexpected navigation');
  },
};
const settings = defineClientPlugin({
  packageName: 'fixture-settings',
  serviceProviders: [
    authorizationSettingsProvider({
      pageCatalog: () => ({
        routes: [route],
        navigation: [{ route, children: [] }],
        settings: [],
      }),
    }),
  ],
});
window.calls = [];
let failOnce = location.search.includes('retry');
await renderWithApp(
  <AuthenticationProvider>
    <Routes>
      <Route path='/settings'>
        <Route path='permission-check' element={<Check />} />
      </Route>
      {rulePage &&
        rules.map((path) => (
          <Route
            key={path}
            path={'/settings/' + path}
            element={<DataRules />}
          />
        ))}
      <Route path='/settings/roles' element={<Roles />}>
        <Route path=':key/edit' element={<EditRole />} />
        <Route path='create' element={<RoleForm />} />
      </Route>
      <Route path='/settings/api-keys' element={<Systems />}>
        <Route path='rules' element={<Rules />} />
        <Route path='members' element={<Members />} />
      </Route>
      <Route path='/me/security' element={<Security />} />
      <Route path='/settings/authentication' element={<Methods />} />
      <Route path='/settings/authentication/sso' element={<Sso />} />
      <Route path='/settings/authentication/passkey' element={<Passkeys />} />
      <Route
        path='/settings/authentication/two-factor'
        element={<TwoFactor />}
      />
    </Routes>
  </AuthenticationProvider>,
  {
    route: rulePage ? location.pathname + location.search : location.pathname,
    namespace: ns + mod,
    plugins: rulePage
      ? [settings(), DefaultAccess(), Sharing(), Restrictions()]
      : [settings()],
    application: { namespace: 'crm', resources: en },
    namespaces: Object.fromEntries(
      Object.entries({ authentication, authorization, 'api-keys': keys }).map(
        ([name, value]) => [
          ns + name,
          { 'en-US': async () => ({ default: value }) },
        ],
      ),
    ),
    fetch: answerApi(({ method, path, query, json }) => {
      if (
        existing &&
        window.changeRule &&
        method === 'GET' &&
        path === 'authorization/sharingRules'
      ) {
        responses[path].data[0] = {
          ...responses[path].data[0],
          title: 'Newer policy',
        };
        window.changeRule = false;
      }
      if (
        existing &&
        admin &&
        method === 'PATCH' &&
        /^authorization\/(defaultAccess|sharingRules|restrictionRules)\/sample-rule$/.test(
          path,
        )
      ) {
        const list = responses[path.slice(0, path.lastIndexOf('/'))].data;
        const saved = { ...list[0], ...json };
        list[0] = saved;
        window.calls.push({ method, path, json, ok: true });
        return { data: saved };
      }
      if (inherit && path.startsWith('authorization/inspector/')) {
        const send = (data) => {
          window.calls.push({ method, path, ok: true });
          return { data };
        };
        if (method === 'GET' && path.endsWith('/options')) return send(catalog);
        if (
          method === 'GET' &&
          path.endsWith('/configuredAccess') &&
          query.subjectType === 'user'
        ) {
          return send(window.inspections[query.subjectId].configured);
        }
        if (method === 'POST' && json.subject.type === 'user') {
          const inspect = (check) => {
            if (
              check.resource.id !== 'directory' ||
              check.resource.type !== 'sample'
            )
              throw Error('Unknown resource');
            return window.inspections[json.subject.id][check.action];
          };
          if (path.endsWith('/batchDecide'))
            return send(
              json.checks.map((check) => ({
                ...check,
                decision: inspect(check),
              })),
            );
          if (path.endsWith('/decide')) return send(inspect(json));
        }
      }
      const ok = method === 'GET' && Object.hasOwn(responses, path);
      window.calls.push({ method, path, ok });
      if (!ok) throw Error(method + ' ' + path);
      if (failOnce && path === 'authentication/settings') {
        failOnce = false;
        return new Response(null, { status: 503 });
      }
      return responses[path];
    }),
    services: (app) => {
      app.container.instance(authenticationClientSettingsToken, {
        signInButtons: [],
      });
      app.container.instance(authenticationClientToken, {
        getSession: async () => ({ data: { user: account, session: device } }),
        listAccounts: async () => ({
          data: [
            { id: 'one', providerId: 'credential', accountId: account.id },
          ],
        }),
        listSessions: async () => ({ data: [device] }),
      });
      app.container.singleton(authorizationClientToken, (r) => {
        const client = new AuthorizationClient(r.resolve(apiClientToken));
        if (window.visitInspector)
          window.refreshAccess = () => client.invalidate();
        if (membership || rulePage) {
          client.resolveSubjects = async (_path, type, ids) =>
            people.filter(
              (person) => type === 'user' && ids.includes(person.id),
            );
          client.listSubjects = async (_path, type, { search = '' }) => {
            const items = people.filter(
              (person) => type === 'user' && person.title.includes(search),
            );
            return { items, total: items.length };
          };
        }
        return client;
      });
    },
  },
);
