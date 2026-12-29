import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferValue } from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type {
  Column,
  Table,
  useOfficeProfile,
} from '../../client/pages/settings/use-office-profile.js';
import { TableDraft } from '../../client/pages/settings/office-table-draft.js';

const crm = vi.hoisted(() => ({ locale: 'de-DE', probe: vi.fn() }));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: crm.locale, text: (key: string) => key }),
  useCrmApi: () => crm.probe,
}));

const mobile: Column = {
  id: 'existing-mobile',
  name: 'Mobilnummer',
  type: 'Text',
  read: true,
  write: true,
};
const personal: Column = {
  ...mobile,
  id: 'existing-mobile-two',
  name: 'Mobiltelefon',
};
const protectedColumn: Column = {
  ...mobile,
  id: 'protected',
  name: 'Handynummer',
  protected: true,
};
const incompatible: Column = {
  ...mobile,
  id: 'other-type',
  name: 'Mobile number',
  type: 'Zahl',
};
const table: Table = {
  id: 'table',
  name: 'Kontakte',
  kind: 'Eigene Tabelle',
  fields: [mobile],
};

type Settings = ReturnType<typeof useOfficeProfile>;
async function setup({
  current = table,
  permitted = current,
  aliases,
  locale = 'de-DE',
}: {
  current?: Table;
  permitted?: Table;
  aliases?: Record<string, string>;
  locale?: string;
} = {}) {
  crm.locale = locale;
  crm.probe
    .mockReset()
    .mockResolvedValue({ data: { revision: 6, fields: 17 } });
  const user = userEvent.setup();
  const save = vi.fn<Settings['save']>(async () => true);
  const close = vi.fn();
  const profile = {
    tables: [current],
    busy: false,
    user: 'test-user',
    permitted: [permitted],
    save,
    reload: vi.fn(),
    data: {
      profileId: 'profile',
      revision: 6,
      role: 'Eigentümer',
      canReadTables: true,
      model: { tables: [current], receipts: [], fieldAliases: aliases },
    },
  } as unknown as Settings;
  const tree = (settings = profile) => (
    <TableDraft profile={settings} current={current} close={close} />
  );
  const app = await renderWithApp(tree(), { locale });
  const button = (name: string) =>
    screen.getByRole('button', { name, exact: true });
  async function name(value: string, field = 1) {
    const label = field === 1 ? 'Feldname' : `Feldname ${field}`;
    const entry = screen.getByRole('textbox', { name: label, exact: true });
    await user.clear(entry);
    await user.type(entry, value);
  }
  return {
    user,
    button,
    name,
    save,
    close,
    profile,
    probe: crm.probe,
    rerender: (settings: Settings) => app.rerender(tree(settings)),
  };
}

it('offers one compatible field as an explicit revision-bound alias and never adds a new column', async () => {
  const { user, button, name, save, close, probe } = await setup();
  await name('Handy');
  expect(
    screen.getByText('Mobilnummer gibt es bereits. Hier als ‚Handy‘ anzeigen?'),
  ).toBeVisible();
  expect(button('Struktur prüfen')).toBeDisabled();
  expect(button('Übernehmen')).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
  await user.click(button('Verwenden'));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    { action: 'fieldAlias', table: table.id, field: mobile.id, label: 'Handy' },
    6,
  );
  expect(close).toHaveBeenCalledTimes(1);
});

