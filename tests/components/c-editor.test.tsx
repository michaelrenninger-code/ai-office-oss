import { Blob as NodeBlob } from 'node:buffer';
import { renderWithApp } from '@nocobase/app-testing/client';
import { Route, Routes } from 'react-router';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  Catalog,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import Editor from '../../client/pages/profile-preview/Editor.js';
import {
  RouteLeaveBoundary,
  useProfileSwitchNavigation,
} from '../../client/routing/route-leave-boundary.js';
import enUS from '../../client/locales/en-US.js';
import metadata from '../../package.json' with { type: 'json' };

const locale = vi.hoisted(() => ({ value: 'de-DE' }));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: locale.value }),
}));

const scopes = [
  { id: 'scope-first', name: 'Nord' },
  { id: 'scope-second', name: 'Süd' },
];
const profiles: Profile[] = [
  {
    id: 'first-profile',
    name: 'Planung',
    draft: false,
    revision: 4,
    scope: scopes[0].id,
    icon: 'neutral',
    color: 'copper',
    accounts: [],
    companies: ['first-company'],
    contacts: [],
    domains: [],
    excluded: [],
    labels: [
      {
        id: 'a-type',
        name: 'Einkauf',
        icon: 'neutral',
        color: 'copper',
        kind: 'contact',
        active: true,
        related: [],
      },
      {
        id: 'a-peer',
        name: 'Architektur',
        icon: 'studio',
        color: 'amber',
        kind: 'contact',
        active: true,
        related: [],
      },
      {
        id: 'a-role',
        name: 'Bestellung',
        icon: 'neutral',
        color: 'copper',
        kind: 'role',
        active: true,
        related: ['a-type'],
      },
    ],
  },
  {
    id: 'second-profile',
    name: 'Planung',
    draft: false,
    revision: 8,
    scope: scopes[1].id,
    icon: 'neutral',
    color: 'copper',
    accounts: [],
    companies: ['second-company'],
    contacts: [],
    domains: [],
    excluded: [],
    labels: [
      {
        id: 'b-type',
        name: 'Einkauf',
        icon: 'neutral',
        color: 'copper',
        kind: 'contact',
        active: true,
        related: [],
      },
    ],
  },
];

function fixture() {
  const catalog: Catalog = {
    profiles: structuredClone(profiles),
    scopes,
    accounts: [{ id: 'account-a', name: 'Testpostfach' }],
    companies: [
      { id: 'first-company', name: 'Werkstatt', scope: scopes[0].id },
      { id: 'second-company', name: 'Werkstatt', scope: scopes[1].id },
    ],
    contacts: [],
  };
  const save = vi.fn(async (value: Profile, _operation: string) => {
    const saved = {
      ...value,
      id: value.id || 'created-profile',
      ...(value.logo
        ? { logo: { ...value.logo, id: value.logo.id ?? 'b'.repeat(64) } }
        : {}),
      revision: value.revision + 1,
    };
    catalog.profiles = [
      ...catalog.profiles.filter((profile) => profile.id !== saved.id),
      saved,
    ];
    return saved;
  });
  const api: OfficeClient = {
    catalog: vi.fn(async () => structuredClone(catalog)),
    save,
    list: vi.fn(),
    detail: vi.fn(),
    preview: vi.fn(),
    confirm: vi.fn(),
    undo: vi.fn(),
    later: vi.fn(),
    history: vi.fn(),
  };
  return { api, save };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  locale.value = 'de-DE';
});

