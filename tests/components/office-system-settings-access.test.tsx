import { dirname, join } from 'node:path';
import { apiClientToken, NavigationGuardProvider } from '@nocobase/app-client';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { resolveAppRuntime as resolveClientRuntime } from '@nocobase/app-client/runtime';
import { userAdministrationServiceToken } from '@nocobase/app-plugin-authentication/server';
import { signIn } from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { CachingProvider } from '@nocobase/app-server/caching';
import { DatabaseProvider } from '@nocobase/app-server/database';
import { I18nProvider } from '@nocobase/app-server/i18n';
import { IdGeneratorProvider } from '@nocobase/app-server/id-generator';
import { LoggingProvider } from '@nocobase/app-server/logging';
import { createStandaloneServer } from '@nocobase/app-server/node';
import {
  createAppFromRuntime,
  resolveAppRuntime as resolveServerRuntime,
  startApplicationInScope,
} from '@nocobase/app-server/runtime';
import { SecretsProvider } from '@nocobase/app-server/secrets';
import { renderWithApp } from '@nocobase/app-testing/client';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from 'next-themes';
import {
  Route,
  Routes,
  useNavigate,
  type NavigateFunction,
} from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import clientPlugins from '../../client/plugins.js';
import clientRuntime from '../../client/runtime.js';
import enUS from '../../client/locales/en-US.js';
import SettingsHome from '../../client/pages/settings/settings-home.js';
import { ClientRoute } from '../../client/routing/client-route.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { useRouteNavigation } from '../../client/routing/route-navigation.js';
import serverRuntime from '../../server/runtime.js';

const targets = [
  {
    name: 'authenticationSettings',
    path: '/settings/authentication',
    api: '/authentication/settings',
    heading: 'Authentication',
  },
  {
    name: 'apiKeysSystem',
    path: '/settings/api-keys',
    api: '/systemApiKeys',
    heading: 'API keys',
  },
  {
    name: 'plugins',
    path: '/settings/plugins',
    api: '/foundation/plugins',
    heading: 'Plugins',
  },
] as const;
const plugins = new Set(
  ['authentication', 'authorization', 'api-keys', 'foundation', 'users'].map(
    (name) => '@nocobase/app-plugin-' + name,
  ),
);
const credentials = {
  email: 'system-settings-reader@example.invalid',
  password: 'synthetic-only-office-reader-password',
};

async function isolatedServer() {
  const definition = {
    ...serverRuntime,
    plugins: {
      plugins: serverRuntime.plugins.plugins.filter((plugin) =>
        plugins.has(plugin.packageName),
      ),
    },
    routes: [],
    serviceProviders: [],
  };
  return createTestApp({
    createServer: (options) => {
      if (!options.configPath) throw Error('Expected an isolated config');
      const fixtureDir = dirname(options.configPath);
      const databaseDir = join(fixtureDir, 'database');
      const nativeRuntime: typeof serverRuntime = {
        ...definition,
        resolvePaths: (runtime) => ({ ...runtime.paths, databaseDir }),
      };
      return createStandaloneServer({
        ...options,
        rootDir: process.cwd(),
        basePath: '/main',
        appRuntime: nativeRuntime,
        async createServer(scope) {
          // Ignore inherited overrides so the provisioned SQLite and storage
          // paths remain the only ones the test can use.
          Object.assign(scope, {
            env: {
              NODE_ENV: 'test',
              NOCOBASE_DEV_ISOLATED: 'true',
              APP_STORAGE_DIR: join(fixtureDir, 'storage'),
            },
          });
          const runtime = await resolveServerRuntime(nativeRuntime, scope);
          const app = createAppFromRuntime(runtime);
          app.addServiceProvider(DatabaseProvider);
          app.addServiceProvider(CachingProvider);
          app.addServiceProvider(I18nProvider);
          app.addServiceProvider(IdGeneratorProvider);
          app.addServiceProvider(LoggingProvider);
          app.addServiceProvider(SecretsProvider);
          app.addRuntimeContributions(runtime);
          return startApplicationInScope(scope, app);
        },
      });
    },
    connections: ['main'],
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    config: {
      app: { publicOrigin: 'http://localhost', sampleData: false },
      auth: { secret: 'synthetic-system-settings-access-secret' },
    },
  });
}

function flat(
  routes: readonly AppClientRegisteredRoute[],
): AppClientRegisteredRoute[] {
  return routes.flatMap((route) => [route, ...flat(route.children ?? [])]);
}

