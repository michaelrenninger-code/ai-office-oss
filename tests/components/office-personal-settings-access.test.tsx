import '../setup/office-server-bytes.js';
import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import { resolveLocalesContribution } from '@nocobase/i18n';
import { NamespaceScope } from '@nocobase/i18n/client';
import authenticationPlugin, {
  AuthenticationProvider,
  authenticationClientToken,
  createAuthClient,
} from '@nocobase/app-plugin-authentication/client';
import { signIn } from '@nocobase/app-plugin-authentication/testing';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import SettingsHomePage from '../../client/pages/settings/settings-home.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { buildPersonalSettingsNavigation } from '../../client/routing/route-navigation.js';
import clientRuntime from '../../client/runtime.js';
import { AppThemeProvider } from '../../client/theme/index.js';

import {
  fixture,
  origin,
  personalKey,
  preferencesPath,
  profileId,
  senderKey,
  writePath,
  writePreference,
} from './office-personal-settings-access-fixture.js';

const localeWrite = vi.hoisted(() => vi.fn());
vi.mock('@nocobase/app-plugin-i18n/client', async (original) => ({
  ...(await original<typeof import('@nocobase/app-plugin-i18n/client')>()),
  useAppLocale: () => ({
    locales: [],
    locale: 'en-US',
    setLocale: localeWrite,
  }),
}));

const profileRoute = '/settings?area=3&profile=' + profileId;

async function renderOffice(
  server: Awaited<ReturnType<typeof fixture>>['server'],
  cookie: string,
  initial = profileRoute,
) {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const runtime = await resolveAppRuntime(clientRuntime);
  const personal = buildPersonalSettingsNavigation(
    runtime.routes,
    new Set(),
  ).flatMap((category) => category.children.map(({ route }) => route));
  const security = personal.find((route) => route.name === 'accountSecurity');
  const appearance = personal.find(
    (route) => route.name === 'personalAppearance',
  );
  if (!security?.componentLoader || !appearance?.componentLoader)
    throw new Error('Registered personal settings are absent');
  const [{ default: Security }, { default: Appearance }] = await Promise.all([
    security.componentLoader(),
    appearance.componentLoader(),
  ]);
  const plugin = authenticationPlugin();
  const authLocales = await resolveLocalesContribution(plugin.locales!);
  const sessionServer = {
    ...server,
    fetch(request: Request) {
      const headers = new Headers(request.headers);
      headers.set('cookie', cookie);
      return server.fetch(new Request(request, { headers }));
    },
  };
  const client = createAuthClient({
    baseURL: origin,
    fetchOptions: {
      customFetchImpl: async (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set('cookie', cookie);
        headers.set('origin', origin);
        return server.fetch(new Request(input, { ...init, headers }));
      },
    },
  });
  const view = await renderWithApp(
    <AppThemeProvider
      storageKey='office-personal-test-mode'
      defaultTheme='light'
    >
      <AuthenticationProvider>
        <RouteTreeProvider routes={runtime.routes}>
          <Routes>
            <Route path='/settings' element={<SettingsHomePage />} />
            <Route
              path={security.path}
              element={
                <NamespaceScope ns={security.packageName}>
                  <Security />
                </NamespaceScope>
              }
            />
            <Route
              path={appearance.path}
              element={
                <>
                  <Appearance />
                  <Link to={profileRoute + '&topic=1'}>Office profile</Link>
                </>
              }
            />
          </Routes>
        </RouteTreeProvider>
      </AuthenticationProvider>
    </AppThemeProvider>,
    {
      route: initial,
      server: sessionServer,
      cookie,
      locale: 'en-US',
      strictTranslations: false,
      application: { namespace: 'crm', resources: { 'en-US': enUS } },
      namespaces: { [plugin.packageName]: authLocales },
      services(app) {
        app.container.instance(authenticationClientToken, client);
      },
    },
  );
  return {
    ...view,
    security,
    appearance,
    async switchAccount(nextCookie: string) {
      cookie = nextCookie;
      await act(async () => {
        await client.useSession.get().refetch();
      });
    },
  };
}