it('X09-UI keeps the selected record, role links and label IDs through rename, reorder, reopen and locale switch', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  const view = render(<Editor api={api} initialProfile={profiles[0]} />);
  await user.clear(await screen.findByLabelText(/^Profilname/));
  await user.type(screen.getByLabelText(/^Profilname/), 'Planung Nord');
  await user.click(
    screen.getByRole('button', { name: 'Arten und Bezeichnungen' }),
  );
  await user.click(screen.getByRole('button', { name: 'Einkauf Aktiv' }));
  await user.clear(screen.getByLabelText('Bezeichnung', { selector: 'input' }));
  await user.type(
    screen.getByLabelText('Bezeichnung', { selector: 'input' }),
    'Lieferplanung',
  );
  await user.click(screen.getByRole('button', { name: /^Farbe wählen/ }));
  await user.click(screen.getByRole('button', { name: 'Schiefer' }));
  await user.click(screen.getByRole('button', { name: 'Nach unten' }));
  await user.click(screen.getByRole('button', { name: 'Vorschau' }));
  expect(
    screen.getAllByText('Planung Nord', { selector: 'span', exact: true })
      .length,
  ).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Profil speichern' }));
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][0]).toMatchObject({
    id: profiles[0].id,
    scope: scopes[0].id,
    revision: 4,
    name: 'Planung Nord',
    companies: ['first-company'],
    labels: [
      { id: 'a-peer' },
      { id: 'a-type', name: 'Lieferplanung', color: 'slate' },
      { id: 'a-role', related: ['a-type'] },
    ],
  });
  view.unmount();
  locale.value = 'en-US';
  render(<Editor api={api} />);
  expect(
    await screen.findByRole('button', { name: /Planung Nord.*Nord/ }),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: /Planung.*Süd/ })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Planung Nord.*Nord/ }));
  expect(await screen.findByLabelText(/^Profile name/)).toHaveProperty(
    'value',
    'Planung Nord',
  );
  await user.click(screen.getByRole('button', { name: 'Types and labels' }));
  expect(
    screen.getByRole('button', { name: 'Lieferplanung Active' }),
  ).toBeTruthy();
});

it('X12-UI uses the same design in editor and review, shows dependencies and discards a canceled change', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  render(<Editor api={api} />);
  await user.click(
    await screen.findByRole('button', { name: /Planung.*Nord/ }),
  );
  await user.click(screen.getByRole('button', { name: /^Symbol wählen/ }));
  await user.type(
    screen.getByRole('textbox', { name: 'Symbol suchen' }),
    'Industrie',
  );
  const icons = screen.getByRole('region', { name: 'Branchenmotive' });
  await user.click(within(icons).getByRole('button', { name: 'Industrie' }));
  expect(
    within(icons)
      .getByRole('button', { name: 'Industrie' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  await user.click(screen.getByRole('button', { name: /^Farbe wählen/ }));
  await user.click(screen.getByRole('button', { name: 'Marine' }));
  await user.click(screen.getByRole('button', { name: 'Vorschau' }));
  expect(
    screen
      .getAllByText('Planung', { selector: 'span', exact: true })
      .some(
        (element) =>
          element.closest('.desk-tile')?.getAttribute('data-tone') === 'navy',
      ),
  ).toBe(true);
  await user.click(
    screen.getByRole('button', { name: 'Arten und Bezeichnungen' }),
  );
  await user.click(screen.getByRole('button', { name: 'Einkauf Aktiv' }));
  await user.click(screen.getByRole('button', { name: 'Deaktivieren' }));
  expect(screen.getByText('Verwendet von')).toBeTruthy();
  expect(screen.getByText('Bestellung', { selector: 'li' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
  await user.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
  expect(save).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole('button', { name: /Planung.*Nord/ }),
  );
  expect(
    screen.getByRole('button', { name: /Symbol wählen.*Neutral/ }),
  ).toBeTruthy();
});

it('undoes a text edit and restores a renamed duplicate under the same ID before saving', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  const preview = vi.fn(async (value: Profile) => value);
  api.draftPreview = preview;
  render(<Editor api={api} />);
  const button = (name: string) =>
    screen.getByRole('button', { name, exact: true });
  await user.click(
    await screen.findByRole('button', { name: /Planung.*Nord/ }),
  );
  const subtitle = screen.getByRole('textbox', { name: 'Kurzbeschreibung' });
  await user.type(subtitle, 'Synthetische Prüfung');
  await user.click(button('Rückgängig'));
  expect((subtitle as HTMLInputElement).value).toBe('');
  await user.click(button('Wiederherstellen'));
  expect((subtitle as HTMLInputElement).value).toBe('Synthetische Prüfung');

  await user.click(button('Arten und Bezeichnungen'));
  await user.click(button('Einkauf Aktiv'));
  await user.click(button('Duplizieren'));
  const label = screen.getByRole('textbox', { name: 'Bezeichnung' });
  expect(document.activeElement).toBe(label);
  await user.clear(label);
  await user.type(label, 'Ersatzkontakt');
  await user.click(button('Vorschau'));
  const reviewedId = preview.mock.lastCall?.[0].labels.find(
    (row) => row.name === 'Ersatzkontakt',
  )?.id;
  expect(reviewedId).toBeTruthy();
  await user.click(button('Rückgängig'));
  expect((label as HTMLInputElement).value).toBe('Einkauf');
  await user.click(button('Rückgängig'));
  expect(screen.getAllByRole('button', { name: 'Einkauf Aktiv' })).toHaveLength(
    1,
  );
  await user.click(button('Wiederherstellen'));
  await user.click(button('Wiederherstellen'));
  expect(
    (screen.getByRole('textbox', { name: 'Bezeichnung' }) as HTMLInputElement)
      .value,
  ).toBe('Ersatzkontakt');

  await user.click(button('Abbrechen'));
  const confirmation = screen.getByRole('alertdialog');
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(confirmation).getByRole('button', { name: 'Weiter bearbeiten' }),
    ),
  );
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(button('Abbrechen')));
  expect(save).not.toHaveBeenCalled();

  await user.click(button('Vorschau'));
  await user.click(button('Profil speichern'));
  const saved = save.mock.calls[0][0];
  const duplicate = saved.labels.find((row) => row.name === 'Ersatzkontakt');
  expect(duplicate?.id).toBe(reviewedId);
  expect(duplicate?.id).not.toBe('a-type');
  expect(saved.labels.find((row) => row.id === 'a-role')?.related).toEqual([
    'a-type',
  ]);
});

