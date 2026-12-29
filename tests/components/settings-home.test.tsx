import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import {
  TestI18nProvider,
  createTestI18nRuntime,
} from '@nocobase/i18n/testing';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import appRuntime from '../../client/runtime.js';
import {
  buildSettingsCatalog,
  routeKey,
} from '../../client/routing/route-navigation.js';
import SettingsHomePage from '../../client/pages/settings/settings-home.js';
import * as context from '../../client/routing/route-context.js';

vi.mock('../../client/layouts/components/use-locale-change.js', () => ({
  useLocaleChange: () => vi.fn(),
}));
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
  useSessionUserId: () => 'local',
  useEvidenceQuery: () => ({ data: [], refetch: vi.fn() }),
  useSessionUser: () => ({ id: 'local', name: 'Test' }),
  useCrmApi: () => vi.fn(),
  useCrmQuery: () => ({ data: [] }),
}));
vi.mock('../../client/components/crm/assistant-header-button.js', () => ({
  AssistantHeaderButton: () => null,
}));
it('retains authorized direct links, filters and removes a revoked destination', async () => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true;
      },
    },
    close: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = false;
      },
    },
  });
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const runtime = await resolveAppRuntime(appRuntime);
  const i18n = await createTestI18nRuntime({ strict: false });
  const targets = buildSettingsCatalog(runtime.routes, new Set()).flatMap(
    (category) => category.modules.map((m) => m.target),
  );
  const target = targets.find((r) => r.path === '/settings/general');
  if (!target) throw Error('Missing general settings');
  vi.spyOn(context, 'useRouteTree').mockReturnValue(runtime.routes);
  const access = vi
    .spyOn(context, 'useRouteAccess')
    .mockReturnValue({ denied: new Set<string>(), loading: false });
  try {
    const view = () => (
      <QueryClientProvider client={cache}>
        <TestI18nProvider runtime={i18n}>
          <MemoryRouter>
            <SettingsHomePage />
          </MemoryRouter>
        </TestI18nProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(view());
    const link = () =>
      screen
        .queryAllByRole('link')
        .find((el) => el.getAttribute('href') === target.path);
    const tiles = () =>
      screen
        .getAllByRole('button')
        .filter((el) => el.hasAttribute('data-area'));
    const openCRM = () => {
      fireEvent.click(
        tiles().find((el) => el.getAttribute('data-area') === '6')!,
      );
      fireEvent.click(screen.getByRole('button', { name: / verwalten$/ }));
    };
    expect(tiles()).toHaveLength(9);
    openCRM();
    expect(link()).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zur Übersicht' }));
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    const input = screen.getByRole('searchbox');
    const hits = () =>
      screen
        .getByRole('dialog')
        .querySelectorAll('[data-control-id="findArea"]');
    expect(hits()).toHaveLength(9);
    fireEvent.change(input, { target: { value: 'no-match-R14-000' } });
    expect(hits()).toHaveLength(0);
    fireEvent.change(input, { target: { value: '' } });
    expect(hits()).toHaveLength(9);
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(tiles()).toHaveLength(9);
    openCRM();
    expect(link()).toBeDefined();
    access.mockReturnValue({
      denied: new Set([routeKey(target)]),
      loading: false,
    });
    rerender(view());
    expect(link()).toBeUndefined();
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  } finally {
    vi.restoreAllMocks();
  }
});

vi.mock('@nocobase/app-plugin-i18n/client', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@nocobase/app-plugin-i18n/client')
  >()),
  useAppLocale: () => ({ locales: [], locale: 'en-US' }),
}));