async function field(root: HTMLElement, id: string) {
  return waitFor(() => {
    const row = root.querySelector<HTMLElement>(
      '.reveal[data-id$="|' + id + '"]',
    );
    if (!row) throw new Error('Office field unavailable: ' + id);
    return row;
  });
}

async function openNative(path: string) {
  await screen.findAllByText('Synthetisches Profil', { exact: true });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: / verwalten$/ }));
  const link = await waitFor(() => {
    const found = screen
      .getAllByRole('link')
      .find((item) => item.getAttribute('href') === path);
    if (!found) throw new Error('Office link unavailable: ' + path);
    return found;
  });
  await user.click(link);
}

async function senderLanguage(root: HTMLElement) {
  await screen.findAllByText('Synthetisches Profil', { exact: true });
  return waitFor(() => {
    const picker = root.querySelector<HTMLElement>(
      '[data-field8="language"] button',
    );
    if (!picker) throw new Error('Sender language is unavailable');
    return picker;
  });
}

async function chooseSenderLanguage(root: HTMLElement, label: string) {
  await userEvent.click(await senderLanguage(root));
  await userEvent.click(
    within(await screen.findByRole('group', { name: 'Sprache' })).getByRole(
      'button',
      { name: label },
    ),
  );
}

function savedPreference(
  userId: string,
  key: string,
  expected: Record<string, string>,
  value: Record<string, string>,
) {
  return expect.objectContaining({
    method: 'POST',
    path: '/api' + writePath,
    idempotencyKey: expect.stringMatching(/\S/u),
    command: {
      expectedUserId: userId,
      key,
      expected,
      value: expect.objectContaining(value),
    },
    status: 200,
    cacheControl: expect.stringContaining('no-store'),
    result: { data: { key, saved: true } },
  });
}

it('E04-02 saves the sender language for the signed-in person and leaves the interface locale alone', async () => {
  localeWrite.mockClear();
  const { server, makeUser, writes } = await fixture();
  const first = await makeUser('sender-first', 'Deutsch');
  const second = await makeUser('sender-second', 'Französisch');
  const view = await renderOffice(server, first.session.cookie);
  const user = userEvent.setup();
  const language = await senderLanguage(view.container);
  expect(language.textContent).toContain('Deutsch');
  await chooseSenderLanguage(view.container, 'Englisch');
  const saveButton = screen.getByRole('button', { name: 'Entwurf übernehmen' });
  expect(saveButton).toHaveProperty('disabled', false);
  await user.click(saveButton);
  await waitFor(() =>
    expect(writes).toEqual([
      savedPreference(
        first.session.user.id,
        senderKey,
        { Sprache: 'Deutsch' },
        { Sprache: 'Englisch' },
      ),
    ]),
  );
  await waitFor(async () => {
    const response = await first.session.fetch(preferencesPath);
    expect((await response.json()).data[senderKey].Sprache).toBe('Englisch');
  });
  expect(localeWrite).not.toHaveBeenCalled();
  expect(
    (await first.session.fetch('/auth/sign-out', { method: 'POST' })).status,
  ).toBe(200);
  expect((await first.session.fetch(preferencesPath)).status).toBe(401);
  view.unmount();
  const other = await renderOffice(server, second.session.cookie);
  expect((await senderLanguage(other.container)).textContent).toContain(
    'Französisch',
  );
});

