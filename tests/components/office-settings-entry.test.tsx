import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import {
  createTestI18nRuntime,
  TestI18nProvider,
} from '@nocobase/i18n/testing';
import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import { expect, it, vi } from 'vitest';

import deDE from '../../client/locales/de-DE.js';
import SettingsHomePage from '../../client/pages/settings/settings-home.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import {
  matchRouteTree,
  routeKey,
} from '../../client/routing/route-navigation.js';
import appRuntime from '../../client/runtime.js';

vi.mock('../../client/pages/settings/office-control.js', () => ({
  OfficeControl: () => <h1>Autorisiertes N06</h1>,
}));
vi.mock('../../client/layouts/components/use-locale-change.js', () => ({
  useLocaleChange: () => vi.fn(),
}));
vi.mock('../../client/components/crm/assistant-header-button.js', () => ({
  AssistantHeaderButton: () => null,
}));
vi.mock('../../client/components/crm/api.js', async () => ({
  CrmReadAccess: (await import('react')).createContext(undefined),
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
  useSessionUserId: () => 'synthetic-home-actor',
  useSessionUser: () => ({
    id: 'synthetic-home-actor',
    name: 'Synthetische Person',
  }),
  useEvidenceQuery: () => ({ data: [], refetch: vi.fn() }),
  useCrmApi: () => vi.fn(),
  useCrmQuery: (path: string) => ({
    refetch: vi.fn(),
    data:
      path === 'systemSettings/officeDirectory'
        ? [
            {
              profileId: 'approved-profile',
              name: 'Synthetisches Profil',
              revision: 1,
              kind: 1,
            },
          ]
        : path.startsWith('systemSettings/officeProfile')
          ? {
              profileId: 'approved-profile',
              revision: 1,
              canReadTables: true,
              role: 'Eigentümer',
              model: { tables: [], receipts: [] },
              capacity: {
                measuredAt: '2027-01-12T10:00:00.000Z',
                tables: {
                  occupied: 1,
                  reserved: 2,
                  free: 77,
                  limit: 80,
                  notice: 'none',
                },
                fields: [],
              },
            }
          : [],
  }),
}));
vi.mock('@nocobase/app-plugin-i18n/client', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@nocobase/app-plugin-i18n/client')
  >()),
  useAppLocale: () => ({ locales: [], locale: 'de-DE' }),
}));

const i18n = await createTestI18nRuntime({
  application: { namespace: 'crm', resources: deDE },
  locale: 'de-DE',
  strict: false,
});
const { routes } = await resolveAppRuntime(appRuntime);
const deniedRoute = (path: string) => {
  const route = matchRouteTree(routes, path)?.at(-1)?.route;
  if (!route?.componentLoader)
    throw new Error('Missing registered destination ' + path);
  return routeKey(route);
};

function Location() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid='destination'>{pathname + search}</output>
      <button type='button' onClick={() => void navigate('/settings')}>
        Prüfstartseite
      </button>
    </>
  );
}

function view(denied = new Set<string>(), loading = false) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <TestI18nProvider runtime={i18n}>
        <MemoryRouter initialEntries={['/settings']}>
          <RouteTreeProvider routes={routes} access={{ denied, loading }}>
            <Location />
            <Routes>
              <Route path='/settings' element={<SettingsHomePage />} />
              <Route
                path='/arbeitsprofile'
                element={<h1>Ziel Arbeitsprofile</h1>}
              />
              <Route path='/ablaeufe' element={<h1>Ziel Ablaufwerkstatt</h1>} />
            </Routes>
          </RouteTreeProvider>
        </MemoryRouter>
      </TestI18nProvider>
    </QueryClientProvider>
  );
}

const launch = (label: string) => screen.getByRole('link', { name: label });
const tile = (area: number) =>
  screen
    .getAllByRole('button')
    .find((item) => item.getAttribute('data-area') === String(area));
const back = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Prüfstartseite' }));

