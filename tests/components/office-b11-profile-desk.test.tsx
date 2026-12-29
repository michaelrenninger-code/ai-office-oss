import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  Catalog,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import Editor from '../../client/pages/profile-preview/Editor.js';
import { createProfileFromPreset } from '../../client/pages/profile-preview/profile-presets.js';

vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: 'de-DE' }),
}));
afterEach(cleanup);

function setup(profiles: Profile[] = []) {
  const catalog: Catalog = {
    profiles,
    scopes: [{ id: 'allowed', name: 'Nord' }],
    companies: [],
    accounts: [],
    contacts: [],
  };
  const save = vi.fn(async (p: Profile) => ({
    ...p,
    id: p.id || 'created',
    revision: p.revision + 1,
  }));
  const draftPreview = vi.fn(async (p: Profile) => p);
  const api: OfficeClient = {
    catalog: async () => catalog,
    save,
    draftPreview,
    list: vi.fn(),
    detail: vi.fn(),
    preview: vi.fn(),
    confirm: vi.fn(),
    undo: vi.fn(),
    later: vi.fn(),
    history: vi.fn(),
  };
  render(<Editor api={api} />);
  return { save, draftPreview, user: userEvent.setup() };
}

it('opens the chosen timeline step in the selected existing record and requires a matching pause preview before writing', async () => {
  const base = {
    ...createProfileFromPreset('demopoly'),
    id: 'existing',
    scope: 'allowed',
    revision: 4,
    draft: false,
  };
  const { user, save, draftPreview } = setup([
    base,
    { ...base, id: 'draft', name: 'Interner Entwurf', draft: true },
  ]);
  await user.click(
    await screen.findByRole('button', { name: 'Profilschritte' }),
  );
  await user.click(await screen.findByRole('button', { name: 'Vorschau' }));
  expect(screen.getByText(/Profil oder Vorlage/)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /Interner Entwurf.*Inaktiv/ }),
  ).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Demopoly.*Aktiv/ }));
  await user.click(
    screen.getByRole('button', { name: 'Deaktivierung prüfen' }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Profil deaktivieren' }),
    ).toHaveProperty('disabled', false),
  );
  expect(draftPreview.mock.lastCall?.[0]).toMatchObject({
    id: base.id,
    draft: true,
  });
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Profil deaktivieren' }));
  expect(save.mock.calls[0][0]).toEqual({ ...base, draft: true });
});

it('opens a prepared prospecting graph in the guided editor and saves an inactive draft in the chosen mandate', async () => {
  const { user, save } = setup();
  await user.click(
    await screen.findByRole('button', { name: /Kaltakquise.*Zielunternehmen/ }),
  );
  expect(screen.getByLabelText(/^Profilname/)).toHaveProperty(
    'value',
    'Kaltakquise',
  );
  expect(screen.getByLabelText(/^Mandat/)).toHaveProperty('value', '');
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: /^Mandat/ }),
    'Nord · allowed',
  );
  await user.click(screen.getByRole('button', { name: 'Entwurf speichern' }));
  const result = save.mock.calls[0][0];
  expect(result).toMatchObject({
    draft: true,
    scope: 'allowed',
    id: '',
    accounts: [],
    contacts: [],
    companies: [],
  });
  expect(result.labels.at(-1)).toMatchObject({
    name: 'Kontaktsperre',
    kind: 'field',
    related: [result.labels[1].id],
  });
});

it('keeps an active profile intact when its deactivation review is rejected', async () => {
  const base = {
    ...createProfileFromPreset('private'),
    id: 'bound',
    scope: 'allowed',
    revision: 2,
    draft: false,
  };
  const { user, save, draftPreview } = setup([base]);
  draftPreview.mockImplementation(async (p) => {
    if (p.draft) throw Error('assignment conflict');
    return p;
  });
  await user.click(
    await screen.findByRole('button', { name: 'Profilschritte' }),
  );
  await user.click(await screen.findByRole('button', { name: 'Vorschau' }));
  await user.click(
    screen.getByRole('button', { name: 'Deaktivierung prüfen' }),
  );
  expect(await screen.findByText(/Deaktivierung nicht bestätigt/)).toBeTruthy();
  const confirm = screen.getByRole('button', { name: 'Profil deaktivieren' });
  expect(confirm).toHaveProperty('disabled', true);
  await user.click(confirm);
  expect(save).not.toHaveBeenCalled();
});