it('opens each authorized E09 native settings page and withdraws its link, page and API after revocation', async () => {
  vi.stubEnv('NOCOBASE_DEV_ISOLATED', 'true');
  onTestFinished(() => vi.unstubAllEnvs());
  const server = await isolatedServer();
  try {
    const { routes } = await resolveClientRuntime(clientRuntime);
    const registered = flat(routes);
    const pages = targets.map((target) => {
      const route = registered.find(
        (candidate) => candidate.name === target.name,
      );
      if (!route || !route.componentLoader || !route.navigation)
        throw Error('Missing native route: ' + target.name);
      expect(route.path).toBe(target.path);
      return route;
    });
    const container = server.application.container;
    const users = container.resolve(userAdministrationServiceToken);
    const authz = container.resolve(authorizationToken);
    const person = await users.create({
      name: 'Synthetic reader',
      ...credentials,
    });
    const assignments = [];
    for (const route of pages) {
      const requirement = route.authz;
      if (typeof requirement !== 'object' || !('resource' in requirement))
        throw Error('Expected native read permission: ' + route.name);
      expect(requirement.action).toBe('read');
      const key = 'synthetic-' + route.name.toLowerCase();
      await authz.permissionSets.create({
        key,
        title: route.name,
        grants: [
          {
            resource: requirement.resource,
            actions: [{ action: requirement.action }],
          },
        ],
      });
      assignments.push(
        await authz.permissionSets.assign({
          permissionSet: key,
          subject: { type: 'user', id: person.id },
        }),
      );
    }
    const session = await signIn(server, credentials);
    const appPath = server.publicBasePath.replace(/\/$/u, '');
    const base = appPath + '/api';
    const readCalls: { path: string; status: number }[] = [];
    const otherMethods: string[] = [];
    const readOnly = async (request: Request) => {
      const url = new URL(request.url);
      if (
        url.origin !== 'http://localhost' ||
        !url.pathname.startsWith(base + '/')
      )
        throw Error('Request escaped the isolated application');
      // Office syncs the locale on mount independently of settings access.
      // Acknowledge it in the transport without writing a preference.
      if (request.method === 'PUT' && url.pathname === base + '/i18n/locale')
        return new Response(null, { status: 204 });
      if (request.method !== 'GET') {
        otherMethods.push(request.method + ' ' + url.pathname);
        return new Response(null, { status: 405 });
      }
      request.headers.set('cookie', session.cookie);
      const response = await server.fetch(request);
      readCalls.push({
        path: url.pathname.slice(base.length),
        status: response.status,
      });
      return response;
    };
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      readOnly(
        new Request(
          input instanceof Request
            ? input
            : new URL(String(input), 'http://localhost'),
          init,
        ),
      ),
    );
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: false,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal('WebSocket', undefined);

    let go: NavigateFunction;
    function Surface() {
      go = useNavigate();
      const access = useRouteNavigation(routes);
      return (
        <ThemeProvider>
          <NavigationGuardProvider>
            <RouteTreeProvider routes={routes} access={access}>
              <Routes>
                <Route path='/settings' element={<SettingsHome />} />
                {pages.map((route) => (
                  <Route
                    key={route.id}
                    path={route.path}
                    element={<ClientRoute route={route} />}
                  />
                ))}
              </Routes>
            </RouteTreeProvider>
          </NavigationGuardProvider>
        </ThemeProvider>
      );
    }
    const view = await renderWithApp(<Surface />, {
      route: '/settings',
      application: { namespace: 'crm', resources: { 'en-US': enUS } },
      strictTranslations: false,
      plugins: clientPlugins.plugins.filter(
        (plugin) =>
          plugins.has(plugin.packageName) &&
          plugin.packageName !== '@nocobase/app-plugin-authorization',
      ),
      // Keep native authorization and permissions. The test invalidates its
      // snapshot explicitly, so the client needs no realtime connection.
      services: (app) => {
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
      server: { publicBasePath: server.publicBasePath, fetch: readOnly },
      cookie: session.cookie,
    });
    const client = view.app.container.resolve(authorizationClientToken);
    const click = userEvent.setup();
    const jump = async (path: string) => {
      await act(async () => {
        await go(path);
      });
    };
    async function openGroup() {
      // The settings desk remounts on the authenticated user. Wait for the
      // account-scoped preferences read before taking a reference to a tile.
      await waitFor(() =>
        expect(
          readCalls.some((call) => call.path === '/users/me/preferences'),
        ).toBe(true),
      );
      const tile = await waitFor(() => {
        const button = view.container.querySelector(
          '[data-control-id="tile"][data-area="8"]',
        );
        expect(button).toBeVisible();
        return button!;
      });
      fireEvent.click(tile);
      await click.click(await screen.findByTitle('Verknüpfte Einstellungen'));
      return within(await screen.findByRole('dialog'));
    }

    try {
      for (const [index, target] of targets.entries()) {
        const group = await openGroup();
        const link = group
          .getAllByRole('link')
          .find(
            (entry) => entry.getAttribute('href') === appPath + target.path,
          );
        if (!link) throw Error('Missing Office link: ' + target.name);
        expect(link).toBeVisible();
        await click.click(link);
        await screen.findByRole('heading', { name: target.heading });
        await waitFor(() =>
          expect(readCalls).toContainEqual({ path: target.api, status: 200 }),
        );
        if (target.name === 'apiKeysSystem')
          await screen.findByText('No system keys yet.');

        await authz.permissionSets.revoke(assignments[index].id);
        await act(async () => client.invalidate());
        await screen.findByText('Access denied');
        expect(
          screen.queryByRole('heading', { name: target.heading }),
        ).not.toBeInTheDocument();
        const denied = await session.fetch(target.api);
        expect(denied.status).toBe(403);
        expect(await denied.json()).not.toHaveProperty('data');

        await jump('/settings');
        if (index < targets.length - 1) {
          const remaining = await openGroup();
          const hrefs = remaining
            .getAllByRole('link')
            .map((entry) => entry.getAttribute('href'));
          expect(hrefs).not.toContain(appPath + target.path);
          expect(hrefs).toContain(appPath + targets[index + 1].path);
          await jump('/settings');
        } else {
          await waitFor(() =>
            expect(
              view.container.querySelector(
                '[data-control-id="tile"][data-area="8"]',
              ),
            ).not.toBeInTheDocument(),
          );
        }
      }
      expect(otherMethods).toEqual([]);
    } finally {
      view.unmount();
    }
  } finally {
    vi.unstubAllGlobals();
    await server.close();
  }
}, 30_000);