it('opens each authorized primary entry from the existing home grid', () => {
  render(view());
  const grid = screen.getByRole('main').querySelector('#content > .grid')!;
  expect(
    Array.from(grid.children)
      .slice(0, 3)
      .map((child) => child.getAttribute('aria-label')),
  ).toEqual(['Arbeitsprofile', 'Abläufe & Chats', 'Wirksame Einstellungen']);
  expect(
    within(grid as HTMLElement).getByRole('button', { name: /Datenbereiche/u }),
  ).toBeVisible();
  expect(tile(0)).toHaveTextContent('Zeitplanung');
  for (const [area, label] of [
    [2, 'Verbindungen'],
    [3, 'Mein Profil'],
    [8, 'System & Sicherheit'],
  ] as const)
    expect(tile(area)).toHaveTextContent(label);
  expect(screen.queryByText('Bisherige Systemeinstellungen')).toBeNull();

  fireEvent.click(launch('Arbeitsprofile'));
  expect(screen.getByTestId('destination')).toHaveTextContent(
    '/arbeitsprofile',
  );
  expect(
    screen.getByRole('heading', { name: 'Ziel Arbeitsprofile' }),
  ).toBeVisible();
  back();
  fireEvent.click(launch('Abläufe & Chats'));
  expect(screen.getByTestId('destination')).toHaveTextContent('/ablaeufe');
  expect(
    screen.getByRole('heading', { name: 'Ziel Ablaufwerkstatt' }),
  ).toBeVisible();
  back();
  fireEvent.click(launch('Wirksame Einstellungen'));
  expect(screen.getByTestId('destination')).toHaveTextContent(
    '/settings?view=control',
  );
  expect(
    screen.getByRole('heading', { name: 'Autorisiertes N06' }),
  ).toBeVisible();
  back();
  fireEvent.click(tile(6)!);
  expect(screen.getByTestId('destination')).toHaveTextContent(
    '/settings?area=6',
  );
  expect(
    screen.getByRole('region', { name: 'Kapazität im Datenbereich' }),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'Tabellen & Beziehungen', level: 2 }),
  ).toBeVisible();
});

it('honors distinct route grants, retains legacy search, and opens N06 without the scheduler grant', () => {
  const scheduler = deniedRoute('/settings/automation/schedules');
  const profiles = deniedRoute('/arbeitsprofile');
  const flows = deniedRoute('/ablaeufe');
  const crm = deniedRoute('/settings/general');
  const { rerender } = render(view(new Set([scheduler])));
  expect(tile(0)).toBeUndefined();
  expect(launch('Abläufe & Chats')).toBeVisible();
  fireEvent.click(launch('Wirksame Einstellungen'));
  expect(
    screen.getByRole('heading', { name: 'Autorisiertes N06' }),
  ).toBeVisible();
  back();

  rerender(view(new Set([flows])));
  expect(screen.queryByRole('link', { name: 'Abläufe & Chats' })).toBeNull();
  expect(tile(0)).toHaveTextContent('Abläufe');
  fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
  const search = within(screen.getByRole('dialog'));
  fireEvent.change(search.getByRole('searchbox'), {
    target: { value: 'Automatisierung' },
  });
  expect(
    search.getAllByRole('button').some((item) => item.dataset.id === '0'),
  ).toBe(true);
  fireEvent.click(search.getByRole('button', { name: 'Schließen' }));

  rerender(view(new Set([profiles, crm])));
  for (const name of [
    'Arbeitsprofile',
    'Abläufe & Chats',
    'Wirksame Einstellungen',
  ])
    expect(screen.queryByRole('link', { name })).toBeNull();
  expect(screen.queryByRole('button', { name: /Datenbereiche/u })).toBeNull();
  expect(tile(6)).toHaveTextContent('CRM & Daten');
  expect(tile(2)).toBeVisible();

  rerender(view(new Set(), true));
  expect(screen.queryByRole('link', { name: 'Arbeitsprofile' })).toBeNull();
});
