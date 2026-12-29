import { renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Label, Profile } from '../../client/c-contract.js';
import { ContactIntent } from '../../client/pages/profile-preview/ContactIntent.js';

const profile: Profile = {
  id: 'private-test',
  scope: 'test-mandate',
  revision: 1,
  name: 'Synthetisches Privatprofil',
  personalOnly: true,
  color: '',
  icon: '',
  draft: false,
  labels: [],
  companies: [],
  contacts: ['existing-contact'],
  accounts: [],
  domains: [],
  excluded: [],
};

const contactType: Label = {
  id: 'existing-type',
  name: 'Nachbarn',
  kind: 'contact',
  active: true,
  icon: '',
  color: '',
  related: [],
};

async function setup({
  locale = 'de-DE',
  current = profile,
  canImport = false,
} = {}) {
  const user = userEvent.setup();
  const onAdopt = vi.fn();
  const onExisting = vi.fn();
  const onPeople = vi.fn();
  const tree = (overrides = {}) => (
    <ContactIntent
      profile={current}
      canImport={canImport}
      onAdopt={onAdopt}
      onExisting={onExisting}
      onPeople={onPeople}
      {...overrides}
    />
  );
  const { rerender } = await renderWithApp(tree(), { locale });
  async function submit(value: string) {
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value } });
    field.focus();
    await user.keyboard('{Enter}');
  }
  return { user, onAdopt, onExisting, onPeople, submit, rerender, tree };
}

it('asks what new contacts means and keeps another or undecided intention open', async () => {
  const { user, submit, onAdopt, onExisting, onPeople } = await setup();
  await submit('Neue Kontakte.');
  expect(
    screen.getByRole('heading', { name: 'Privat / Kontakte / Ziel offen' }),
  ).toBeVisible();
  expect(
    screen.getByText(
      'Willst du Personen hinzufügen oder eine Kontaktart anlegen?',
    ),
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Personen hinzufügen' }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Kontaktart anlegen' }),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Anders …' }));
  await submit('Vielleicht Nachbarn oder Kunden.');
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Das Ziel ist noch offen',
  );
  expect(
    screen.queryByRole('button', { name: 'In Entwurf übernehmen' }),
  ).toBeNull();
  expect(onAdopt).not.toHaveBeenCalled();
  expect(onExisting).not.toHaveBeenCalled();
  expect(onPeople).not.toHaveBeenCalled();
});

it.each(['Kontaktart Nachbarn anlegen', 'Kontaktart anlegen. Für Nachbarn.'])(
  'previews an explicit request %s and lets the user correct before adopting',
  async (phrase) => {
    const { user, submit, onAdopt, onExisting } = await setup();
    await submit(phrase);
    expect(
      screen.queryByText(
        'Willst du Personen hinzufügen oder eine Kontaktart anlegen?',
      ),
    ).toBeNull();
    const preview = screen.getByRole('status');
    expect(preview).toHaveTextContent('Neue Kontaktart ›Nachbarn‹');
    expect(preview).toHaveTextContent(
      'Keine Pflichtfirma · Noch nicht gespeichert',
    );
    expect(preview).toHaveTextContent(
      'Bestehende Kontakte bleiben unverändert.',
    );
    expect(onAdopt).not.toHaveBeenCalled();
    await submit('Lieber Nachbarschaft.');
    expect(screen.queryByText('Neue Kontaktart ›Nachbarn‹')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Neue Kontaktart ›Nachbarschaft‹',
    );
    await user.click(
      screen.getByRole('button', { name: 'In Entwurf übernehmen' }),
    );
    expect(onAdopt).toHaveBeenCalledExactlyOnceWith('Nachbarschaft');
    expect(onExisting).not.toHaveBeenCalled();
    expect(profile.contacts).toEqual(['existing-contact']);
    expect(profile.labels).toEqual([]);
  },
);