it('requires an explicit selection when there are several matches and clears the choice after a field changes', async () => {
  const current = {
    ...table,
    fields: [mobile, personal, incompatible, protectedColumn],
  };
  const { user, button, name, save } = await setup({ current });
  await name('Handy');
  const area = within(
    screen.getByRole('group', { name: 'Vorhandene Felder für ‚Handy‘ prüfen' }),
  );
  expect(
    area.getByText('Mobile number · Abweichende Felddefinition'),
  ).toBeVisible();
  expect(area.queryByText(/Handynummer/)).toBeNull();
  const picker = () =>
    area.getByRole('combobox', { name: 'Vorhandenes Feld wählen' });
  expect(picker()).toHaveAttribute('data-value', '');
  expect(button('Verwenden')).toBeDisabled();
  await chooseTransferValue(user, picker(), personal.id);
  expect(button('Verwenden')).toBeEnabled();
  const type = screen.getByRole('combobox', { name: 'Datenart' });
  await chooseTransferValue(user, type, 'Zahl');
  await chooseTransferValue(user, type, 'Text');
  expect(picker()).toHaveAttribute('data-value', '');
  expect(button('Verwenden')).toBeDisabled();
  await chooseTransferValue(user, picker(), mobile.id);
  await user.click(button('Verwenden'));
  expect(save.mock.calls[0][0]).toMatchObject({ field: mobile.id });
});

it('requires a valid distinct purpose for both probe and save and leaves the draft in place on cancellation', async () => {
  const { user, button, name, save, probe } = await setup();
  await name('Handy');
  const source = screen.getByRole('group', {
    name: /Mobilnummer gibt es bereits/,
  });
  const card = within(source);
  const purpose = () =>
    card.getByRole('textbox', { name: 'Grund für das neue Feld' });
  await user.click(button('Anderer Zweck …'));
  expect(button('Übernehmen')).toBeDisabled();
  await user.type(purpose(), 'xy');
  expect(button('Struktur prüfen')).toBeDisabled();
  await user.click(card.getByRole('button', { name: 'Abbrechen' }));
  expect(screen.getByRole('textbox', { name: 'Feldname' })).toHaveValue(
    'Handy',
  );
  expect(save).not.toHaveBeenCalled();
  await user.click(button('Anderer Zweck …'));
  await user.type(purpose(), '  Nummer des Bereitschaftstelefons  ');
  await user.click(button('Struktur prüfen'));
  expect(save).not.toHaveBeenCalled();
  const body = probe.mock.calls[0][2];
  const added = body.tables[0].fields[1];
  expect(body).toMatchObject({
    profileId: 'profile',
    revision: 6,
    purposes: { [added.id]: 'Nummer des Bereitschaftstelefons' },
  });
  expect(body.tables[0].fields[0]).toEqual(mobile);
  await user.click(button('Übernehmen'));
  expect(save.mock.calls[0][0]).toEqual({
    action: 'schema',
    tables: body.tables,
    purposes: body.purposes,
  });
});

