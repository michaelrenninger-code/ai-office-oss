import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { UserMenu } from '../../client/layouts/components/user-menu.js';
import { AppThemeProvider } from '../../client/theme/theme-provider.js';
import { AppearanceSession } from '../../client/theme/theme-session.js';
import { themeStorageKeys } from '../../client/theme/theme-preferences.js';

vi.mock('@nocobase/app-plugin-authentication/client', () => ({
  useAuthentication: () => ({
    client: { signOut: vi.fn() },
    session: { user: { id: 'preview-owner', name: 'Test user' } },
    refresh: vi.fn(),
    isPending: false,
    preparation: 'ready',
  }),
}));
vi.mock('@nocobase/app-plugin-authentication/client/actions', () => ({
  useAuthenticationErrorResolver: () => vi.fn(),
}));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}));
vi.mock('@nocobase/app-client', async (load) => ({
  ...(await load<object>()),
  useClientApplication: () => ({
    config: { get: () => undefined },
    runtime: { routes: [] },
  }),
  usePersonalSettingsNavigation: () => ({ open: vi.fn() }),
}));
vi.mock('../../client/layouts/components/language-switcher.js', () => ({
  LanguageSwitcher: () => null,
}));

beforeEach(() => {
  localStorage.clear();
  const events = new EventTarget();
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: false,
    media,
    addListener: (listener: EventListener) =>
      events.addEventListener('change', listener),
    removeListener: (listener: EventListener) =>
      events.removeEventListener('change', listener),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  }));
});

afterEach(() => vi.unstubAllGlobals());

it('opens the same appearance controls in place, previews each choice and restores focus on Escape', async () => {
  const user = userEvent.setup();
  const keys = themeStorageKeys('/main');
  const saved = () => localStorage.getItem(keys.account('preview-owner'));
  const root = document.documentElement;
  render(
    <MemoryRouter initialEntries={['/leads']}>
      <AppThemeProvider defaultTheme='light'>
        <AppearanceSession>
          <UserMenu />
          <label>
            Current task draft
            <input defaultValue='Unsaved task' />
          </label>
        </AppearanceSession>
      </AppThemeProvider>
    </MemoryRouter>,
  );
  const trigger = screen.getByRole('button', { name: 'Open account menu' });
  const task = screen.getByRole('textbox', { name: 'Current task draft' });
  const open = async () => {
    trigger.focus();
    await user.keyboard('{Enter}');
    const appearance = await screen.findByRole('menuitem', {
      name: /^Appearance/u,
    });
    await user.click(appearance);
    return within(await screen.findByRole('dialog', { name: 'Appearance' }));
  };
  let dialog = await open();
  expect(dialog.getByRole('radio', { name: 'Light' })).toBeChecked();
  const mode = dialog.getByRole('radio', { name: 'Dark' });
  await user.click(mode);
  expect(root.dataset.aiOfficeColorMode).toBe('dark');
  expect(mode).toHaveFocus();
  expect(saved()).toBeNull();
  await user.keyboard('{Escape}');
  expect(root.dataset.aiOfficeColorMode).toBe('light');
  expect(trigger).toHaveFocus();
  expect(task).toHaveValue('Unsaved task');

  dialog = await open();
  await user.click(dialog.getByRole('radio', { name: 'Black' }));
  await user.click(dialog.getByRole('radio', { name: 'Slate / Blue' }));
  await user.click(dialog.getByRole('radio', { name: 'Spacious' }));
  await user.click(dialog.getByRole('button', { name: 'Apply' }));
  expect(JSON.parse(saved()!)).toMatchObject({
    mode: 'black',
    color: 'slate',
    preset: 'default',
  });
  expect(root.dataset.aiOfficeColorMode).toBe('black');
  expect(trigger).toHaveFocus();
  expect(task).toHaveValue('Unsaved task');
});