it('E04-13 opens native appearance from Office and reads its current theme back in Office', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  localStorage.removeItem('office-personal-test-mode');
  const { server, makeUser, holdPersonalWrite, writes } = await fixture();
  const { session } = await makeUser('appearance', 'Deutsch');
  const view = await renderOffice(server, session.cookie, '/settings?area=3');
  await openNative(view.appearance.path);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('radio', { name: /^Dark$/u }));
  expect(localStorage.getItem('office-personal-test-mode')).toBeNull();
  await user.click(
    await screen.findByRole('button', { name: /^(Apply|Übernehmen)$/u }),
  );
  expect(localStorage.getItem('office-personal-test-mode')).toBe('dark');
  await user.click(screen.getByRole('link', { name: 'Office profile' }));
  expect((await field(view.container, 'theme')).textContent).toContain(
    'Dunkel',
  );
  const nextAccount = await makeUser(
    'appearance-other',
    'Deutsch',
    'Wie das Gerät',
  );
  const gate = holdPersonalWrite();
  try {
    await user.click(await field(view.container, 'theme'));
    await user.click(await screen.findByRole('button', { name: /^Hell$/u }));
    await user.click(
      screen.getByRole('button', { name: 'Entwurf übernehmen' }),
    );
    await waitFor(() =>
      expect(writes).toEqual([
        savedPreference(
          session.user.id,
          personalKey,
          { Farbschema: 'Hell', Sprache: 'Französisch' },
          { Farbschema: 'Hell' },
        ),
      ]),
    );
    await gate.stored.promise;
    expect(localStorage.getItem('office-personal-test-mode')).toBe('dark');
    expect(
      (await session.fetch('/auth/sign-out', { method: 'POST' })).status,
    ).toBe(200);
    view.unmount();
    const next = await renderOffice(
      server,
      nextAccount.session.cookie,
      profileRoute + '&topic=1',
    );
    expect((await field(next.container, 'theme')).textContent).toContain(
      'Dunkel',
    );
    await act(async () => {
      gate.release.resolve();
      await gate.completed.promise;
    });
    expect(localStorage.getItem('office-personal-test-mode')).toBe('dark');
    const preferences = await nextAccount.session.fetch(preferencesPath);
    expect((await preferences.json()).data[personalKey].Farbschema).toBe(
      'Wie das Gerät',
    );
  } finally {
    gate.release.resolve();
  }
});

it('R19-E04-02 discards drafts and delayed save feedback on A to B to A in the same Office view', async () => {
  const { server, makeUser, holdPersonalWrite, writes } = await fixture();
  const first = await makeUser('switch-first', 'Deutsch');
  const other = await makeUser('switch-other', 'Französisch');
  const view = await renderOffice(server, first.session.cookie);
  const user = userEvent.setup();
  const language = (expected: string) =>
    waitFor(async () =>
      expect((await senderLanguage(view.container)).textContent).toContain(
        expected,
      ),
    );
  const choose = (label: string) => chooseSenderLanguage(view.container, label);
  await language('Deutsch');
  await choose('Englisch');
  await view.switchAccount(other.session.cookie);
  await language('Französisch');
  expect(screen.queryByText('Ungespeicherter Entwurf')).toBeNull();
  await choose('Englisch');
  await view.switchAccount(first.session.cookie);
  await language('Deutsch');
  expect(screen.queryByText('Ungespeicherter Entwurf')).toBeNull();

  const gate = holdPersonalWrite(senderKey);
  try {
    await choose('Englisch');
    await user.click(
      screen.getByRole('button', { name: 'Entwurf übernehmen' }),
    );
    await waitFor(() =>
      expect(writes).toEqual([
        savedPreference(
          first.session.user.id,
          senderKey,
          { Sprache: 'Deutsch' },
          { Sprache: 'Englisch' },
        ),
      ]),
    );
    await gate.stored.promise;
    await view.switchAccount(other.session.cookie);
    await language('Französisch');
    expect(screen.queryByText('Entwurf gespeichert')).toBeNull();
    await view.switchAccount(first.session.cookie);
    await language('Englisch');
    await act(async () => {
      gate.release.resolve();
      await gate.completed.promise;
    });
    expect(screen.queryByText('Entwurf gespeichert')).toBeNull();
    expect(screen.queryByText('Ungespeicherter Entwurf')).toBeNull();
    const response = await other.session.fetch(preferencesPath);
    expect((await response.json()).data[senderKey].Sprache).toBe('Französisch');
  } finally {
    gate.release.resolve();
  }
});

