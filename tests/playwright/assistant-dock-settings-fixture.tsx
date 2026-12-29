import { createRoot } from 'react-dom/client';
import { useState, type PropsWithChildren } from 'react';
import { BrowserRouter } from 'react-router';
import {
  AppClientProviders,
  ClientApplication,
  createAppClientConfig,
} from '@nocobase/app-client';
import {
  defineClientPlugins,
  type AppClientRegisteredRoute,
} from '@nocobase/app-client/plugins';
import {
  defineAppRuntime,
  resolveAppRuntime,
} from '@nocobase/app-client/runtime';
import authentication, {
  useAuthentication,
} from '@nocobase/app-plugin-authentication/client';
import agents from '@nocobase/app-plugin-agents/client';
import { useChatPanel } from '@nocobase/app-plugin-agents/client/chat';
import authorization, {
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { I18nProvider } from '@nocobase/i18n/client';
import { SettingsAssistantDock } from '../../client/components/crm/assistant-dock-settings.js';
import { useLiveSessionUserId } from '../../client/components/crm/api.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { useRouteNavigation } from '../../client/routing/route-navigation.js';

const runtime = await resolveAppRuntime(
  defineAppRuntime({
    packageName: 'crm',
    createAppConfig: createAppClientConfig,
    locales: { 'en-US': () => import('../../client/locales/en-US.js') },
    plugins: defineClientPlugins([
      authentication(),
      authorization(),
      agents({ panel: false, headerAction: false, chatRoutes: false }),
    ]),
    systemSettingsRoutes: false,
    personalSettingsRoutes: false,
  }),
  {
    rawConfig: {
      app: { basePath: '/' },
      api: { baseURL: location.origin + '/api' },
    },
    rawPublicConfig: {},
  },
);
const app = new ClientApplication({
  runtime,
  createRenderConfig: () => ({
    routes: null,
    reactProviders: [
      ({ children }: PropsWithChildren) => (
        <I18nProvider runtime={runtime.i18n}>{children}</I18nProvider>
      ),
      ...runtime.reactProviders.map((item) => item.component),
    ],
  }),
});
runtime.app = app;
await app.start();
// No realtime server is attached. Keep session invalidation and native HTTP
// snapshots while deliberately excluding realtime delivery of the revocation.
app.container
  .resolve(authorizationClientToken)
  .waitForRealtime(() => Promise.resolve());
const AgentsLayout = runtime.layoutExtensions?.find(
  (extension) => extension.name === 'agents',
)?.provider;
if (!AgentsLayout) throw Error('Native Agents layout is unavailable');

const routes: readonly AppClientRegisteredRoute[] = [
  {
    id: 'crm:crm-settings',
    name: 'crm-settings',
    source: 'application',
    packageName: 'crm',
    path: '/settings/general',
    surface: 'systemSettings',
    auth: 'required',
    authz: { resource: { type: 'settings', id: 'crm' }, action: 'manage' },
    componentLoader: async () => ({ default: () => null }),
  },
];

export function SettingsEvidence() {
  const auth = useAuthentication();
  const user = useLiveSessionUserId();
  const panel = useChatPanel();
  const access = useRouteNavigation(routes);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  async function switchIdentity() {
    await auth.client.signOut();
    const result = await auth.client.signIn.email({ email, password });
    if (result.error) throw Error('Fixture sign-in failed');
    await auth.refresh();
  }
  return (
    <RouteTreeProvider routes={routes} access={access}>
      <main>
        <output aria-label='Live identity'>{user}</output>
        <output aria-label='Open conversation'>
          {panel.open ? panel.conversationId : ''}
        </output>
        <button type='button' onClick={() => panel.closeChat()}>
          Close conversation
        </button>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void switchIdentity();
          }}
        >
          <input
            aria-label='Fixture email'
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <input
            aria-label='Fixture password'
            type='password'
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button type='submit'>Switch fixture account</button>
        </form>
        <SettingsAssistantDock />
      </main>
    </RouteTreeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AppClientProviders app={app}>
      <AgentsLayout>
        <SettingsEvidence />
      </AgentsLayout>
    </AppClientProviders>
  </BrowserRouter>,
);
