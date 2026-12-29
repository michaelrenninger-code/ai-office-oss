// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { vi, it, expect, afterEach } from 'vitest';
import { MemoryRouter, useSearchParams } from 'react-router';
import { OfficeDesk } from '../../client/pages/settings/office-desk.js';
const directory = [
  { profileId: 'a', name: 'Werk', kind: 0 },
  { profileId: 'b', name: 'Büro', kind: 0 },
];
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: 'de-DE', text: (k: string) => k }),
  useSessionUserId: () => 'u',
  useEvidenceQuery: () => ({ data: [], refetch: vi.fn() }),
  useSessionUser: () => ({ id: 'u', name: 'Team' }),
  useCrmApi: () => vi.fn(),
  useCrmQuery: (path: string) => ({
    refetch: vi.fn(),
    data:
      path === 'users/me/preferences'
        ? {}
        : path === 'systemSettings/officeDirectory'
          ? directory
          : [],
  }),
}));
vi.mock('../../client/layouts/components/use-locale-change.js', () => ({
  useLocaleChange: () => vi.fn(),
}));
vi.mock('@nocobase/app-plugin-i18n/client', () => ({
  useAppLocale: () => ({ locales: [] }),
}));
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: vi.fn(),
  }),
}));
afterEach(cleanup);
function Shell() {
  const [params] = useSearchParams();
  return (
    <>
      <output data-testid='params'>{params.toString()}</output>
      <OfficeDesk
        groups={[{ index: 9, title: 'Weitere Module', links: [] }]}
        area={params.get('area')}
        allowed={true}
      />
    </>
  );
}
it('retains the chosen profile on home and when opening the area again', () => {
  render(
    <MemoryRouter initialEntries={['/settings?area=9&profile=b']}>
      <Shell />
    </MemoryRouter>,
  );
  fireEvent.click(document.querySelector('[data-control-id=home]')!);
  expect(screen.getByTestId('params').textContent).toBe('profile=b');
  fireEvent.click(document.querySelector('[data-control-id=tile]')!);
  expect(screen.getByTestId('params').textContent).toBe('area=9&profile=b');
});