it('holds a shell profile switch while editing and returns to the same draft on cancel', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  function Switch() {
    const change = useProfileSwitchNavigation();
    return (
      <button
        type='button'
        onClick={() =>
          void change({ pathname: '/other', search: '?work=second-profile' })
        }
      >
        Switch profile
      </button>
    );
  }
  await renderWithApp(
    <RouteLeaveBoundary hidden={false}>
      <Routes>
        <Route
          path='/editor'
          element={
            <>
              <Switch />
              <Editor api={api} initialProfile={profiles[0]} />
            </>
          }
        />
        <Route path='/other' element={<h2>Second profile</h2>} />
      </Routes>
    </RouteLeaveBoundary>,
    {
      route: '/editor',
      namespace: metadata.name,
      namespaces: { [metadata.name]: enUS },
    },
  );
  const name = await screen.findByLabelText<HTMLInputElement>(/^Profilname/);
  await user.type(name, ' Entwurf');
  const switchButton = screen.getByRole('button', { name: 'Switch profile' });
  await user.click(switchButton);
  const question = await screen.findByRole('alertdialog');
  await user.click(within(question).getByRole('button', { name: 'Cancel' }));
  expect(name.value).toBe('Planung Entwurf');
  expect(screen.queryByRole('heading', { name: 'Second profile' })).toBeNull();
  await user.click(switchButton);
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Confirm',
    }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Second profile' }),
  ).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it('P04-UI clears cross-mandate choices and saves only the current explicitly selected stable IDs', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  const done = vi.fn();
  render(<Editor api={api} onDone={done} />);
  await user.click(
    await screen.findByRole('button', { name: 'Leer beginnen' }),
  );
  await user.type(screen.getByLabelText(/^Profilname/), '  Neuanlage  ');
  const mandate = screen.getByRole('combobox', { name: /^Mandat/ });
  expect(mandate).toHaveAttribute('aria-required', 'true');
  expect(mandate).toHaveAccessibleDescription(/Beim Wechsel des Mandats/);
  mandate.focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('listbox')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(mandate).toHaveFocus();
  expect(mandate).toHaveTextContent('Wähle ein freigegebenes Mandat.');
  await chooseTransferOption(
    user,
    mandate,
    `${scopes[0].name} · ${scopes[0].id.slice(0, 8)}`,
  );
  await user.click(screen.getByRole('button', { name: 'Relevanz' }));
  expect(screen.queryByText(/second-c/)).toBeNull();
  await user.click(
    screen.getByRole('checkbox', { name: /Werkstatt.*first-co/ }),
  );
  await user.click(screen.getByRole('button', { name: 'Gestaltung' }));
  const currentMandate = screen.getByRole('combobox', { name: /^Mandat/ });
  await chooseTransferOption(
    user,
    currentMandate,
    'Wähle ein freigegebenes Mandat.',
  );
  expect(currentMandate).toHaveTextContent('Wähle ein freigegebenes Mandat.');
  await chooseTransferOption(
    user,
    currentMandate,
    `${scopes[1].name} · ${scopes[1].id.slice(0, 8)}`,
  );
  await user.click(screen.getByRole('button', { name: 'Relevanz' }));
  expect(screen.queryByRole('checkbox', { name: /first-co/ })).toBeNull();
  await user.click(
    screen.getByRole('checkbox', { name: /Werkstatt.*second-c/ }),
  );
  await user.click(screen.getByRole('button', { name: 'Vorschau' }));
  await user.click(screen.getByRole('button', { name: 'Profil speichern' }));
  expect(save).toHaveBeenCalledOnce();
  const [submitted, operation] = save.mock.calls[0];
  expect(submitted).toMatchObject({
    id: '',
    revision: 0,
    draft: false,
    name: 'Neuanlage',
    scope: scopes[1].id,
    companies: ['second-company'],
  });
  expect(operation).toMatch(/^\d+\.[0-9a-f-]{36}$/);
  expect(done).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'created-profile', scope: scopes[1].id }),
  );
});

