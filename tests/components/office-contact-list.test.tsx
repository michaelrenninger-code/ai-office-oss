import { renderWithApp } from '@nocobase/app-testing/client';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type { Label, Profile } from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { ContactList } from '../../client/pages/profile-preview/ContactList.js';

const own: Label = {
  id: 'neighbors',
  name: 'Nachbarn',
  kind: 'contact',
  active: true,
  icon: '',
  color: '',
  related: [],
};
const profile: Profile = {
  ...blankProfile,
  id: 'synthetic-private',
  scope: 'test-mandate',
  revision: 1,
  personalOnly: true,
  labels: [
    own,
    { ...own, id: 'family', name: 'Familie' },
    { ...own, active: false, id: 'inactive', name: 'Inaktiv' },
    { ...own, kind: 'company', id: 'company', name: 'Firma' },
  ],
};

async function setup(locale = 'de-DE', strictTranslations = true) {
  const user = userEvent.setup({ applyAccept: false });
  const onRows = vi.fn();
  const tree = (current = profile) => (
    <ContactList profile={current} onRows={onRows} />
  );
  const { rerender } = await renderWithApp(tree(), {
    locale,
    strictTranslations,
  });
  const fileLabel =
    locale === 'en-US'
      ? 'CSV or TSV file'
      : locale === 'zh-CN'
        ? 'CSV 或 TSV 文件'
        : 'CSV- oder TSV-Datei';
  const readLabel =
    locale === 'en-US'
      ? 'Read file'
      : locale === 'zh-CN'
        ? '读取文件'
        : 'Datei lesen';
  async function read(text: string, name = 'synthetic.csv') {
    await user.upload(screen.getByLabelText(fileLabel), new File([text], name));
    await user.click(screen.getByRole('button', { name: readLabel }));
  }
  async function map(
    name = '1 · Name',
    email = '2 · E-Mail',
    key = 'Zeilennummern verwenden, wenn keine Kennung vorhanden ist',
  ) {
    await chooseTransferOption(
      user,
      await screen.findByRole('combobox', { name: 'Spalte für Name' }),
      name,
    );
    await chooseTransferOption(
      user,
      screen.getByRole('combobox', { name: 'Spalte für E-Mail' }),
      email,
    );
    await chooseTransferOption(
      user,
      screen.getByRole('combobox', { name: 'Spalte für Quellkennung' }),
      key,
    );
  }
  async function useCommon() {
    await chooseTransferOption(
      user,
      screen.getByRole('combobox', { name: 'Kontaktart auswählen' }),
      'Nachbarn',
    );
    await user.click(
      screen.getByRole('checkbox', {
        name: 'Diese Kontaktart für gleichartige Zeilen bestätigen',
      }),
    );
  }
  return { user, onRows, read, map, useCommon, rerender, tree };
}

it('requires mapping and explicit common confirmation, preserves file IDs and supports a row override', async () => {
  const { user, read, map, onRows } = await setup();
  await read(
    'Kontaktnummer,Adresse,Name\n001,ERSTE@example.test,"Person, A"\n002,zweite@example.test,Person B',
  );
  const select = await screen.findByRole('combobox', {
    name: 'Spalte für Name',
  });
  expect(select).toHaveTextContent('Spalte auswählen');
  expect(screen.queryByRole('button', { name: 'Liste prüfen' })).toBeNull();
  await map('3 · Name', '2 · Adresse', '1 · Kontaktnummer');
  expect(screen.getByText('Quelldatei · synthetic.csv')).toBeVisible();
  const rows = within(
    screen.getByRole('list', { name: 'Vorschau der Datenzeilen' }),
  );
  expect(rows.getByText('Zeile 2')).toBeVisible();
  expect(rows.getByText('Person, A')).toBeVisible();
  expect(rows.getByText('001')).toBeVisible();
  const type = screen.getByRole('combobox', { name: 'Kontaktart auswählen' });
  const options = await openTransferSelect(user, type);
  expect(options.queryByRole('option', { name: 'Inaktiv' })).toBeNull();
  expect(options.queryByRole('option', { name: 'Firma' })).toBeNull();
  await user.click(options.getByRole('option', { name: 'Nachbarn' }));
  const review = screen.getByRole('button', { name: 'Liste prüfen' });
  expect(review).toBeDisabled();
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Diese Kontaktart für gleichartige Zeilen bestätigen',
    }),
  );
  await user.click(rows.getByRole('button', { name: 'Zeile 3 korrigieren' }));
  await chooseTransferOption(
    user,
    rows.getByRole('combobox', { name: 'Kontaktart' }),
    'Familie',
  );
  expect(rows.getByText('Familie', { selector: 'dd' })).toBeVisible();
  expect(onRows).not.toHaveBeenCalled();
  await user.click(review);
  expect(onRows).toHaveBeenCalledExactlyOnceWith('synthetic.csv', [
    {
      key: '001',
      name: 'Person, A',
      email: 'erste@example.test',
      contactType: 'neighbors',
    },
    {
      key: '002',
      name: 'Person B',
      email: 'zweite@example.test',
      contactType: 'family',
    },
  ]);
});

