/// <reference types="vite/client" />

import { createRoot } from 'react-dom/client';
import type { PropsWithChildren } from 'react';
import { BrowserRouter, Routes } from 'react-router';
import {
  AppClientProviders,
  ClientApplication,
  createAppClientConfig,
  useService,
} from '@nocobase/app-client';
import { defineClientPlugins } from '@nocobase/app-client/plugins';
import {
  defineAppRuntime,
  resolveAppRuntime,
} from '@nocobase/app-client/runtime';
import authentication from '@nocobase/app-plugin-authentication/client';
import authorization, {
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import i18n from '@nocobase/app-plugin-i18n/client';
import notification from '@nocobase/app-plugin-notification/client';
import { I18nProvider } from '@nocobase/i18n/client';
import shellRoutes from '../../client/pages/settings/shell-routes.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { useRouteNavigation } from '../../client/routing/route-navigation.js';
import { renderRouteTree } from '../../client/routing/route-tree.js';
import { withSettingsShell } from '../../client/routing/settings-shell.js';
import { AppThemeProvider } from '../../client/theme/theme-provider.js';
import '../../client/styles.css';

const runtime = await resolveAppRuntime(
  defineAppRuntime({
    packageName: 'crm',
    createAppConfig: createAppClientConfig,
    locales: {
      'de-DE': () => import('../../client/locales/de-DE.js'),
      'en-US': () => import('../../client/locales/en-US.js'),
    },
    routes: () => [shellRoutes],
    plugins: defineClientPlugins([
      authentication(),
      authorization(),
      i18n(),
      notification(),
    ]),
  }),
  {
    rawConfig: {
      app: { basePath: '/' },
      api: { baseURL: location.origin + '/api' },
      i18n: { defaultLocale: 'de-DE' },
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
// Exercise the real snapshot and routes without a realtime transport.
app.container
  .resolve(authorizationClientToken)
  .waitForRealtime(() => Promise.resolve());
const routes = withSettingsShell(runtime.routes);

export function NoticeSettingsEvidence() {
  const access = useRouteNavigation(routes);
  const authz = useService(authorizationClientToken);
  return (
    <RouteTreeProvider routes={routes} access={access}>
      <button type='button' onClick={() => authz.invalidate()}>
        Refresh fixture grants
      </button>
      <Routes>{renderRouteTree(routes)}</Routes>
    </RouteTreeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AppClientProviders app={app}>
      <AppThemeProvider>
        <NoticeSettingsEvidence />
      </AppThemeProvider>
    </AppClientProviders>
  </BrowserRouter>,
);
