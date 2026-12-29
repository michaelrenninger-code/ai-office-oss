import {
  OfficeOrderReview,
  type OrderReviewPort,
} from '../../client/pages/settings/office-b-order.js';
import {
  OfficeResponseReview,
  type ResponseReviewPort,
} from '../../client/pages/settings/office-b-response.js';
declare global {
  interface Window {
    isolatedReview?: ResponseReviewPort;
    isolatedOrder?: OrderReviewPort;
  }
}
import { OfficeQuestion } from '../../client/pages/settings/office-b-question.js';
import { OfficeBStartCatalog } from '../../client/pages/settings/office-b-start.js';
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
import { OfficeDesk } from '../../client/pages/settings/office-desk.js';
import { AppThemeProvider } from '../../client/theme/index.js';
import '../../client/styles.css';

const packageName = 'office-editor-lifecycle-fixture';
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

export function Fixture() {
  const [params] = useSearchParams();
  if (params.has('order') && window.isolatedOrder)
    return <OfficeOrderReview port={window.isolatedOrder} />;
  if (params.has('reply') && window.isolatedReview)
    return <OfficeResponseReview port={window.isolatedReview} />;
  if (params.has('catalog')) return <OfficeBStartCatalog />;
  if (params.has('decision'))
    return (
      <div className={params.has('night') ? 'dark' : ''}>
        <div className='mx-auto max-w-3xl bg-background p-3 text-foreground'>
          <OfficeQuestion
            context={{
              profileId: 'p2',
              subject: 'run',
              subjectId: 'l2',
              stepId: 'venue',
            }}
            data={{
              id: 'place',
              revision: 2,
              mode: 'direct',
              prompt: 'Wo findet die Veranstaltung statt?',
              reason: 'Der Ort bestimmt, welche Anfahrt wir einplanen.',
              options: [
                {
                  id: 'hall',
                  label: 'Stadthalle',
                  consequence: 'Die Anfahrt endet am Bühneneingang.',
                },
                {
                  id: 'park',
                  label: 'Veranstaltungszentrum am Landschaftspark',
                  consequence: 'Den Lieferzugang an der Nordseite verwenden.',
                },
              ],
            }}
            allowedOptionIds={new Set(['hall', 'park'])}
            sendAnswer={async (answer) =>
              answer.optionIds[0] === 'park' ? 'accepted' : 'rejected'
            }
          />
        </div>
      </div>
    );

  return (
    <OfficeDesk
      workspace={location.pathname === '/ablaeufe'}
      area={location.pathname === '/ablaeufe' ? '0' : params.get('area')}
      allowed
      groups={[
        { index: 0, title: 'Automationen & Workflows', links: [] },
        { index: 1, title: 'KI & Modelle', links: [] },
      ]}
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
