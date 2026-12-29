import '../../client/styles.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  authenticationClientToken,
  AuthenticationProvider,
} from '@nocobase/app-plugin-authentication/client';
import { useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router';
import {
  AppSidebar,
  AppSidebarProvider,
  AppSidebarToggle,
} from '../../client/layouts/components/app-sidebar.js';
import { AppSidebarFooter } from '../../client/layouts/components/sidebar-footer.js';
import { OfficeNavigation } from '../../client/layouts/components/office-navigation.js';
import {
  createAppSidebarPreferenceStore,
  SidebarPreferenceProvider,
} from '../../client/layouts/use-sidebar-preference.js';
import { routeKey } from '../../client/routing/route-navigation.js';
import en from '../../client/locales/en-US.ts';

const flags = new URLSearchParams(location.search);
const userId = flags.has('other') ? 'reader' : 'primary';
const session = () => ({
  data: { user: { id: userId }, session: { id: 'local' } },
});
const item = (name, path, title) => ({
  route: {
    name,
    id: name,
    path,
    packageName: 'crm',
    navigation: { title },
    componentLoader: async () => {
      throw Error('unused');
    },
  },
  children: [],
});
const contacts = item('crm-contacts', '/contacts', 'Directory');
const reports = item('crm-reports', '/reports', 'Reports');
const flows = item('office-flows', '/ablaeufe', 'Flow library');
const sales = item('crm-sales-round', '/sales', 'Sales desk');
const items = [
  item('home', '/', 'Start'),
  contacts,
  reports,
  sales,
  ...(flags.has('restricted') ? [] : [flows]),
];
const work = [
  { id: 'office+1', name: 'Private sample', revision: 3 },
  {
    id: 'office2',
    name: 'Office sample with a longer work profile name',
    revision: 1,
    mandate: 'Sample mandate',
  },
];
let revision = 1;
let revoked = flags.has('inactive');
let delayed;
const preference = createAppSidebarPreferenceStore();
window.calls = [];
window.delayProfile = () => {
  delayed = new Promise((resolve) => {
    window.releaseProfile = resolve;
  });
};

export function SidebarExample() {
  const { pathname } = useLocation();
  const client = useQueryClient();
  useLayoutEffect(() => {
    window.withdrawProfile = () => {
      revoked = true;
      revision++;
      return client.invalidateQueries({
        queryKey: ['crm', userId, 'accessRevision'],
      });
    };
    return () => {
      delete window.withdrawProfile;
    };
  }, [client]);
  const selected = pathname.startsWith('/contacts')
    ? contacts
    : pathname === '/sales'
      ? sales
      : pathname === '/reports'
        ? reports
        : undefined;
  return (
    <SidebarPreferenceProvider value={preference}>
      <AppSidebarProvider>
        <AppSidebar label='Office menu' footer={<AppSidebarFooter />}>
          <OfficeNavigation
            items={items}
            label='Office menu'
            selectedKey={selected && routeKey(selected.route)}
          />
        </AppSidebar>
        <div className='min-w-0 flex-1 p-3'>
          <AppSidebarToggle />
          <h1>{selected?.route.navigation.title ?? 'Synthetic workspace'}</h1>
        </div>
      </AppSidebarProvider>
    </SidebarPreferenceProvider>
  );
}

await renderWithApp(
  <AuthenticationProvider>
    <SidebarExample />
  </AuthenticationProvider>,
  {
    route: location.pathname,
    namespace: 'crm',
    application: {
      namespace: 'crm',
      resources: {
        ...en,
        Start: 'Start',
        Directory: 'Directory',
        Reports: 'Reports',
        'Sales desk': 'Sales desk',
        'Flow library': 'Flow library',
      },
    },
    fetch: answerApi(async ({ method, path, json }) => {
      if (method === 'GET' && path === 'workspace/accessRevision') {
        window.calls.push({ method, path, ok: true, revision });
        return { data: 'sidebar-' + revision };
      }
      if (method === 'GET' && path === 'workspace') {
        window.calls.push({ method, path, ok: true });
        return {
          data: { acquisitionAccess: !flags.has('restricted') },
        };
      }
      if (
        method === 'POST' &&
        path === 'workspace/profileDesk' &&
        json?.action === 'workProfiles'
      ) {
        const { select } = json;
        const data = (flags.has('restricted') ? [] : work)
          .filter(({ id }) => !revoked || id !== 'office+1')
          .filter(
            ({ id, revision }) =>
              !select || (select.id === id && select.revision === revision),
          );
        window.calls.push({ method, path, ok: true, select, revision });
        if (select && delayed) await delayed;
        return { data };
      }
      window.calls.push({ method, path, ok: false });
      throw Error(method + ' ' + path);
    }),
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      }),
  },
);
