import { chooseTransferValue } from './helpers/transfer-select.js';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  Catalog,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import Editor from '../../client/pages/profile-preview/Editor.js';
import { saveInput } from '../../server/providers/crm/c-profile.js';

vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: 'de-DE' }),
}));
afterEach(cleanup);

const first = 'test-profile-initial-scope';
const next = 'test-profile-other-scope';
const initialCatalog: Catalog = {
  profiles: [],
  scopes: [
    { id: first, name: 'Nord' },
    { id: next, name: 'Süd' },
  ],
  accounts: [{ id: 'mailbox-test', name: 'Prüfpostfach' }],
  companies: [{ id: 'company-test', name: 'Prüfwerkstatt', scope: first }],
  contacts: [
    {
      id: 'contact-test',
      name: 'Prüfkontakt',
      scope: first,
      companyId: 'company-test',
      email: 'contact@example.test',
    },
  ],
  tasks: [
    {
      id: 'task-test',
      name: 'Prüfaufgabe',
      companyId: 'company-test',
      dueAt: '',
    },
  ],
};

function fixture() {
  const state = structuredClone(initialCatalog);
  const api: OfficeClient = {
    catalog: async () => structuredClone(state),
    draftPreview: vi.fn(
      async (value: Profile) =>
        saveInput.parse({ action: 'save', profile: value }).profile,
    ),
    save: vi.fn(async (value: Profile) => {
      const submitted = saveInput.parse({ action: 'save', profile: value });
      const stored = {
        ...submitted.profile,
        id: '057fcb94-a31d-4caf-a2c7-fa8069f27e65',
        revision: 1,
      };
      state.profiles = [stored];
      return stored;
    }),
    list: vi.fn(),
    detail: vi.fn(),
    preview: vi.fn(),
    confirm: vi.fn(),
    undo: vi.fn(),
    later: vi.fn(),
    history: vi.fn(),
  };
  return api;
}

it.each([false, true])(
  'B8-P04 löst frühere Quellen bei der Mandatswahl im Profileditor (geführt: %s)',
  async (guided) => {
    const user = userEvent.setup();
    const api = fixture();
    render(<Editor api={api} onDone={guided ? vi.fn() : undefined} />);
    const button = (name: string) => screen.getByRole('button', { name });
    const click = (name: string) => user.click(button(name));
    const select = (name: RegExp) =>
      user.click(screen.getByRole('checkbox', { name }));
    if (guided) {
      await user.click(
        await screen.findByRole('button', { name: 'Mit Agent gestalten' }),
      );
    } else {
      await user.click(
        (await screen.findAllByRole('button', { name: 'Profil anlegen' }))[0],
      );
      await click('Leer beginnen');
    }
    await user.type(
      screen.getByLabelText(/^Profilname/),
      'Synthetische Prüfung',
    );
    await chooseTransferValue(user, screen.getByLabelText(/^Mandat/), first);
    await click('Relevanz');
    if (guided) await click('Alle Einstellungen · Relevanz');
    await select(/^Prüfwerkstatt/);
    await select(/^Prüfkontakt/);
    await user.type(
      screen.getByLabelText('Adressen und Domains'),
      'archive.example.test',
    );
    await user.type(
      screen.getByLabelText(/^Ausgenommene/),
      'private@example.test',
    );
    await click('Datenquellen');
    if (guided) await click('Alle Einstellungen · Datenquellen');
    await select(/^Prüfpostfach/);
    await select(/^Prüfaufgabe/);
    await click('Gestaltung');
    await chooseTransferValue(user, screen.getByLabelText(/^Mandat/), next);
    await click('Relevanz');
    if (guided) await click('Alle Einstellungen · Relevanz');
    expect(
      screen.queryByRole('checkbox', { name: /^Prüfwerkstatt/ }),
    ).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /^Prüfkontakt/ })).toBeNull();
    expect(screen.getByLabelText('Adressen und Domains')).toHaveValue('');
    expect(screen.getByLabelText(/^Ausgenommene/)).toHaveValue('');
    await click('Datenquellen');
    if (guided) await click('Alle Einstellungen · Datenquellen');
    expect(
      screen.getByRole('checkbox', { name: /^Prüfpostfach/ }),
    ).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /^Prüfaufgabe/ })).toBeNull();
    await click('Vorschau');
    await waitFor(() => expect(button('Profil speichern')).toBeEnabled());
    expect(api.draftPreview).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        scope: next,
        companies: [],
        contacts: [],
        accounts: [],
        domains: [],
        excluded: [],
      }),
      undefined,
    );
    expect(api.save).not.toHaveBeenCalled();
    await click('Profil speichern');
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: 'Synthetische Prüfung',
        scope: next,
        accounts: [],
        companies: [],
        contacts: [],
        tasks: [],
        domains: [],
        excluded: [],
      }),
      expect.any(String),
    );
    expect((await api.catalog()).profiles).toMatchObject([
      { scope: next, revision: 1 },
    ]);
  },
);
