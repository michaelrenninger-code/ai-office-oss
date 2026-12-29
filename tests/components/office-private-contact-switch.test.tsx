import { renderWithApp } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, useLocation } from 'react-router';
import { expect, it, vi } from 'vitest';
import type {
  Catalog,
  OfficeClient,
  PersonalContactsClient,
  Profile,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { OfficeSwitch } from '../../client/layouts/components/office-switch.js';
import { RouteLeaveBoundary } from '../../client/routing/route-leave-boundary.js';
import { PrivateContacts } from '../../client/pages/profile-preview/PrivateContacts.js';
import deDE from '../../client/locales/de-DE.js';
import metadata from '../../package.json' with { type: 'json' };

const source = {
  ...blankProfile,
  id: 'personal',
  scope: 'personal-scope',
  name: 'Privatprofil',
  revision: 1,
  draft: false,
  personalOnly: true,
  labels: [
    {
      id: 'family',
      kind: 'contact',
      name: 'Familie',
      icon: 'neutral',
      color: '',
      active: true,
      related: [],
    },
  ],
} satisfies Profile;
const target = { id: 'other', name: 'Anderes Arbeitsprofil', revision: 2 };
const catalog: Catalog = {
  profiles: [source],
  scopes: [],
  accounts: [],
  companies: [],
  contacts: [],
  writeScopes: [source.scope],
  canCreatePersonal: true,
};

vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmApi:
    () =>
    async (
      _path: string,
      _method: string,
      input: { select?: { id: string } },
    ) => ({
      data: input.select
        ? [target].filter(({ id }) => id === input.select?.id)
        : [source, target],
    }),
  useCrmText: () => ({ language: 'de-DE' }),
  useCrmAccessRevision: () => ({ user: 'test-user', stamp: { scope: 'test' } }),
  useLiveSessionUserId: () => 'test-user',
}));
const setOpenMobile = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/ui/sidebar.js', () => ({
  useSidebar: () => ({ setOpenMobile }),
}));

async function setup({ locale = 'de-DE', hidden = false } = {}) {
  const user = userEvent.setup();
  setOpenMobile.mockClear();
  const save = vi.fn(async (value: Profile, _key: string) => ({
    ...value,
    revision: value.revision + 1,
  }));
  const previewContacts = vi.fn();
  const confirmContacts = vi.fn();
  const api = {
    save,
    previewContacts,
    confirmContacts,
  } as unknown as OfficeClient & PersonalContactsClient;
  const route = '/arbeitsprofile?work=personal&revision=1&panel=contacts';
  const done = vi.fn();
  function Editor() {
    const { pathname, search } = useLocation();
    const editing =
      pathname === '/arbeitsprofile' &&
      new URLSearchParams(search).get('work') === source.id;
    return (
      <>
        <OfficeSwitch compact={false}>Office</OfficeSwitch>
        <Link to='/ordinary'>Andere Seite</Link>
        {editing ? (
          <PrivateContacts
            profile={source}
            api={api}
            catalog={catalog}
            done={done}
          />
        ) : (
          <h2>{target.name}</h2>
        )}
      </>
    );
  }
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (concealed = hidden) => (
    <QueryClientProvider client={queries}>
      <RouteLeaveBoundary hidden={concealed}>
        <Editor />
      </RouteLeaveBoundary>
    </QueryClientProvider>
  );
  const app = await renderWithApp(tree(), {
    route,
    locale,
    namespace: metadata.name,
    namespaces: { [metadata.name]: deDE },
  });
  const tab = within(app.container);
  async function switchAtLogo() {
    await user.click(
      await tab.findByRole('button', {
        name: 'Profil wechseln · Privatprofil',
      }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: target.name }),
    );
  }
  async function adopt() {
    const field = tab.getByRole('textbox');
    fireEvent.change(field, {
      target: { value: 'Kontaktart Nachbarn anlegen' },
    });
    field.focus();
    await user.keyboard('{Enter}');
    await user.click(
      tab.getByRole('button', {
        name: /In Entwurf übernehmen|Add to draft|加入草稿/,
      }),
    );
  }
  return {
    tab,
    user,
    save,
    confirmContacts,
    previewContacts,
    done,
    switchAtLogo,
    adopt,
    conceal: (value: boolean) => app.rerender(tree(value)),
  };
}

it('offers only discard or staying for an unsaved person reached from the private contact entry', async () => {
  const { user, save, confirmContacts, switchAtLogo } = await setup();
  await user.click(screen.getByRole('button', { name: 'Personen hinzufügen' }));
  await user.click(screen.getByRole('button', { name: 'Einzelanlage' }));
  await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Testperson');
  await switchAtLogo();
  let dialog = within(await screen.findByRole('alertdialog'));
  expect(dialog.queryByRole('button', { name: /sichern/ })).toBeNull();
  const stay = dialog.getByRole('button', { name: 'Hier bleiben' });
  await waitFor(() => expect(stay).toHaveFocus());
  await user.click(stay);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Profil wechseln · Privatprofil' }),
    ).toHaveFocus(),
  );
  expect(setOpenMobile).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue(
    'Testperson',
  );
  await switchAtLogo();
  dialog = within(await screen.findByRole('alertdialog'));
  await user.click(
    dialog.getByRole('button', { name: 'Verwerfen und wechseln' }),
  );
  expect(
    await screen.findByRole('heading', { name: target.name }),
  ).toBeVisible();
  expect(setOpenMobile).toHaveBeenCalledExactlyOnceWith(false);
  expect(save).not.toHaveBeenCalled();
  expect(confirmContacts).not.toHaveBeenCalled();
});

