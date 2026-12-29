import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import AppearancePage from '../../client/pages/me/appearance.js';
import { AppThemeProvider } from '../../client/theme/theme-provider.js';
import { AppearanceSession } from '../../client/theme/theme-session.js';
import {
  initializeTheme,
  themeStorageKeys,
} from '../../client/theme/theme-preferences.js';

const auth = vi.hoisted(() => ({
  userId: null as string | null,
  locale: 'de-DE',
}));
const root = document.documentElement;
const layout = () => ({
  mode: root.dataset.aiOfficeColorMode,
  preset: root.dataset.theme,
  color: root.dataset.aiOfficeColor,
  form: root.dataset.aiOfficeForm,
});
let dark = false;
let media: EventTarget;

vi.mock('@nocobase/app-plugin-authentication/client', () => ({
  useAuthentication: () => ({
    session: auth.userId ? { user: { id: auth.userId } } : null,
    isPending: false,
    preparation: 'ready',
  }),
}));
vi.mock('@nocobase/app-plugin-i18n/client', () => ({
  useAppLocale: () => ({
    locale: auth.locale,
    locales: [{ locale: auth.locale }],
  }),
}));
vi.mock('../../client/layouts/components/use-locale-change.js', () => ({
  useLocaleChange: () => vi.fn(),
}));

beforeEach(() => {
  auth.userId = null;
  localStorage.clear();
  dark = false;
  media = new EventTarget();
  vi.stubGlobal('matchMedia', (mediaQuery: string) => ({
    media: mediaQuery,
    get matches() {
      return dark;
    },
    addListener: (listener: EventListener) =>
      media.addEventListener('change', listener),
    removeListener: (listener: EventListener) =>
      media.removeEventListener('change', listener),
    addEventListener: media.addEventListener.bind(media),
    removeEventListener: media.removeEventListener.bind(media),
  }));
});

afterEach(() => vi.unstubAllGlobals());

function page() {
  return (
    <AppThemeProvider defaultTheme='light'>
      <AppearanceSession>
        <AppearancePage />
      </AppearanceSession>
    </AppThemeProvider>
  );
}

it('restores legacy startup mode and density, and then isolates restored preferences to their owner', async () => {
  const keys = themeStorageKeys('/main');
  localStorage.setItem(keys.mode, 'black');
  localStorage.setItem(keys.preset, 'default');
  initializeTheme('/main', ['compact', 'default']);
  expect(layout()).toEqual({
    mode: 'black',
    preset: 'default',
    color: 'sand',
    form: 'professional',
  });

  const view = render(page());
  expect(layout().mode).toBe('black');
  auth.userId = 'account-a';
  view.rerender(page());
  expect(layout()).toEqual({
    mode: 'black',
    preset: 'default',
    color: 'sand',
    form: 'professional',
  });
  expect(localStorage.getItem(keys.mode)).toBeNull();

  const user = userEvent.setup();
  await user.click(screen.getByRole('radio', { name: 'Schiefer / Blau' }));
  await user.click(screen.getByRole('radio', { name: 'Kreativ' }));
  expect(
    JSON.parse(localStorage.getItem(keys.account('account-a'))!),
  ).toMatchObject({
    color: 'sand',
    form: 'professional',
  });
  await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
  expect(layout()).toEqual({
    mode: 'black',
    preset: 'default',
    color: 'slate',
    form: 'creative',
  });

  auth.userId = 'account-b';
  view.rerender(page());
  expect(layout()).toEqual({
    mode: 'light',
    preset: 'compact',
    color: 'sand',
    form: 'professional',
  });
  await user.click(screen.getByRole('radio', { name: 'Graphit / Stein' }));
  expect(layout().color).toBe('graphite');

  view.unmount();
  expect(localStorage.getItem(keys.account('account-b'))).toBeNull();
  auth.userId = 'account-a';
  const restored = render(page());
  expect(layout()).toEqual({
    mode: 'black',
    preset: 'default',
    color: 'slate',
    form: 'creative',
  });
  auth.userId = null;
  restored.rerender(page());
  expect(layout().color).toBe('sand');
});

it('previews changes immediately, preserves the sample draft and restores previous and default appearance', async () => {
  auth.userId = 'preview-account';
  render(page());
  const user = userEvent.setup();
  const draft = screen.getByRole('textbox', { name: 'Beispieleingabe' });
  await user.type(draft, 'Beispielnotiz');
  const radio = screen.getByRole('radio', { name: 'Graphit / Stein' });
  await user.click(radio);
  expect(layout().color).toBe('graphite');
  expect(document.activeElement).toBe(radio);
  expect(draft).toHaveValue('Beispielnotiz');

  await user.click(screen.getByRole('button', { name: 'Beispiel öffnen' }));
  const dialog = await screen.findByRole('dialog', { name: 'Beispieldialog' });
  expect(dialog).toHaveTextContent('Beispielnotiz');
  await user.keyboard('{Escape}');

  await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
  expect(layout().color).toBe('sand');
  await user.click(radio);
  await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
  await user.click(
    screen.getByRole('button', {
      name: 'Vorherige Darstellung wiederherstellen',
    }),
  );
  expect(layout().color).toBe('sand');
  await user.click(screen.getByRole('radio', { name: 'Konservativ' }));
  expect(layout().form).toBe('conservative');
  await user.click(
    screen.getByRole('button', {
      name: 'Zurücksetzen',
    }),
  );
  expect(layout()).toEqual({
    mode: 'light',
    preset: 'compact',
    color: 'sand',
    form: 'professional',
  });
  expect(draft).toHaveValue('Beispielnotiz');
  const keys = themeStorageKeys('/main');
  expect(
    JSON.parse(localStorage.getItem(keys.account('preview-account'))!),
  ).toMatchObject({
    color: 'graphite',
  });
  await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
  expect(
    JSON.parse(localStorage.getItem(keys.account('preview-account'))!),
  ).toMatchObject({
    color: 'sand',
  });
});

it('falls back per invalid ID and follows the operating system through an open preview', async () => {
  auth.userId = 'system-account';
  const keys = themeStorageKeys('/main');
  localStorage.setItem(
    keys.account(auth.userId),
    JSON.stringify({
      mode: 'system',
      preset: 'unknown',
      color: 'graphite',
      form: 'unknown',
    }),
  );
  render(page());
  expect(layout()).toEqual({
    mode: 'light',
    preset: 'compact',
    color: 'graphite',
    form: 'professional',
  });

  const user = userEvent.setup();
  const draft = screen.getByRole('textbox', { name: 'Beispieleingabe' });
  await user.type(draft, 'Beispielnotiz');
  await user.click(screen.getByRole('button', { name: 'Beispiel öffnen' }));
  const dialog = screen.getByRole('dialog', { name: 'Beispieldialog' });
  const originalFocus = document.activeElement;
  act(() => {
    dark = true;
    media.dispatchEvent(new Event('change'));
  });
  expect(layout()).toEqual({
    mode: 'dark',
    preset: 'compact',
    color: 'graphite',
    form: 'professional',
  });
  expect(root).toHaveClass('dark');
  expect(dialog).toHaveTextContent('Beispielnotiz');
  expect(document.activeElement).toBe(originalFocus);
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('radio', { name: 'Schwarz' }));
  expect(layout()).toEqual({
    mode: 'black',
    preset: 'compact',
    color: 'graphite',
    form: 'professional',
  });
  expect(draft).toHaveValue('Beispielnotiz');
  await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
  expect(layout().mode).toBe('dark');
});