it('preserves physical TSV line numbers and supports mixed rows without affirming sameness', async () => {
  const { user, read, map, onRows } = await setup();
  await read(
    'Name\tE-Mail\n\nErste Person\ta@example.test\nZweite Person\tb@example.test',
    'synthetic.tsv',
  );
  await map();
  expect(screen.getByText('Zeile 3')).toBeVisible();
  expect(screen.getByText('Zeile 4')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Zeile 3 korrigieren' }));
  expect(screen.queryByRole('textbox', { name: 'Quellkennung' })).toBeNull();
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Kontaktart' }),
    'Familie',
  );
  await user.click(screen.getByRole('button', { name: 'Zeile 4 korrigieren' }));
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Kontaktart' }),
    'Nachbarn',
  );
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Liste prüfen' }));
  expect(onRows).toHaveBeenCalledExactlyOnceWith('synthetic.tsv', [
    {
      key: '3',
      name: 'Erste Person',
      email: 'a@example.test',
      contactType: 'family',
    },
    {
      key: '4',
      name: 'Zweite Person',
      email: 'b@example.test',
      contactType: 'neighbors',
    },
  ]);
});

it('blocks duplicate IDs and invalid values until corrected, and rechecks current contact types', async () => {
  const { user, read, map, useCommon, rerender, tree, onRows } = await setup();
  await read(
    'Name,E-Mail,ID\nErste,fehlt,duplicate\n,b@example.test,duplicate',
  );
  await map('1 · Name', '2 · E-Mail', '3 · ID');
  await useCommon();
  const check = screen.getByRole('button', { name: 'Liste prüfen' });
  expect(check).toBeDisabled();
  expect(
    screen.getAllByText(
      'Die Quellkennung muss eindeutig sein und darf höchstens 160 Zeichen haben.',
    ),
  ).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Zeile 2 korrigieren' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'E-Mail' }), {
    target: { value: 'a@example.test' },
  });
  await user.click(screen.getByRole('button', { name: 'Zeile 3 korrigieren' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Quellkennung' }), {
    target: { value: 'new-id' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
    target: { value: 'Zweite' },
  });
  expect(check).toBeEnabled();
  rerender(
    tree({
      ...profile,
      labels: profile.labels.filter(({ id }) => id !== 'neighbors'),
    }),
  );
  expect(check).toBeDisabled();
  expect(onRows).not.toHaveBeenCalled();
});

it('rejects larger lists without previewing a truncated sample', async () => {
  const { read, map, onRows } = await setup();
  const csv = (count: number) =>
    'Name,E-Mail\n' +
    Array.from(
      { length: count },
      (_, i) => `Test ${i},t${i}@example.test`,
    ).join('\n');
  await read(csv(100), 'valid.csv');
  expect(
    await screen.findByRole('combobox', { name: 'Spalte für Name' }),
  ).toBeVisible();
  await map();
  expect(
    within(
      screen.getByRole('list', { name: 'Vorschau der Datenzeilen' }),
    ).getByText('Zeile 101'),
  ).toBeVisible();
  await read(csv(101), 'too-many.csv');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Liste enthält mehr als 100 Datenzeilen.',
  );
  expect(
    screen.queryByRole('combobox', { name: 'Spalte für Name' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Liste prüfen' })).toBeNull();
  expect(onRows).not.toHaveBeenCalled();
});

it('rejects longer file names and requires explicit correction for overlong source IDs', async () => {
  const { read, map, useCommon, onRows } = await setup();
  const csv = 'Name,E-Mail,Quelle\nPerson,test@example.test,' + 'x'.repeat(161);
  await read(csv, 'x'.repeat(157) + '.csv');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Der Dateiname muss gültig sein',
  );
  await read(csv);
  await map('1 · Name', '2 · E-Mail', '3 · Quelle');
  await useCommon();
  expect(
    screen.getByText(
      'Die Quellkennung muss eindeutig sein und darf höchstens 160 Zeichen haben.',
    ),
  ).toBeVisible();
  expect(screen.getByRole('button', { name: 'Liste prüfen' })).toBeDisabled();
  expect(onRows).not.toHaveBeenCalled();
});

it('discards an in-flight read when the user replaces the file', async () => {
  const { user, onRows, read } = await setup();
  const old = new File(
    ['Name,E-Mail\nAlte Person,old@example.test'],
    'old.csv',
  );
  const bytes = await old.arrayBuffer();
  let release!: (buffer: ArrayBuffer) => void;
  const pending = new Promise<ArrayBuffer>((resolve) => {
    release = resolve;
  });
  vi.spyOn(old, 'arrayBuffer').mockReturnValue(pending);
  await user.upload(screen.getByLabelText('CSV- oder TSV-Datei'), old);
  await user.click(screen.getByRole('button', { name: 'Datei lesen' }));
  expect(
    screen.getByRole('button', { name: 'Datei wird gelesen …' }),
  ).toBeDisabled();
  await read('Name,E-Mail\nNeue Person,new@example.test', 'new.csv');
  expect(await screen.findByText('Quelldatei · new.csv')).toBeVisible();
  await act(async () => release(bytes));
  expect(screen.queryByText('Quelldatei · old.csv')).toBeNull();
  expect(screen.getByText('Quelldatei · new.csv')).toBeVisible();
  expect(onRows).not.toHaveBeenCalled();
});

it.each([
  [
    'en-US',
    'Review private contact list',
    'Name column',
    'Source file · synthetic.csv',
  ],
  ['zh-CN', '审核私人联系人名单', '姓名列', '源文件 · synthetic.csv'],
])(
  'localizes the source file and column labels in %s',
  async (locale, title, column, source) => {
    const { read } = await setup(locale);
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    await read('Name,Email\nSynthetic,test@example.test');
    expect(await screen.findByRole('combobox', { name: column })).toBeVisible();
    expect(screen.getByText(source)).toBeVisible();
  },
);

it('preserves mixed file types only when they identify a unique active contact type', async () => {
  const { user, onRows, read, map, rerender, tree } = await setup();
  await rerender(
    tree({
      ...profile,
      labels: [
        ...profile.labels,
        { ...own, id: 'alternative', name: 'Nachbarn' },
      ],
    }),
  );
  await read(
    'Name,E-Mail,Kontaktart\nA,a@example.test,neighbors\nB,b@example.test,Familie\nC,c@example.test,Nachbarn\nD,d@example.test,Inaktiv',
  );
  await map();
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Spalte für Kontaktart (optional)' }),
    '3 · Kontaktart',
  );
  const review = screen.getByRole('button', { name: 'Liste prüfen' });
  expect(review).toBeDisabled();
  expect(screen.getAllByText('Wähle eine aktive Kontaktart.')).toHaveLength(2);
  for (const number of [4, 5]) {
    await user.click(
      screen.getByRole('button', { name: `Zeile ${number} korrigieren` }),
    );
    await chooseTransferOption(
      user,
      screen.getByRole('combobox', { name: 'Kontaktart' }),
      'Familie',
    );
  }
  await user.click(review);
  expect(
    onRows.mock.lastCall?.[1].map(
      (row: { contactType: string }) => row.contactType,
    ),
  ).toEqual(['neighbors', 'family', 'family', 'family']);
});

