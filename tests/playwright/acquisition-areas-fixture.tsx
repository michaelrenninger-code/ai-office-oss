import {
  apiClientToken,
  AppClientProviders,
  ClientApplication,
  createAppClientConfig,
  defineAppClientRenderConfig,
} from '@nocobase/app-client';
import {
  defineClientPlugins,
  type AppClientRegisteredRoute,
} from '@nocobase/app-client/plugins';
import {
  defineAppRuntime,
  resolveAppRuntime,
} from '@nocobase/app-client/runtime';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import { ServiceProvider } from '@nocobase/service-provider';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useParams } from 'react-router';
import '../../client/styles.css';
import deDE from '../../client/locales/de-DE.js';
import OfficeAcquisition from '../../client/pages/settings/office-acquisition.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';

const userId = new URLSearchParams(location.search).get('user');
if (!userId) throw Error('A signed-in fixture user is required');
const session = { data: { user: { id: userId } } };
const destinations: AppClientRegisteredRoute[] = [
  'companies',
  'contacts',
  'ablaeufe',
].map((name) => ({
  id: name,
  name,
  path: '/' + name,
  packageName: 'crm',
  auth: 'required',
  authz: 'unrestricted',
  source: 'application',
  componentLoader: async () => ({ default: NativeDestination }),
}));
const denied = new Set(
  destinations
    .filter(
      ({ name }) =>
        (userId === 'no-contacts' && name === 'contacts') ||
        (userId !== 'manager' && name === 'ablaeufe'),
    )
    .map(routeKey),
);

class FixtureServices extends ServiceProvider<ClientApplication> {
  name = 'acquisition-areas-browser';
  register() {
    // The test transport attaches the corresponding real NocoBase session.
    this.app.container.instance(authenticationClientToken, {
      getSession: async () => session,
      useSession: { get: () => session, subscribe: () => () => {} },
    } as never);
    this.app.container.singleton(
      authorizationClientToken,
      (resolver) => new AuthorizationClient(resolver.resolve(apiClientToken)),
    );
  }
}

export function NativeDestination() {
  const { id } = useParams();
  return <h1>CRM-Ziel {id}</h1>;
}

async function render() {
  const i18n = new I18nRuntime({
    defaultLocale: 'de-DE',
    locales: ['de-DE'],
    applicationNamespace: 'crm',
  });
  i18n.registerApplicationNamespace('crm', { 'de-DE': async () => deDE });
  await i18n.init();
  const runtime = await resolveAppRuntime(
    defineAppRuntime({
      packageName: 'crm',
      createAppConfig: createAppClientConfig,
      serviceProviders: [FixtureServices],
      plugins: defineClientPlugins([]),
    }),
    {
      rawConfig: { api: { baseURL: location.origin + '/api' } },
      rawPublicConfig: {},
      i18n,
    },
  );
  const app = new ClientApplication({
    runtime,
    createRenderConfig: () =>
      defineAppClientRenderConfig({
        basename: runtime.basename,
        reactProviders: [],
        routes: null,
      }),
  });
  runtime.app = app;
  await app.start();
  createRoot(document.getElementById('root')!).render(
    <BrowserRouter>
      <I18nProvider runtime={i18n}>
        <AppClientProviders app={app}>
          <RouteTreeProvider
            routes={destinations}
            access={{ loading: false, denied }}
          >
            <div className='flex h-dvh min-w-0 flex-col'>
              <nav aria-label='Fixture navigation'>
                <Link
                  to={'/kaltakquise?user=' + encodeURIComponent(userId ?? '')}
                >
                  Workspace
                </Link>{' '}
                <Link to={'/away?user=' + encodeURIComponent(userId ?? '')}>
                  Other page
                </Link>
              </nav>
              {/* This route renders in app-content, outside the settings reset scope. */}
              <div data-slot='app-content' className='min-h-0 flex-1'>
                <Routes>
                  <Route path='/kaltakquise' element={<OfficeAcquisition />} />
                  <Route path='/away' element={<h1>Other page</h1>} />
                  <Route path='/:entity/:id' element={<NativeDestination />} />
                </Routes>
              </div>
            </div>
          </RouteTreeProvider>
        </AppClientProviders>
      </I18nProvider>
    </BrowserRouter>,
  );
}

void render();