it('asks for a name and only returns the ID of an explicitly chosen existing contact type', async () => {
  const { user, submit, onAdopt, onExisting } = await setup({
    current: {
      ...profile,
      labels: [{ ...contactType, id: 'company', kind: 'company' }, contactType],
    },
  });
  await user.click(screen.getByRole('button', { name: 'Kontaktart anlegen' }));
  expect(
    screen.getByRole('textbox', { name: 'Name der Kontaktart' }),
  ).toBeVisible();
  await submit('Für nachbarn.');
  expect(screen.getByRole('status')).toHaveTextContent(
    'Kontaktart ›Nachbarn‹ ist bereits vorhanden.',
  );
  expect(onExisting).not.toHaveBeenCalled();
  expect(onAdopt).not.toHaveBeenCalled();
  expect(
    screen.queryByRole('button', { name: 'In Entwurf übernehmen' }),
  ).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Vorhandene Art nutzen' }),
  );
  expect(onExisting).toHaveBeenCalledExactlyOnceWith(contactType.id);
});

it('withholds adoption for ambiguous instructions, unresolved corrections and non-usable duplicate names', async () => {
  const { submit, onAdopt, onExisting } = await setup({
    current: { ...profile, labels: [{ ...contactType, active: false }] },
  });
  await submit('Kontaktart Nachbarn oder Familie anlegen');
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.queryByRole('status')).toBeNull();
  await submit('Kontaktart Nachbarn anlegen');
  expect(screen.getByRole('status')).toHaveTextContent(
    'Der Name ist bereits vergeben.',
  );
  expect(
    screen.queryByRole('button', { name: 'Vorhandene Art nutzen' }),
  ).toBeNull();
  await submit('Lieber Nachbarschaft.');
  await submit('Oder doch anders …');
  expect(screen.getByRole('alert')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'In Entwurf übernehmen' }),
  ).toBeDisabled();
  expect(onAdopt).not.toHaveBeenCalled();
  expect(onExisting).not.toHaveBeenCalled();
});

it('gates list review on the current right and leaves single creation explicit', async () => {
  const { user, onPeople, submit, rerender, tree } = await setup({
    canImport: true,
  });
  await submit('Personen hinzufügen');
  expect(onPeople).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Listenprüfung' })).toBeVisible();
  rerender(tree({ canImport: false }));
  expect(screen.queryByRole('button', { name: 'Listenprüfung' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Einzelanlage' }));
  expect(onPeople).toHaveBeenCalledExactlyOnceWith('single');
  rerender(tree({ canImport: true }));
  await submit('Personen hinzufügen');
  await user.click(screen.getByRole('button', { name: 'Listenprüfung' }));
  expect(onPeople).toHaveBeenNthCalledWith(2, 'list');
});

it('drops an unconfirmed proposal when the profile identity or revision changes', async () => {
  const { submit, rerender, tree, onAdopt } = await setup();
  await submit('Kontaktart Nachbarn anlegen');
  rerender(tree({ profile: { ...profile, id: 'another-private-profile' } }));
  expect(screen.queryByRole('status')).toBeNull();
  await submit('Kontaktart Nachbarn anlegen');
  rerender(
    tree({
      profile: { ...profile, id: 'another-private-profile', revision: 2 },
    }),
  );
  expect(screen.queryByRole('status')).toBeNull();
  expect(onAdopt).not.toHaveBeenCalled();
});

it.each([
  [
    'en-US',
    'New contacts',
    'Do you want to add people or create a contact type?',
    'Create contact type Neighbors',
    'New contact type “Neighbors”',
    'Add to draft',
    'Neighbors',
  ],
  [
    'zh-CN',
    '新联系人',
    '你想添加人员，还是创建联系人类型？',
    '创建联系人类型 邻居',
    '新联系人类型“邻居”',
    '加入草稿',
    '邻居',
  ],
])(
  'renders and handles explicit input in %s',
  async (locale, prompt, question, command, preview, confirm, name) => {
    const { user, submit, onAdopt } = await setup({ locale });
    await submit(prompt);
    expect(screen.getByText(question)).toBeVisible();
    await submit(command);
    expect(screen.getByRole('status')).toHaveTextContent(preview);
    await user.click(screen.getByRole('button', { name: confirm }));
    expect(onAdopt).toHaveBeenCalledExactlyOnceWith(name);
  },
);