it('focuses an invalid email on keyboard correction and returns to the exact row on Escape', async () => {
  const { user, read, map, useCommon } = await setup();
  await read('Name,E-Mail\nPerson,invalid');
  await map();
  await useCommon();
  const opener = screen.getByRole('button', { name: 'Zeile 2 korrigieren' });
  opener.focus();
  await user.keyboard('{Enter}');
  const email = screen.getByRole('textbox', { name: 'E-Mail' });
  expect(email).toHaveFocus();
  await user.clear(email);
  await user.type(email, 'fixed@example.test');
  await user.keyboard('{Escape}');
  expect(opener).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Liste prüfen' })).toBeEnabled();
});

it('reviews only explicitly chosen valid rows while leaving the whole file available for correction', async () => {
  const { user, onRows, read, map, useCommon } = await setup('de-DE', false);
  await read('Name,E-Mail\nA,a@example.test\nB,invalid\nC,c@example.test');
  await map();
  await useCommon();
  expect(screen.getByRole('button', { name: 'Liste prüfen' })).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Gültige Zeilen einzeln auswählen' }),
  );
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getAllByRole('checkbox')).toHaveLength(2);
  expect(dialog.queryByText(/B · invalid/u)).toBeNull();
  const confirm = dialog.getByRole('button', {
    name: 'Ausgewählte Zeilen prüfen',
  });
  expect(confirm).toBeDisabled();
  await user.click(dialog.getByRole('checkbox', { name: /c@example.test/u }));
  await user.click(confirm);
  expect(onRows).toHaveBeenCalledExactlyOnceWith(
    'synthetic.csv',
    [
      {
        key: '4',
        name: 'C',
        email: 'c@example.test',
        contactType: 'neighbors',
      },
    ],
    3,
  );
  expect(screen.getByText('invalid')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Zeile 3 korrigieren' }),
  ).toBeVisible();
});

it('focuses and describes the missing contact type in the keyboard correction', async () => {
  const { user, read, map } = await setup();
  await read('Name,E-Mail\nName,name@example.test');
  await map();
  const opener = screen.getByRole('button', { name: 'Zeile 2 korrigieren' });
  opener.focus();
  await user.keyboard('{Enter}');
  const select = screen.getByRole('combobox', {
    name: 'Kontaktart',
    exact: true,
  });
  expect(select).toHaveFocus();
  expect(select).toHaveAccessibleDescription('Wähle eine aktive Kontaktart.');
  await chooseTransferOption(user, select, 'Familie');
  expect(select).not.toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('button', { name: 'Liste prüfen' })).toBeEnabled();
});
