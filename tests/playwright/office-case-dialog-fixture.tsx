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
import i18nPlugin from '@nocobase/app-plugin-i18n/client';
import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import type { PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, useSearchParams } from 'react-router';
import deDE from '../../client/locales/de-DE.js';
import Profiles from '../../client/pages/profile-preview/index.js';
import { DataTypes } from '../../client/pages/settings/office-profile.js';
import { useOfficeProfile } from '../../client/pages/settings/use-office-profile.js';
import { AppThemeProvider } from '../../client/theme/index.js';
import '../../client/styles.css';

const packageName = 'office-case-dialog';
const root = document.getElementById('root')!;
const i18n = new I18nRuntime({
  defaultLocale: 'de-DE',
  locales: ['de-DE'],
  applicationNamespace: packageName,
});
i18n.registerApplicationNamespace(packageName, { 'de-DE': async () => deDE });
await i18n.init();
const runtime = await resolveAppRuntime(
  defineAppRuntime({
    packageName,
    createAppConfig: createAppClientConfig,
    plugins: defineClientPlugins([i18nPlugin(), authentication()]),
  }),
  {
    rawConfig: {
      app: { basePath: '/' },
      api: { baseURL: window.location.origin + root.dataset.api },
    },
    rawPublicConfig: {},
    i18n,
  },
);

export function Locales({ children }: PropsWithChildren) {
  return <I18nProvider runtime={i18n}>{children}</I18nProvider>;
}

function Fields({ id }: { id: string }) {
  const profile = useOfficeProfile(id);
  return <DataTypes profile={profile} back='/settings' available={[]} />;
}
function Fixture() {
  const [params] = useSearchParams();
  const id = params.get('fields');
  return id ? <Fields id={id} /> : <Profiles />;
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
      <AppThemeProvider>
        <Fixture />
      </AppThemeProvider>
    </AppClientProviders>
  </BrowserRouter>,
);
