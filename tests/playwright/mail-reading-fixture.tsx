import '../../client/pages/settings/office-reference.css';
import '../../client/pages/settings/office-round.css';
import '../../client/pages/settings/office-areas.css';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../client/styles.css';
import {
  ClientApplicationContext,
  type ClientApplication,
} from '@nocobase/app-client';
import { mailReadingApp } from './mail-reading-stubs.js';
import { MemoryRouter, useLocation } from 'react-router';
import CrmMailPage from '../../client/pages/crm-mail/index.js';
import { ClientRoute } from '../../client/routing/client-route.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';

const route: AppClientRegisteredRoute = {
  id: 'crm-mail',
  name: 'crm-mail',
  path: '/mail',
  auth: 'required',
  source: 'application',
  packageName: 'crm',
  authz: { resource: { type: 'page', id: 'mail.workspace' }, action: 'access' },
  componentLoader: async () => ({ default: CrmMailPage }),
};
const routes: AppClientRegisteredRoute[] = [
  route,
  {
    ...route,
    id: 'mail-accounts',
    name: 'mail-accounts',
    path: '/mail/accounts',
  },
  ...(['companies', 'contacts', 'tasks'] as const).map((entity) => ({
    ...route,
    id: 'crm-record-' + entity,
    name: 'crm-record-' + entity,
    path: '/' + entity + '/:id',
    authz: { resource: { type: 'page', id: 'crm-record' }, action: 'access' },
    children: [
      {
        ...route,
        id: 'crm-record-' + entity + '-mail',
        name: 'crm-record-' + entity + '-mail',
        path: '/' + entity + '/:id/:tab',
      },
    ],
  })),
];

export function FixtureContents() {
  const { pathname, search, hash, state } = useLocation();
  return (
    <>
      <output
        hidden
        data-mail-location={pathname + search + hash}
        data-mail-location-state={JSON.stringify(state)}
      />
      {pathname === '/mail' && (
        <div className='flex h-screen flex-col'>
          <ClientRoute route={route} />
        </div>
      )}
    </>
  );
}

const initialEntry = document.body.dataset.crmMailOrigin
  ? {
      pathname: '/mail',
      state: {
        crmMailOrigin: JSON.parse(document.body.dataset.crmMailOrigin),
      },
    }
  : '/mail?work=mail-fixture-workplace#inbox';

createRoot(document.getElementById('root')!).render(
  <ClientApplicationContext.Provider
    value={mailReadingApp as unknown as ClientApplication}
  >
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <RouteTreeProvider routes={routes}>
          <FixtureContents />
        </RouteTreeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  </ClientApplicationContext.Provider>,
);
