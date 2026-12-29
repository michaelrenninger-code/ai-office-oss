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
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import { ServiceProvider } from '@nocobase/service-provider';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import '../../client/styles.css';
import deDE from '../../client/locales/de-DE.js';
import '../../client/pages/settings/office-reference.css';
import { Expanded } from '../../client/pages/settings/office-expanded.js';
import { specFor } from '../../client/pages/settings/office-field-data.js';

const packageName = 'office-security-browser';
class SessionFixture extends ServiceProvider<ClientApplication> {
  name = packageName;
  register() {
    this.app.container.instance(authenticationClientToken, {
      useSession: {
        get: () => ({ data: { user: { id: 'synthetic-operator' } } }),
        subscribe: () => () => {},
      },
    } as never);
  }
}
export function Surface() {
  const [tested, setTested] = useState(false);
  return (
    <main className='office-surface'>
      <div id='main'>
        <Expanded
          spec={specFor(8, 'Anmeldung prüfen')!}
          field='Anmeldung prüfen'
          current=''
          original=''
          values={{
            Anmeldung: 'Passwort',
            Sitzung: '15 Minuten',
            Umfang: 'Nur Fehler',
            Aufbewahrung: '7 Tage',
          }}
          change={() => {}}
          flowNames={[]}
          tested={tested}
          onTest={() => setTested(true)}
          issue=''
        />
      </div>
    </main>
  );
}

async function render() {
  const i18n = new I18nRuntime({
    defaultLocale: 'de-DE',
    locales: ['de-DE'],
    applicationNamespace: packageName,
  });
  i18n.registerApplicationNamespace(packageName, {
    'de-DE': async () => ({ officeSecurity: deDE.officeSecurity }),
  });
  await i18n.init();
  const runtime = await resolveAppRuntime(
    defineAppRuntime({
      packageName,
      createAppConfig: createAppClientConfig,
      serviceProviders: [SessionFixture],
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
    <MemoryRouter>
      <I18nProvider runtime={i18n}>
        <AppClientProviders app={app}>
          <Surface />
        </AppClientProviders>
      </I18nProvider>
    </MemoryRouter>,
  );
}

void render();