it('R21-E04-02 keeps a competing sender language until the user reloads it', async () => {
  localeWrite.mockClear();
  const { server, makeUser, writes } = await fixture();
  const { credentials, session } = await makeUser('sender-conflict', 'Deutsch');
  const secondSession = await signIn(server, credentials);
  const view = await renderOffice(server, session.cookie);
  const user = userEvent.setup();
  await chooseSenderLanguage(view.container, 'Englisch');
  expect((await senderLanguage(view.container)).textContent).toContain(
    'Englisch',
  );
  const base = { Sprache: 'Deutsch' };
  const external = { Sprache: 'Französisch' };
  const response = await writePreference(secondSession, {
    expectedUserId: session.user.id,
    key: senderKey,
    expected: base,
    value: external,
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    data: { key: senderKey, saved: true },
  });
  await user.click(screen.getByRole('button', { name: 'Entwurf übernehmen' }));
  const reload = await screen.findByRole('button', {
    name: 'Load current version',
  });
  expect(writes).toEqual([
    savedPreference(session.user.id, senderKey, base, external),
    expect.objectContaining({
      method: 'POST',
      path: '/api' + writePath,
      idempotencyKey: expect.stringMatching(/\S/u),
      status: 409,
      cacheControl: expect.stringContaining('no-store'),
      command: {
        expectedUserId: session.user.id,
        key: senderKey,
        expected: base,
        value: expect.objectContaining({ Sprache: 'Englisch' }),
      },
    }),
  ]);
  expect(writes[1]?.idempotencyKey).not.toBe(writes[0]?.idempotencyKey);
  expect((await senderLanguage(view.container)).textContent).toContain(
    'Englisch',
  );
  const storedLanguage = async () => {
    const read = await session.fetch(preferencesPath);
    expect(read.status).toBe(200);
    return (await read.json()).data[senderKey].Sprache;
  };
  expect(await storedLanguage()).toBe('Französisch');

  await user.click(reload);
  await waitFor(async () =>
    expect((await senderLanguage(view.container)).textContent).toContain(
      'Französisch',
    ),
  );
  expect(
    screen.queryByRole('button', { name: 'Load current version' }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Entwurf übernehmen' }),
  ).toHaveProperty('disabled', true);
  expect(await storedLanguage()).toBe('Französisch');
  expect(writes).toHaveLength(2);
  expect(localeWrite).not.toHaveBeenCalled();
});

it('E04-12 opens native security from Office and ends only the other sessions of this account', async () => {
  const { server, makeUser } = await fixture();
  const account = await makeUser('security-first', 'Deutsch');
  const secondSession = await signIn(server, account.credentials);
  const otherAccount = await makeUser('security-other', 'Französisch');
  expect((await secondSession.fetch(preferencesPath)).status).toBe(200);
  const view = await renderOffice(
    server,
    account.session.cookie,
    '/settings?area=3',
  );
  await openNative(view.security.path);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', {
      name: /sign out of all other devices/i,
    }),
  );
  const dialog = await waitFor(async () => {
    const confirm =
      screen.queryByRole('alertdialog') ?? screen.queryByRole('dialog');
    if (confirm) return confirm;
    expect((await secondSession.fetch(preferencesPath)).status).toBe(401);
  });
  if (dialog)
    await user.click(within(dialog).getByRole('button', { name: /sign out/i }));

  await waitFor(async () =>
    expect((await secondSession.fetch(preferencesPath)).status).toBe(401),
  );
  expect((await account.session.fetch(preferencesPath)).status).toBe(200);
  expect((await otherAccount.session.fetch(preferencesPath)).status).toBe(200);
});

it('W1.R shows saved and draft values separately and returns to the chosen field without writing', async () => {
  const { server, makeUser, writes } = await fixture();
  const { session } = await makeUser('sender-details', 'Deutsch');
  const view = await renderOffice(server, session.cookie);
  await chooseSenderLanguage(view.container, 'Englisch');
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Setting details' }));
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Setting details' }),
  );
  const row = dialog.getByText(senderKey + '/language').closest('section')!;
  expect(within(row).getByText('Saved').nextElementSibling?.textContent).toBe(
    'Deutsch',
  );
  expect(within(row).getByText('Draft').nextElementSibling?.textContent).toBe(
    'Englisch',
  );
  expect(
    within(row).getByText('In effect').nextElementSibling?.textContent,
  ).toBe('Unverified');
  await waitFor(() =>
    expect(
      dialog.getByText('Entry last changed').nextElementSibling?.textContent,
    ).toMatch(/\d{4}/u),
  );
  await user.click(
    dialog.getByRole('button', { name: 'Go to field · Sprache' }),
  );
  await screen.findByRole('group', { name: 'Sprache' });
  expect(writes).toEqual([]);
});
