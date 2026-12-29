import {
  AppClientProviders,
  ClientApplication,
  createAppClientConfig,
} from '@nocobase/app-client';
import { defineClientPlugins } from '@nocobase/app-client/plugins';
import {
  defineAppRuntime,
  resolveAppRuntime,
} from '@nocobase/app-client/runtime';
import authentication from '@nocobase/app-plugin-authentication/client';
import authorization from '@nocobase/app-plugin-authorization/client';
import file from '@nocobase/app-plugin-file/client';
import mail from '@nocobase/app-plugin-mail/client';
import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import { createElement, type PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import enUS from '../../client/locales/en-US.js';
import CrmMailPage from '../../client/pages/crm-mail/index.js';
import '../../client/styles.css';

const packageName = 'crm';
const root = document.getElementById('root')!;
const i18n = new I18nRuntime({
  defaultLocale: 'en-US',
  locales: ['en-US'],
  applicationNamespace: packageName,
});
i18n.registerApplicationNamespace(packageName, { 'en-US': async () => enUS });
await i18n.init();

const runtime = await resolveAppRuntime(
  defineAppRuntime({
    packageName,
    createAppConfig: createAppClientConfig,
    systemSettingsRoutes: false,
    personalSettingsRoutes: false,
    plugins: defineClientPlugins([
      authentication(),
      authorization(),
      file(),
      mail({ workspaceRoutes: false }),
    ]),
  }),
  {
    rawConfig: {
      app: { basePath: '/' },
      api: { baseURL: location.origin + root.dataset.api },
    },
    rawPublicConfig: {},
    i18n,
  },
);

const app = new ClientApplication({
  runtime,
  createRenderConfig: () => ({
    routes: null,
    reactProviders: [
      ({ children }: PropsWithChildren) =>
        createElement(I18nProvider, { runtime: i18n }, children),
      ...runtime.reactProviders.map((item) => item.component),
    ],
  }),
});
runtime.app = app;
await app.start();

createRoot(root).render(
  createElement(
    BrowserRouter,
    null,
    createElement(
      AppClientProviders,
      { app },
      createElement(
        'main',
        { className: 'flex h-screen flex-col' },
        createElement(CrmMailPage),
      ),
    ),
  ),
);