it('P04 integrated import keeps a pending selection inside the editor', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  render(<Editor api={api} initialProfile={profiles[0]} />);
  await user.click(await screen.findByRole('button', { name: 'Relevanz' }));
  const file = screen.getByLabelText(/XLSX/i, { selector: 'input' });
  await user.upload(
    file,
    new File(['companyId\nfirst-company'], 'synthetic.csv', {
      type: 'text/csv',
    }),
  );
  expect(save).not.toHaveBeenCalled();
});
it('X01 X11 owner separately confirms inbox responsibility and scoped read sharing', async () => {
  const user = userEvent.setup();
  const { api } = fixture();
  const catalog = await api.catalog();
  catalog.writeScopes = [scopes[0].id];
  api.catalog = async () => catalog;
  api.responsibility = vi.fn(async () => ({ id: 'team' }));
  api.sharedCompanies = vi.fn(async () => []);
  api.changeShare = vi.fn(async () => ({ id: 'read' }));
  render(<Editor api={api} />);
  await user.click(
    await screen.findByRole('button', { name: 'Teamzuständigkeit' }),
  );
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: 'Postfächer' }),
    'Testpostfach',
  );
  await user.type(
    screen.getByLabelText('Benutzer-ID aus der Benutzerverwaltung'),
    'recipient',
  );
  await user.click(
    screen.getByRole('button', { name: 'Zuständigkeit zuweisen' }),
  );
  expect(api.responsibility).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Änderung bestätigen' }));
  expect(api.responsibility).toHaveBeenCalledWith(
    'account-a',
    'recipient',
    undefined,
  );
  await user.click(await screen.findByRole('button', { name: 'Profile' }));
  await user.click(
    await screen.findByRole('button', { name: /Planung.*Nord/ }),
  );
  await user.click(screen.getByRole('button', { name: 'Datenquellen' }));
  await user.click(screen.getByRole('button', { name: 'Firmenfreigaben' }));
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Firmen' }),
    'Werkstatt · first-co',
  );
  await user.type(
    screen.getByLabelText('Benutzer-ID aus der Benutzerverwaltung'),
    'recipient',
  );
  await user.type(
    screen.getByLabelText('Profil-ID der empfangenden Person'),
    'target',
  );
  await user.click(screen.getByRole('button', { name: 'Lesefreigabe prüfen' }));
  expect(api.changeShare).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Änderung bestätigen' }));
  expect(api.changeShare).toHaveBeenCalledWith(profiles[0], {
    action: 'offerCompany',
    recipient: 'recipient',
    destination: 'target',
    company: 'first-company',
  });
});