it('waits for the existing inactive type draft save and removes no contact or source context', async () => {
  const {
    user,
    save,
    confirmContacts,
    previewContacts,
    done,
    switchAtLogo,
    adopt,
  } = await setup();
  const pending = Promise.withResolvers<Profile>();
  save.mockReturnValueOnce(pending.promise);
  await adopt();
  await switchAtLogo();
  const dialog = within(await screen.findByRole('alertdialog'));
  await user.click(
    dialog.getByRole('button', {
      name: 'Entwurf bei Privatprofil sichern und wechseln',
    }),
  );
  expect(dialog.getByRole('status')).toHaveTextContent(
    'Entwurf wird gesichert',
  );
  expect(screen.queryByRole('heading', { name: target.name })).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
  const [submitted, key] = save.mock.calls[0];
  expect(key).toBeTruthy();
  expect(submitted).toMatchObject({
    id: source.id,
    revision: source.revision,
    contacts: source.contacts,
  });
  expect(submitted.labels).toEqual([
    ...source.labels,
    expect.objectContaining({
      name: 'Nachbarn',
      kind: 'contact',
      active: false,
    }),
  ]);
  await act(async () =>
    pending.resolve({ ...submitted, revision: source.revision + 1 }),
  );
  expect(
    await screen.findByRole('heading', { name: target.name }),
  ).toBeVisible();
  expect(done).not.toHaveBeenCalled();
  expect(previewContacts).not.toHaveBeenCalled();
  expect(confirmContacts).not.toHaveBeenCalled();
});

it('leaves the existing draft open after save fails and keeps unrelated navigation generic', async () => {
  const { user, save, switchAtLogo, adopt } = await setup();
  save.mockRejectedValueOnce(Error('test failure'));
  await adopt();
  await switchAtLogo();
  const dialog = within(await screen.findByRole('alertdialog'));
  await user.click(
    dialog.getByRole('button', {
      name: 'Entwurf bei Privatprofil sichern und wechseln',
    }),
  );
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'Entwurf konnte nicht gesichert werden',
  );
  await user.click(dialog.getByRole('button', { name: 'Hier bleiben' }));
  expect(screen.getByText('Nachbarn · Noch nicht gespeichert')).toBeVisible();
  await user.click(screen.getByRole('link', { name: 'Andere Seite' }));
  const generic = within(await screen.findByRole('alertdialog'));
  expect(
    generic.queryByRole('button', { name: /sichern und wechseln/ }),
  ).toBeNull();
  expect(generic.getByRole('button', { name: 'Abbrechen' })).toBeVisible();
});

it.each([
  [
    'en-US',
    'Save draft in Privatprofil and switch',
    'Stay here',
    'Discard and switch',
  ],
  ['zh-CN', '将草稿保存到 Privatprofil 并切换', '留在此处', '放弃更改并切换'],
])(
  'displays the profile choice and localized options for %s',
  async (locale, save, stay, discard) => {
    const { user, switchAtLogo, adopt } = await setup({ locale });
    await adopt();
    await switchAtLogo();
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByRole('button', { name: save })).toBeVisible();
    expect(dialog.getByRole('button', { name: discard })).toBeVisible();
    await user.click(dialog.getByRole('button', { name: stay }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  },
);

it('prevents a delayed draft response from resuming the switch after concealment', async () => {
  const { user, save, switchAtLogo, adopt, conceal } = await setup();
  const pending = Promise.withResolvers<Profile>();
  save.mockReturnValueOnce(pending.promise);
  await adopt();
  await switchAtLogo();
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Entwurf bei Privatprofil sichern und wechseln',
    }),
  );
  await act(async () => conceal(true));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await act(async () =>
    pending.resolve({ ...source, revision: source.revision + 1 }),
  );
  await act(async () => conceal(false));
  expect(screen.getByText('Nachbarn · Noch nicht gespeichert')).toBeVisible();
  expect(screen.queryByRole('heading', { name: target.name })).toBeNull();
});

it('keeps the active profile and input in a second tab while the first tab switches', async () => {
  const first = await setup();
  const second = await setup();
  await second.user.click(
    second.tab.getByRole('button', { name: 'Personen hinzufügen' }),
  );
  await second.user.click(
    second.tab.getByRole('button', { name: 'Einzelanlage' }),
  );
  await second.user.type(
    second.tab.getByRole('textbox', { name: 'Name' }),
    'Zweite Eingabe',
  );
  await first.adopt();
  await first.switchAtLogo();
  await first.user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Verwerfen und wechseln',
    }),
  );
  expect(
    await first.tab.findByRole('heading', { name: target.name }),
  ).toBeVisible();
  const recentKey = Object.keys(window.localStorage).find((key) =>
    key.endsWith(':test-user:work'),
  );
  if (!recentKey) throw Error('Missing fixture profile selection');
  await act(async () =>
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: recentKey,
        newValue: target.id,
        storageArea: window.localStorage,
      }),
    ),
  );
  expect(
    second.tab.getByRole('button', { name: 'Profil wechseln · Privatprofil' }),
  ).toBeVisible();
  expect(second.tab.getByRole('textbox', { name: 'Name' })).toHaveValue(
    'Zweite Eingabe',
  );
});
