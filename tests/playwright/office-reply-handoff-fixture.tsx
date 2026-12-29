/// <reference types="vite/client" />

import { createRoot } from 'react-dom/client';
import { useState, type PropsWithChildren } from 'react';
import { MemoryRouter } from 'react-router';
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
import agents from '@nocobase/app-plugin-agents/client';
import file from '@nocobase/app-plugin-file/client';
import { I18nProvider } from '@nocobase/i18n/client';
import { Button } from '../../client/components/ui/button.js';
import { PlanCard } from '../../client/components/crm/plan-card.js';
import { Composer } from '../../client/components/crm/agent-chat/composer.js';
import { usePlans } from '../../client/components/crm/plans.js';
import '../../client/styles.css';

const options = new URLSearchParams(location.search);
const conversationId = options.get('conversation');
const catalog = defineClientPlugins([
  authentication(),
  agents({ panel: false, headerAction: false, chatRoutes: false }),
  file(),
]);
const rawConfig = {
  app: { basePath: '/' },
  api: { baseURL: location.origin + '/api' },
};
const runtime = await resolveAppRuntime(
  defineAppRuntime({
    packageName: 'crm',
    createAppConfig: createAppClientConfig,
    locales: { 'en-US': () => import('../../client/locales/en-US.js') },
    systemSettingsRoutes: false,
    personalSettingsRoutes: false,
    plugins: catalog,
  }),
  { rawConfig, rawPublicConfig: {} },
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

export function ReplyHandoff() {
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState('');
  const plans = usePlans(conversationId ? { conversationId } : {});
  async function propose(content: string | null) {
    setPending(true);
    try {
      const response = await fetch('/fixture/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      if (!response.ok) throw Error(await response.text());
      setSubmitted(true);
      await plans.refetch();
    } catch (error) {
      setFailure(String(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <main className='mx-auto max-w-3xl space-y-4 p-4'>
      {conversationId ? (
        <Composer
          disabled={pending || submitted}
          reason={null}
          onSend={(message) => void propose(message.content)}
        />
      ) : (
        <Button
          type='button'
          disabled={pending || submitted}
          onClick={() => void propose(null)}
        >
          Preview customer reply
        </Button>
      )}
      {failure ? <p role='alert'>{failure}</p> : null}
      {plans.data?.map((plan) => (
        <PlanCard key={plan.id} plan={plan} />
      ))}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <AppClientProviders app={app}>
      <ReplyHandoff />
    </AppClientProviders>
  </MemoryRouter>,
);
