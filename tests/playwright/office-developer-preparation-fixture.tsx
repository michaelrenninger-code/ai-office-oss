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
import { BrowserRouter, useNavigate, useSearchParams } from 'react-router';
import deDE from '../../client/locales/de-DE.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import { useMemo } from 'react';
import { AppThemeProvider } from '../../client/theme/index.js';
import '../../client/styles.css';

const packageName = 'office-developer-preparation';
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

function Fixture() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initial = useMemo(() => {
    const v = fresh(params.get('kind') === 'workflow' ? 'workflow' : 'chat');
    v.definition.profileId = params.get('id')!;
    v.definition.profileName = params.get('profile')!;
    v.definition.name = 'Wareneingang prüfen';
    v.definition.instructions = 'Vergleiche Bestellung und Eingang.';
    return v;
  }, [params]);
  if (!params.has('id')) return null;
  const noop = () => {};
  return (
    <OfficeFlows
      workspace
      subject={params.get('subject')}
      returnToSubject={(path) => void navigate(path)}
      initial={initial}
      profileId={initial.definition.profileId}
      profileName={initial.definition.profileName}
      openHistory={noop}
      modules={<span />}
      brand={<span />}
      tools={<span />}
      profile={<span />}
      close={noop}
    />
  );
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