async function expandGuidedFields(
  user: ReturnType<typeof userEvent.setup>,
  step: string,
) {
  const toggle = screen.getByRole('button', {
    name: 'Alle Einstellungen · ' + step,
    expanded: false,
  });
  await user.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
}

it('B5-P uses the same profile submission from the form and guide, including a manual detour', async () => {
  const user = userEvent.setup();
  const submissions = [];
  for (const guided of [false, true]) {
    const { api, save } = fixture();
    const done = vi.fn();
    const view = render(<Editor api={api} onDone={done} />);
    await user.click(
      await screen.findByRole('button', {
        name: guided ? 'Mit Agent gestalten' : 'Leer beginnen',
      }),
    );
    await user.type(screen.getByLabelText(/^Profilname/), 'Neues Profil');
    await chooseTransferOption(
      user,
      screen.getByRole('combobox', { name: /^Mandat/ }),
      `${scopes[0].name} · ${scopes[0].id.slice(0, 8)}`,
    );
    if (guided) {
      expect(
        screen.getByText('Wie soll dein Profil heißen und aussehen?'),
      ).toBeTruthy();
      await user.click(
        screen.getByRole('button', { name: 'Antwort übernehmen und weiter' }),
      );
      expect(
        screen.getByText('Welche Arten und Rollen brauchst du?'),
      ).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Zum Formular' }));
      await user.click(screen.getByRole('button', { name: 'Gestaltung' }));
      expect(screen.getByLabelText(/^Profilname/)).toHaveProperty(
        'value',
        'Neues Profil',
      );
      await user.click(
        screen.getByRole('button', { name: 'Mit Agent gestalten' }),
      );
    }
    await user.click(screen.getByRole('button', { name: 'Relevanz' }));
    if (guided) await expandGuidedFields(user, 'Relevanz');
    await user.click(
      screen.getByRole('checkbox', { name: /Werkstatt.*first-co/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Vorschau' }));
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Profil speichern' }));
    expect(save).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'created-profile', revision: 1 }),
    );
    expect(save.mock.calls[0][0].companies).toEqual(['first-company']);
    submissions.push(save.mock.calls[0][0]);
    view.unmount();
  }
  expect(submissions[0]).toEqual(submissions[1]);
});

it('B5-P retains a profile-bound logo ID on edit and hides the logo after explicit save', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  const catalog = await api.catalog();
  const logo = {
    id: 'a'.repeat(64),
    png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgAB4hv9OQAAAABJRU5ErkJggg==',
  };
  await save({ ...catalog.profiles[0], logo }, 'fixture');
  save.mockClear();
  render(<Editor api={api} />);
  const card = await screen.findByRole('button', { name: /Planung.*Nord/ });
  expect(card.querySelector('img')?.src).toBe(
    'data:image/png;base64,' + logo.png,
  );
  expect(
    screen.getByRole('button', { name: /Planung.*Süd/ }).querySelector('img'),
  ).toBeNull();
  await user.click(card);
  await user.click(screen.getByRole('button', { name: 'Logo ausblenden' }));
  await user.click(screen.getByRole('button', { name: 'Vorschau' }));
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Profil speichern' }));
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][0].logo).toEqual({ ...logo, hidden: true });
  expect(
    (
      await screen.findByRole('button', { name: /Planung.*Nord/ })
    ).querySelector('img'),
  ).toBeNull();
});

