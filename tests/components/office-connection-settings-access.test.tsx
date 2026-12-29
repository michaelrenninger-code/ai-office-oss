import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuthorizationRequirement } from '@nocobase/app-plugin-authorization/client';
import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import {
  createTestI18nRuntime,
  TestI18nProvider,
} from '@nocobase/i18n/testing';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { expect, it, vi } from 'vitest';
import SettingsHomePage from '../../client/pages/settings/settings-home.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import {
  matchRouteTree,
  useRouteNavigation,
} from '../../client/routing/route-navigation.js';
import appRuntime from '../../client/runtime.js';

const authorization = vi.hoisted(() => ({
  revision: 0,
  client: { can: vi.fn() },
}));
vi.mock(
  '@nocobase/app-plugin-authorization/client',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@nocobase/app-plugin-authorization/client')
    >()),
    useAuthorizationClient: () => authorization.client,
    useAuthorizationRevision: () => authorization.revision,
  }),
);
vi.mock('../../client/layouts/components/use-locale-change.js', () => ({
  useLocaleChange: () => vi.fn(),
}));
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
  useSessionUserId: () => 'synthetic-person',
  useEvidenceQuery: () => ({ data: [], refetch: vi.fn() }),
  useSessionUser: () => ({
    id: 'synthetic-person',
    name: 'Synthetische Person',
  }),
  useCrmApi: () => vi.fn(),
  useCrmQuery: () => ({ data: [] }),
}));
vi.mock('../../client/components/crm/assistant-header-button.js', () => ({
  AssistantHeaderButton: () => null,
}));
vi.mock('@nocobase/app-plugin-i18n/client', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@nocobase/app-plugin-i18n/client')
  >()),
  useAppLocale: () => ({ locales: [], locale: 'de-DE' }),
}));

it('opens registered Office schedule, personal Mail and API key destinations and removes revoked administrative links', async ({
  onTestFinished,
}) => {
  for (const [name, open] of [
    ['showModal', true],
    ['close', false],
  ] as const) {
    const property = Object.getOwnPropertyDescriptor(
      HTMLDialogElement.prototype,
      name,
    );
    Object.defineProperty(HTMLDialogElement.prototype, name, {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = open;
      },
    });
    onTestFinished(() => {
      if (property)
        Object.defineProperty(HTMLDialogElement.prototype, name, property);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
    });
  }
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const runtime = await resolveAppRuntime(appRuntime);
  const i18n = await createTestI18nRuntime({ locale: 'de-DE', strict: false });
  const targets = [
    [
      '/settings/automation/schedules',
      '@nocobase/app-plugin-scheduler:schedules',
    ],
    ['/me/mail', '@nocobase/app-plugin-mail:mailAccounts'],
    ['/me/api-keys', '@nocobase/app-plugin-api-keys:apiKeysPersonal'],
    ['/settings/mail', '@nocobase/app-plugin-mail:mailSettings'],
  ] as const;
  const [schedules, personalMail, personalKeys, systemMail] = targets.map(
    ([path, id]) => {
      const route = matchRouteTree(runtime.routes, path)?.at(-1)?.route;
      expect(route).toMatchObject({ id, auth: 'required', path });
      expect(route?.componentLoader).toBeTypeOf('function');
      if (!route) throw new Error('Registered destination missing');
      return route;
    },
  );
  const grants = new Set([
    'settings:scheduler.schedules:read',
    'page:mail.workspace:access',
    'settings:mail.admin:read',
  ]);
  authorization.revision = 0;
  authorization.client.can.mockImplementation(
    async (requirement: AuthorizationRequirement) =>
      typeof requirement === 'object' &&
      grants.has(
        `${requirement.resource.type}:${requirement.resource.id}:${requirement.action}`,
      ),
  );
  expect(schedules.surface).toBe('systemSettings');
  expect(systemMail.surface).toBe('systemSettings');
  expect(personalMail.surface).toBe('personalSettings');
  expect(personalKeys.surface).toBe('personalSettings');

  function Office() {
    const access = useRouteNavigation(runtime.routes);
    const location = useLocation();
    const navigate = useNavigate();
    if (location.pathname !== '/settings') {
      const current = matchRouteTree(runtime.routes, location.pathname)?.at(
        -1,
      )?.route;
      return (
        <>
          <output>{current?.id}</output>
          <button type='button' onClick={() => navigate('/settings')}>
            Zur Prüfstartseite
          </button>
        </>
      );
    }
    return (
      <>
        <button type='button' onClick={() => navigate('/settings')}>
          Zur Prüfstartseite
        </button>
        <RouteTreeProvider routes={runtime.routes} access={access}>
          <SettingsHomePage />
        </RouteTreeProvider>
      </>
    );
  }
  const tree = () => (
    <QueryClientProvider client={cache}>
      <TestI18nProvider runtime={i18n}>
        <MemoryRouter initialEntries={['/settings']}>
          <Office />
        </MemoryRouter>
      </TestI18nProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(tree());
  const tile = (area: number) =>
    screen
      .queryAllByRole('button')
      .find((button) => button.getAttribute('data-area') === String(area));
  const destination = (path: string) =>
    screen
      .queryAllByRole('link')
      .find((link) => link.getAttribute('href') === path);
  const overview = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Zur Prüfstartseite' }));
  const open = async (area: number) => {
    overview();
    await waitFor(() => expect(tile(area)).toBeDefined());
    fireEvent.click(tile(area)!);
    const manage = screen.queryByRole('button', { name: / verwalten$/ });
    if (manage) fireEvent.click(manage);
  };
  for (const [path, id] of targets) {
    await open(path === schedules.path ? 0 : 2);
    const link = destination(path);
    expect(link).toBeDefined();
    fireEvent.click(link!);
    expect(await screen.findByText(id)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zur Prüfstartseite' }));
  }
  await open(2);
  grants.delete('settings:scheduler.schedules:read');
  grants.delete('settings:mail.admin:read');
  authorization.revision++;
  rerender(tree());
  overview();
  await waitFor(() => expect(tile(2)).toBeDefined());
  expect(tile(0)).toBeUndefined();
  await open(2);
  expect(destination(systemMail.path)).toBeUndefined();
  expect(destination(personalMail.path)).toBeDefined();
  grants.delete('page:mail.workspace:access');
  authorization.revision++;
  rerender(tree());
  await open(2);
  expect(destination(personalMail.path)).toBeUndefined();
  expect(destination(personalKeys.path)).toBeDefined();
});

it('requires the native Mail workspace permission for the personal Mail destination', async () => {
  const { routes } = await resolveAppRuntime(appRuntime);
  const route = matchRouteTree(routes, '/me/mail')?.at(-1)?.route;

  // The application adds the account API guard at registration.
  expect(route?.authz).toEqual({
    resource: { type: 'page', id: 'mail.workspace' },
    action: 'access',
  });
});
