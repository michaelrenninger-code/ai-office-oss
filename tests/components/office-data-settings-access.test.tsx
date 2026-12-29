import '../setup/office-server-bytes.js';
import { randomUUID } from 'node:crypto';
import { defineClientPlugin } from '@nocobase/app-client/plugins';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import authorization, {
  type AuthorizationClient,
  useAuthorizationClient,
} from '@nocobase/app-plugin-authorization/client';
import i18n from '@nocobase/app-plugin-i18n/client';
import { renderWithApp } from '@nocobase/app-testing/client';
import { createTestApp } from '@nocobase/app-testing/server';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Routes, useNavigate } from 'react-router';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { pagePermissionTitles } from '../../client/pages/settings/page-permission-titles.js';
import { permissionPageCatalog } from '../../client/pages/settings/permission-catalog.js';
import { permissionWorkspaceSelection } from '../../client/pages/settings/permission-workspace.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import {
  filterRouteTree,
  useRouteNavigation,
} from '../../client/routing/route-navigation.js';
import { renderRouteTree } from '../../client/routing/route-tree.js';
import { withSettingsShell } from '../../client/routing/settings-shell.js';
import runtime from '../../client/runtime.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

const cases = [
  {
    name: 'settingsRoles',
    path: '/settings/roles',
    resource: { type: 'settings', id: 'authorization.permission-sets' },
    action: 'read',
    reads: ['/authorization/permissionSets'],
  },
  {
    name: 'crm-settings',
    path: '/settings/general',
    resource: { type: 'settings', id: 'crm' },
    action: 'manage',
    reads: ['/systemSettings'],
  },
  {
    name: 'databaseExplorer',
    path: '/settings/database-explorer',
    resource: { type: 'page', id: 'database-explorer' },
    action: 'access',
    reads: [
      '/databaseExplorer/connections',
      '/databaseExplorer/connections/main/collections',
      '/databaseExplorer/connections/main/collections/crmCompanies',
      '/databaseExplorer/connections/main/collections/crmCompanies/physicalSchema',
    ],
  },
];
const load = { timeout: 10_000 };
const sessionFixture = defineClientPlugin({
  packageName: '@nocobase/app-plugin-authentication',
  reactProviders: [
    { name: 'authentication', component: AuthenticationProvider },
  ],
});