it('stages deletion of the exact profile logo, allows cancellation and requires explicit save', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  const logo = {
    id: 'a'.repeat(64),
    png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgAB4hv9OQAAAABJRU5ErkJggg==',
  };
  await save({ ...profiles[0], logo }, 'fixture');
  save.mockClear();
  render(<Editor api={api} />);
  await user.click(
    await screen.findByRole('button', { name: /Planung.*Nord/ }),
  );
  const click = async (name: string) =>
    user.click(await screen.findByRole('button', { name }));
  await click('Logo ausblenden');
  await click('Logo beim Speichern löschen');
  await click('Logo behalten');
  await click('Logo ausblenden');
  await click('Logo beim Speichern löschen');
  await click('Vorschau');
  expect(
    (await screen.findAllByText(/Das Logo wird beim Speichern/)).filter(
      (node) => !node.closest('[hidden]'),
    ),
  ).toHaveLength(1);
  expect(save).not.toHaveBeenCalled();
  await click('Profil speichern');
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ logo: undefined }),
    expect.any(String),
    undefined,
    undefined,
    undefined,
    logo.id,
  );
});

it('B5-P keeps the profile logo and guided edit read-only in a read-only editor', async () => {
  const { api, save } = fixture();
  render(<Editor api={api} initialProfile={profiles[0]} allowWrite={false} />);
  expect(await screen.findByLabelText('Kachellogo')).toHaveProperty(
    'disabled',
    true,
  );
  expect(
    screen.queryByRole('button', { name: 'Mit Agent gestalten' }),
  ).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it('B5-P stages a bounded raster upload in the guide and gives it an ID only on save', async () => {
  const user = userEvent.setup({ applyAccept: false });
  const { api, save } = fixture();
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=';
  const bytes = Buffer.from(png, 'base64');
  const source = new File([bytes], 'synthetic.png', { type: 'image/png' });
  // jsdom's File slice has no arrayBuffer(). Keep the same bytes via Node's Blob.
  Object.defineProperty(source, 'slice', {
    value: (start: number, end: number) =>
      new NodeBlob([bytes.subarray(start, end)]),
  });
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 256;
      naturalHeight = 128;
      async decode() {}
    },
  );
  const createObjectURL = vi.fn(() => 'blob:logo-fixture');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    },
  );
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/png;base64,' + png,
  );
  const view = render(<Editor api={api} />);
  await user.click(
    (await screen.findAllByRole('button', { name: 'Profil anlegen' }))[0],
  );
  await user.click(screen.getByRole('button', { name: 'Mit Agent gestalten' }));
  await user.type(screen.getByLabelText(/^Profilname/), 'Kachelbeispiel');
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: /^Mandat/ }),
    `${scopes[0].name} · ${scopes[0].id.slice(0, 8)}`,
  );
  const input = screen.getByLabelText('Kachellogo');
  await user.upload(
    input,
    new File(['<svg/>'], 'reject.svg', { type: 'image/svg+xml' }),
  );
  expect(
    await screen.findByText(/Das Bild konnte nicht übernommen werden/),
  ).toBeTruthy();
  expect(createObjectURL).not.toHaveBeenCalled();
  await user.upload(input, source);
  expect(
    await screen.findByRole('button', { name: 'Logo entfernen' }),
  ).toBeTruthy();
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 128, 64);
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:logo-fixture');
  expect(
    view.container.querySelector('.desk-tile img')?.getAttribute('src'),
  ).toBe('data:image/png;base64,' + png);
  await user.click(screen.getByRole('button', { name: 'Vorschau' }));
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Profil speichern' }));
  expect(save.mock.calls[0][0].logo).toEqual({ png });
  const card = await screen.findByRole('button', {
    name: /Kachelbeispiel.*Nord/,
  });
  expect(card.querySelector('img')?.src).toBe('data:image/png;base64,' + png);
  expect(
    (await api.catalog()).profiles.find(({ name }) => name === 'Kachelbeispiel')
      ?.logo,
  ).toEqual({ png, id: 'b'.repeat(64) });
});

