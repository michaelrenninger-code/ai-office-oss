import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  answerApi,
  renderWithApp,
  type RenderWithAppOptions,
} from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SidebarProvider } from '../../client/components/ui/sidebar.js';
import { AppBrand } from '../../client/layouts/components/app-brand.js';
import { OfficeNavigation } from '../../client/layouts/components/office-navigation.js';
import { AppSidebarFooter } from '../../client/layouts/components/sidebar-footer.js';
import enUS from '../../client/locales/en-US.js';
import {
  routeKey,
  type RouteNavigationItem,
} from '../../client/routing/route-navigation.js';
import metadata from '../../package.json' with { type: 'json' };

const session = { data: { user: { id: 'shell-user' } } };
const options: RenderWithAppOptions = {
  locale: 'en-US',
  application: {
    namespace: metadata.name,
    resources: { ...enUS, shellCustomerDirectoryFixture: 'Customer directory' },
  },
  services(app) {
    app.container.instance(authenticationClientToken, {
      getSession: async () => session,
      useSession: { get: () => session, subscribe: () => () => {} },
    } as never);
  },
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => vi.unstubAllGlobals());

it.each([false, true])(
  'keeps the active profile name and menu reachable with compact=%s',
  async (compact) => {
    const name =
      'Regional acquisition and strategic business development for international accounts';
    const user = userEvent.setup();
    await renderWithApp(
      <SidebarProvider>
        <AppBrand compact={compact} switchProfiles />
      </SidebarProvider>,
      {
        ...options,
        route: '/arbeitsprofile?work=profile&revision=4',
        fetch: answerApi(({ path, method }) => {
          if (path === 'workspace/accessRevision' && method === 'GET')
            return { data: 'profile-access' };
          if (path === 'workspace/profileDesk' && method === 'POST')
            return { data: [{ id: 'profile', name, revision: 4 }] };
          return new Response(null, { status: 404 });
        }),
      },
    );
    const trigger = await screen.findByRole('button', {
      name: 'Switch profile · ' + name,
    });
    if (compact) {
      expect(within(trigger).queryByText(name)).toBeNull();
    } else {
      expect(within(trigger).getByText(name)).toHaveAttribute('title', name);
      const wordmark = trigger.querySelector('svg');
      expect(wordmark).toHaveAttribute('viewBox', '0 0 176 34');
      expect(wordmark).toHaveClass('size-6', 'w-auto');
    }
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menuitem', { name })).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
  },
);

it('offers a pin only on the active permitted row and restores its focus after moving it', async () => {
  const user = userEvent.setup();
  const entry: RouteNavigationItem = {
    route: {
      id: 'crm-contacts',
      name: 'crm-contacts',
      path: '/contacts',
      auth: 'required',
      source: 'application',
      packageName: metadata.name,
      navigation: { title: 'shellCustomerDirectoryFixture' },
      componentLoader: async () => ({ default: () => null }),
    },
    children: [],
  };
  const nav = (items: RouteNavigationItem[]) => (
    <SidebarProvider>
      <OfficeNavigation
        label='Office menu'
        items={items}
        selectedKey={routeKey(entry.route)}
      />
    </SidebarProvider>
  );
  const app = await renderWithApp(nav([entry]), {
    ...options,
    route: '/contacts',
  });
  const contacts = screen.getByRole('group', { name: 'Sales' });
  const pin = within(contacts).getByRole('button', { name: 'Pin page' });
  expect(pin).toHaveAccessibleDescription('Customer directory');
  expect(within(contacts).getByRole('link')).toHaveAttribute(
    'aria-current',
    'page',
  );
  pin.focus();
  await user.keyboard('{Enter}');
  const pinned = screen.getByRole('group', { name: 'Pinned' });
  const unpin = within(pinned).getByRole('button', { name: 'Unpin page' });
  await waitFor(() => expect(unpin).toHaveFocus());
  expect(
    screen.getAllByRole('link', { name: 'Customer directory' }),
  ).toHaveLength(1);
  expect(
    Object.keys(localStorage).some(
      (key) =>
        key.endsWith(':shell-user:pins') &&
        localStorage.getItem(key) === 'crm-contacts',
    ),
  ).toBe(true);
  await app.rerender(nav([]));
  expect(screen.queryByRole('button', { name: /pin page/i })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Customer directory' })).toBeNull();
});

it('keeps attribution and technical details available from the compact footer', async () => {
  const user = userEvent.setup();
  await renderWithApp(
    <SidebarProvider defaultOpen={false}>
      <AppSidebarFooter />
    </SidebarProvider>,
    options,
  );
  expect(screen.queryByText(metadata.version, { exact: true })).toBeNull();
  const details = screen.getByRole('button', { name: 'About AI OFFICE' });
  details.focus();
  await user.keyboard('{Enter}');
  const panel = await screen.findByRole('dialog', {
    name: metadata.displayName,
  });
  expect(
    within(panel).getByText(metadata.version, { exact: true }),
  ).toBeVisible();
  expect(within(panel).getByRole('link', { name: 'NocoBase' })).toHaveAttribute(
    'href',
    'https://www.nocobase.com',
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(details).toHaveFocus());
});