it('opens registered Office data settings and revokes each open surface without revoking its siblings', async ({
  onTestFinished,
}) => {
  register();
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const app = await createTestApp({
    createServer: createStandaloneServer,
    env: { ...process.env, NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    config: {
      app: { publicOrigin: 'http://localhost' },
      auth: {
        secret: 'test-auth-secret-at-least-32-characters',
        trustedOrigins: ['http://localhost'],
      },
      users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    },
  });
  onTestFinished(() => app.close());
  const root = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'office-data-settings@example.test',
    password: 'synthetic-settings-member-password',
  };
  const created = await root.fetch('/users', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Origin: 'http://localhost',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify({ ...credentials, name: 'Office settings reader' }),
  });
  expect(created.status).toBe(201);
  const viewer = await signIn(app, credentials);
  const sets =
    app.application.container.resolve(authorizationToken).permissionSets;
  const key = 'fixture-office-data-settings';
  const title = 'Isolated office settings role';
  const grants = cases.map(({ resource, action }) => ({
    resource,
    actions: [{ action }],
  }));
  await sets.create({ key, title, grants });
  await sets.assign({
    permissionSet: key,
    subject: { type: 'user', id: viewer.user.id },
  });

  const manageSettings = {
    resource: { type: 'crm', id: 'settings' },
    actions: [{ action: 'manage' }],
  };
  await sets.update(key, { key, title, grants: [...grants, manageSettings] });
  const registered = (await resolveAppRuntime(runtime)).routes;
  const names = new Set(['settingsHome', ...cases.map(({ name }) => name)]);
  const routes = withSettingsShell(
    filterRouteTree(registered, (route) => names.has(route.name)),
  );
  const reads: string[] = [];
  let authz!: AuthorizationClient;
  let cache!: QueryClient;
  function Pages() {
    const navigate = useNavigate();
    authz = useAuthorizationClient();
    cache = useQueryClient();
    const access = useRouteNavigation(routes);
    return (
      <RouteTreeProvider routes={routes} access={access}>
        <button type='button' onClick={() => void navigate('/settings')}>
          Return to Office
        </button>
        <Routes>{renderRouteTree(routes)}</Routes>
      </RouteTreeProvider>
    );
  }
  const nativeSession = await viewer.fetch('/auth/get-session');
  expect(nativeSession.status).toBe(200);
  const session = { data: await nativeSession.json() };
  const view = await renderWithApp(<Pages />, {
    route: '/settings',
    locale: 'en-US',
    application: { namespace: 'crm', resources: enUS },
    plugins: [
      sessionFixture(),
      authorization({
        pageCatalog: permissionPageCatalog,
        workspace: permissionWorkspaceSelection,
        pageTitles: pagePermissionTitles,
      }),
      i18n(),
    ],
    strictTranslations: false,
    cookie: viewer.cookie,
    server: {
      publicBasePath: app.publicBasePath,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        reads.push(path);
        if (request.method !== 'GET' && request.method !== 'HEAD')
          throw new Error('Unexpected browser write ' + path);
        return app.fetch(request);
      },
    },
    services: (clientApp) => {
      clientApp.container.instance(authenticationClientToken, {
        getSession: async () => session,
        useSession: { get: () => session, subscribe: () => () => {} },
      });
    },
  });
  onTestFinished(() => view.unmount());

  const user = userEvent.setup();
  const search = async () => {
    await user.click(
      await screen.findByRole('button', { name: 'Suchen' }, load),
    );
    return await screen.findByRole('dialog', {}, load);
  };
  const link = (dialog: HTMLElement, path: string) =>
    within(dialog)
      .queryAllByRole('link')
      .find((candidate) =>
        new URL((candidate as HTMLAnchorElement).href).pathname.endsWith(path),
      );
  const covered: typeof grants = [];
  for (const [index, target] of cases.entries()) {
    const dialog = await search();
    const entry = link(dialog, target.path);
    if (!entry) throw new Error('Missing Office link for ' + target.name);
    const start = reads.length;
    await user.click(entry);
    await waitFor(() => {
      expect(
        reads.slice(start).some((path) => path.endsWith(target.reads[0])),
      ).toBe(true);
    }, load);
    let shown: HTMLElement;
    switch (target.name) {
      case 'settingsRoles':
        shown = await screen.findByText(title, {}, load);
        break;
      case 'crm-settings':
        shown = await screen.findByText(
          'Stalled leads return to the lead pool',
          {},
          load,
        );
        break;
      default: {
        await user.type(
          await screen.findByRole(
            'searchbox',
            { name: /Search by table name/ },
            load,
          ),
          'compan',
        );
        const table = await screen.findByRole(
          'link',
          { name: /crm.?companies/i },
          load,
        );
        await user.click(table);
        shown = await screen.findByText('name', { exact: true }, load);
        const collection = await viewer.fetch(target.reads[2]);
        expect(collection.status).toBe(200);
        // Explorer metadata access does not imply access to CRM rows.
        expect((await viewer.fetch('/companies')).status).toBe(403);
        const { data } = await collection.json();
        expect(data.collection.collection.fields).toEqual(
          expect.arrayContaining([expect.objectContaining({ name: 'name' })]),
        );
      }
    }
    expect(shown).toBeVisible();

    const remaining = () => grants.filter((grant) => !covered.includes(grant));
    if (target.name === 'crm-settings') {
      // The Office link uses a settings-item grant, while the registered
      // data endpoint checks the separate CRM capability. Exercise the
      // still-mounted target when the endpoint becomes forbidden.
      await sets.update(key, { key, title, grants: remaining() });
      expect((await viewer.fetch('/systemSettings')).status).toBe(403);
      await act(async () => {
        authz.invalidate();
        await cache.invalidateQueries({
          queryKey: ['crm', viewer.user.id, 'accessRevision'],
        });
      });
      await screen.findByRole('heading', { name: 'Access denied' }, load);
      expect(shown).not.toBeInTheDocument();
    }
    covered.push(grants[index]);
    await sets.update(key, {
      key,
      title,
      grants: index === 0 ? [...remaining(), manageSettings] : remaining(),
    });
    await act(async () => authz.invalidate());
    await screen.findByRole('heading', { name: 'Access denied' }, load);
    expect(shown).not.toBeInTheDocument();
    for (const read of target.reads) {
      const { status } = await viewer.fetch(read);
      expect({ read, status }).toEqual({ read, status: 403 });
    }
    for (const sibling of cases.slice(index + 1))
      expect((await viewer.fetch(sibling.reads[0])).status).toBe(200);

    await user.click(screen.getByRole('button', { name: 'Return to Office' }));
    const current = await search();
    expect(link(current, target.path)).toBeUndefined();
    for (const sibling of cases.slice(index + 1))
      expect(link(current, sibling.path)).toBeDefined();
    await user.keyboard('{Escape}');
  }
}, 60_000);