it('B6-P keeps a complex profile draft across the guided stations and manual review', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  render(<Editor api={api} onDone={vi.fn()} />);
  await user.click(
    await screen.findByRole('button', { name: 'Mit Agent gestalten' }),
  );
  await user.type(screen.getByLabelText(/^Profilname/), 'Druckerei Nord');
  await user.type(
    screen.getByLabelText('Kurzbeschreibung'),
    'Bestellungen und Lieferanten',
  );
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: /^Mandat/ }),
    `${scopes[0].name} · ${scopes[0].id.slice(0, 8)}`,
  );
  await user.click(screen.getByRole('button', { name: 'Forum' }));
  await user.click(
    screen.getByRole('button', { name: 'Antwort übernehmen und weiter' }),
  );
  await expandGuidedFields(user, 'Arten und Bezeichnungen');
  await user.click(screen.getByRole('button', { name: 'Hinzufügen' }));
  await user.type(
    screen.getByLabelText('Bezeichnung', { selector: 'input' }),
    'Einkauf',
  );
  await user.click(screen.getByRole('button', { name: 'Rollen' }));
  await user.click(screen.getByRole('button', { name: 'Hinzufügen' }));
  await user.type(
    screen.getByLabelText('Bezeichnung', { selector: 'input' }),
    'Bestellprüfung',
  );
  await user.click(
    screen.getByRole('checkbox', { name: /Einkauf.*Kontaktarten/ }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Antwort übernehmen und weiter' }),
  );
  await expandGuidedFields(user, 'Datenquellen');
  await user.click(screen.getByRole('checkbox', { name: /^Testpostfach/ }));
  await user.click(
    screen.getByRole('button', { name: 'Antwort übernehmen und weiter' }),
  );
  await expandGuidedFields(user, 'Relevanz');
  await user.click(
    screen.getByRole('checkbox', { name: /Werkstatt.*first-co/ }),
  );
  await user.type(
    screen.getByLabelText('Adressen und Domains'),
    'druckerei.example',
  );
  await user.type(
    screen.getByLabelText(/Ausgenommene/),
    'newsletter@druckerei.example',
  );
  await user.click(screen.getByRole('button', { name: 'Zum Formular' }));
  await user.click(screen.getByRole('button', { name: 'Vorschau' }));
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Profil speichern' }));
  const submitted = save.mock.calls[0][0];
  expect(submitted).toMatchObject({
    name: 'Druckerei Nord',
    subtitle: 'Bestellungen und Lieferanten',
    scope: scopes[0].id,
    motif: 3,
    accounts: ['account-a'],
    companies: ['first-company'],
    domains: ['druckerei.example'],
    excluded: ['newsletter@druckerei.example'],
  });
  const [type, role] = submitted.labels;
  expect(type).toMatchObject({ name: 'Einkauf', kind: 'contact' });
  expect(role).toMatchObject({
    name: 'Bestellprüfung',
    kind: 'role',
    related: [type.id],
  });
});

it('does not navigate on a delayed restoration receipt after leaving the profile session', async () => {
  const user = userEvent.setup();
  const { api, save } = fixture();
  const onDone = vi.fn();
  const first = profiles[0];
  const prior = { ...first, name: 'Earlier' };
  api.previousProfile = async () => ({
    profile: prior,
    template: false,
    version: first.revision - 1,
  });
  let finish!: (value: Profile) => void;
  const response = new Promise<Profile>((resolve) => {
    finish = resolve;
  });
  save.mockImplementationOnce(async () => response);
  const editor = render(
    <Editor api={api} initialProfile={first} onDone={onDone} />,
  );
  await user.click(
    await screen.findByRole('button', { name: 'Vorherige Fassung prüfen' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Fassung übernehmen' }),
  );
  expect(save).toHaveBeenCalledOnce();
  editor.unmount();
  await act(async () => {
    finish({ ...prior, revision: first.revision + 1 });
    await response;
  });
  expect(onDone).not.toHaveBeenCalled();
});
