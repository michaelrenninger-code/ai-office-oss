import {
  AppClientProviders,
  ClientApplication,
  createAppClientConfig,
  defineAppClientRenderConfig,
} from '@nocobase/app-client';
import { defineClientPlugins } from '@nocobase/app-client/plugins';
import {
  defineAppRuntime,
  resolveAppRuntime,
} from '@nocobase/app-client/runtime';
import authentication from '@nocobase/app-plugin-authentication/client';
import { I18nProvider } from '@nocobase/i18n/client';
import { createTestI18nRuntime } from '@nocobase/i18n/testing';
import type { PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import OfficeCampaign from '../../client/pages/settings/office-campaign.js';
import '../../client/styles.css';

const root = document.getElementById('root')!;
const baseURL = window.location.origin + root.dataset.api;
const i18n = await createTestI18nRuntime({ locale: 'de-DE', strict: false });
const runtime = await resolveAppRuntime(
  defineAppRuntime({
    packageName: 'office-campaign-browser-fixture',
    createAppConfig: createAppClientConfig,
    plugins: defineClientPlugins([authentication()]),
  }),
  {
    rawConfig: { app: { basePath: '/' }, api: { baseURL } },
    rawPublicConfig: {},
    i18n,
  },
);
export function Locales({ children }: PropsWithChildren) {
  return <I18nProvider runtime={i18n}>{children}</I18nProvider>;
}
const app = new ClientApplication({
  runtime,
  createRenderConfig: () =>
    defineAppClientRenderConfig({
      routes: null,
      reactProviders: [Locales],
    }),
});
runtime.app = app;
await app.start();
createRoot(root).render(
  <BrowserRouter>
    <AppClientProviders app={app}>
      <OfficeCampaign />
    </AppClientProviders>
  </BrowserRouter>,
);