it('shows each affected new field and waits for every reason without making partial alias writes', async () => {
  const { user, button, name, save } = await setup();
  await name('Handy');
  await user.click(button('＋ Feld ergänzen'));
  await name('Mobiltelefon', 2);
  expect(screen.getByText(/eigenen Einzelfeldentwurf/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Verwenden' })).toBeNull();
  const first = within(
    screen.getByRole('group', { name: 'Vorhandene Felder für ‚Handy‘ prüfen' }),
  );
  const second = within(
    screen.getByRole('group', {
      name: 'Vorhandene Felder für ‚Mobiltelefon‘ prüfen',
    }),
  );
  await user.click(first.getByRole('button', { name: 'Anderer Zweck …' }));
  await user.type(
    first.getByRole('textbox', { name: 'Grund für das neue Feld' }),
    'Dienstnummer',
  );
  expect(button('Übernehmen')).toBeDisabled();
  await user.click(second.getByRole('button', { name: 'Anderer Zweck …' }));
  await user.type(
    second.getByRole('textbox', { name: 'Grund für das neue Feld' }),
    'Pikettdienst',
  );
  expect(save).not.toHaveBeenCalled();
  await user.click(button('Übernehmen'));
  expect(save).toHaveBeenCalledTimes(1);
  const [submitted] = save.mock.calls[0];
  expect(submitted).toMatchObject({ action: 'schema' });
  expect(Object.values(submitted.purposes as object)).toEqual([
    'Dienstnummer',
    'Pikettdienst',
  ]);
});

it('does not disclose hidden fields or pass stale reasons after the active revision changes', async () => {
  const { user, name, button, save, profile, rerender } = await setup();
  await name('Handy');
  await user.click(button('Anderer Zweck …'));
  await user.type(
    screen.getByRole('textbox', { name: 'Grund für das neue Feld' }),
    'Reservetelefon',
  );
  expect(button('Übernehmen')).toBeEnabled();
  await act(async () =>
    rerender({ ...profile, data: { ...profile.data!, revision: 7 } }),
  );
  expect(button('Übernehmen')).toBeDisabled();
  expect(screen.queryByDisplayValue('Reservetelefon')).toBeNull();
  await act(async () =>
    rerender({ ...profile, permitted: [{ ...table, fields: [] }] }),
  );
  expect(screen.queryByText(/Mobilnummer/)).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Feldname' })).toHaveValue(
    'Handy',
  );
  expect(save).not.toHaveBeenCalled();
});

it.each([
  [
    'en-US',
    'Mobilnummer already exists. Display it here as “Handy”?',
    'Use existing field',
  ],
  ['zh-CN', '“Mobilnummer”已存在。是否在此处显示为“Handy”？', '使用现有字段'],
])('localizes the comparison in %s', async (locale, prompt, use) => {
  const { name, button } = await setup({ locale });
  await name('Handy');
  expect(screen.getByText(prompt)).toBeVisible();
  expect(button(use)).toBeEnabled();
});

it('keeps the field after a refused alias and requires a fresh comparison on the next revision', async () => {
  const current = { ...table, fields: [mobile, personal] };
  const { user, name, button, profile, save, close, rerender } = await setup({
    current,
  });
  save.mockResolvedValueOnce(false);
  await name('Handy');
  const picker = () =>
    screen.getByRole('combobox', { name: 'Vorhandenes Feld wählen' });
  await chooseTransferValue(user, picker(), personal.id);
  await user.click(button('Verwenden'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Bezeichnung konnte nicht übernommen werden',
  );
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Feldname' })).toHaveValue(
    'Handy',
  );
  await act(async () =>
    rerender({ ...profile, data: { ...profile.data!, revision: 7 } }),
  );
  expect(picker()).toHaveAttribute('data-value', '');
  expect(button('Verwenden')).toBeDisabled();
});

it('finds saved aliases and omits inaccessible, archived, and protected fields', async () => {
  const current = {
    ...table,
    fields: [
      mobile,
      { ...personal, read: false },
      { ...protectedColumn, id: 'archived', protected: false, archived: true },
      protectedColumn,
    ],
  };
  const { name } = await setup({
    current,
    aliases: { [mobile.id]: 'Rufgerät' },
  });
  await name('Rufgerät');
  const matches = await screen.findByRole('list', {
    name: 'Passende vorhandene Felder',
  });
  expect(matches.children).toHaveLength(1);
  expect(matches).toHaveTextContent('Mobilnummer');
  expect(matches).not.toHaveTextContent('Mobiltelefon');
  expect(matches).not.toHaveTextContent('Handynummer');
});

it('hides both write choices when table write access is revoked and forgets the old reason', async () => {
  const { user, name, button, profile, save, rerender } = await setup();
  await name('Handy');
  await user.click(button('Anderer Zweck …'));
  await user.type(
    screen.getByRole('textbox', { name: 'Grund für das neue Feld' }),
    'Diensttelefon',
  );
  await act(async () =>
    rerender({
      ...profile,
      data: { ...profile.data!, canChangeTables: false },
    }),
  );
  expect(screen.queryByRole('button', { name: 'Verwenden' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Übernehmen' })).toBeNull();
  expect(screen.queryByDisplayValue('Diensttelefon')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Feldname' })).toHaveValue(
    'Handy',
  );
  await act(async () => rerender(profile));
  expect(button('Übernehmen')).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
});
