import { renderWithApp } from '@nocobase/app-testing/client';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { afterEach, expect, it, vi } from 'vitest';
import { blankProfile } from '../../client/c-transfer.js';
import type { Catalog, Profile } from '../../client/c-contract.js';
import ImportPanel from '../../client/pages/profile-preview/ImportPanel.js';

afterEach(cleanup);
const scope = 'authorized';
const profile: Profile = {
  ...blankProfile,
  scope,
  id: 'private',
  name: 'Private test',
  excluded: ['excluded@example.test'],
};
const catalog: Catalog = {
  profiles: [],
  accounts: [],
  scopes: [{ id: scope, name: 'Test' }],
  companies: [
    { scope, id: 'A', name: 'Company Alpha' },
    { scope: 'other', id: 'B', name: 'Hidden firm' },
  ],
  contacts: ['first', 'second', 'excluded'].map((id) => ({
    scope,
    id,
    email: id + '@example.test',
    companyId: 'A',
    name: 'Person ' + id,
  })),
};
const file = () =>
  new File(
    [
      'companyId,email\nA,first@example.test\nA,second@example.test\nA,excluded@example.test\nB,first@example.test',
    ],
    'Kundenliste.csv',
  );
const kind = { name: 'What should this list add to the profile?' };
const button = (name: string) => screen.getByRole('button', { name });
const input = () =>
  screen.getByLabelText('CSV, TSV or XLSX file') as HTMLInputElement;
async function setup() {
  const patch = vi.fn();
  const panel = (p = profile, c = catalog, disabled = false) => (
    <ImportPanel disabled={disabled} catalog={c} profile={p} patch={patch} />
  );
  const view = await renderWithApp(panel());
  const user = userEvent.setup();
  async function preview(source = file()) {
    await user.upload(input(), source);
    await user.click(button('Preview file'));
  }
  return {
    user,
    preview,
    patch,
    show: (p = profile, c = catalog, disabled = false) =>
      view.rerender(panel(p, c, disabled)),
  };
}

it('asks for the purpose of a mixed list, rechecks exclusions and applies only confirmed contact links', async () => {
  const { preview, user, patch } = await setup();
  await preview();
  const mapEmail = await screen.findByRole('combobox', {
    name: 'Contact email',
  });
  const mappings = await openTransferSelect(user, mapEmail);
  expect(
    mappings.getByRole('option', { name: '1 · companyId' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await user.keyboard('{Escape}');
  expect(mapEmail).toHaveFocus();
  const select = await screen.findByRole('combobox', kind);
  expect(select).toHaveTextContent('Choose the links to preview');
  const options = await openTransferSelect(user, select);
  expect(options.getAllByRole('option').map((o) => o.textContent)).toEqual([
    'Choose the links to preview',
    'Companies only',
    'Contacts only',
    'All mapped types',
  ]);
  await user.click(options.getByRole('option', { name: 'Companies only' }));
  expect(screen.getAllByText('Company Alpha').length).toBeGreaterThan(0);
  expect(screen.queryByText('Person first')).toBeNull();
  await user.click(button('Select valid rows'));
  expect(button('Add selected rows to draft (1)')).toBeEnabled();
  await chooseTransferOption(user, select, 'Contacts only');
  expect(button('Add selected rows to draft (0)')).toBeDisabled();
  expect(screen.queryByText('Company Alpha')).toBeNull();
  expect(screen.queryByText('Hidden firm')).toBeNull();
  expect(screen.queryByText('Person excluded')).toBeNull();
  expect(
    screen.getByText('The profile excludes this address or domain.'),
  ).toBeVisible();
  await user.click(button('Exclude row 2'));
  await user.click(button('Select valid rows'));
  await user.click(button('Restore row 2'));
  expect(
    screen.getByRole('checkbox', { name: 'Select row 2' }),
  ).not.toBeChecked();
  await user.click(button('Exclude row 2'));
  expect(patch).not.toHaveBeenCalled();
  await user.click(button('Add selected rows to draft (1)'));
  expect(patch).toHaveBeenCalledExactlyOnceWith({ contacts: ['second'] });
});

it('clears choices on column correction, cancellation, mandate revocation and same-name profile switch', async () => {
  const { preview, user, patch, show } = await setup();
  await preview();
  const select = await screen.findByRole('combobox', kind);
  await chooseTransferOption(user, select, 'All mapped types');
  await user.click(button('Select valid rows'));
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Company ID (text)' }),
    'Unused',
  );
  expect(select).toHaveTextContent('Choose the links to preview');
  const available = await openTransferSelect(user, select);
  expect(
    available.queryByRole('option', { name: 'Companies only' }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('checkbox')).toBeNull();
  await user.click(button('Close preview and clear file'));
  expect(input().files).toHaveLength(0);
  expect(screen.queryByRole('combobox', kind)).toBeNull();
  await preview();
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', kind),
    'Contacts only',
  );
  await user.click(button('Select valid rows'));
  show({ ...profile, id: 'other' });
  expect(input().files).toHaveLength(0);
  expect(screen.queryByText('Person first')).toBeNull();
  await preview();
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', kind),
    'Contacts only',
  );
  show({ ...profile, id: 'other' }, { ...catalog, scopes: [] });
  expect(input()).toBeDisabled();
  expect(screen.queryByText('Person first')).toBeNull();
  expect(patch).not.toHaveBeenCalled();
});

it('discards a delayed file read on cancel', async () => {
  const { preview, user, patch } = await setup();
  let resolve!: (value: ArrayBuffer) => void;
  const pending = new Promise<ArrayBuffer>((done) => {
    resolve = done;
  });
  const source = file();
  const raw = await source.arrayBuffer();
  vi.spyOn(source, 'arrayBuffer').mockReturnValue(pending);
  await preview(source);
  await user.click(button('Close preview and clear file'));
  await act(async () => {
    resolve(raw);
    await pending;
  });
  expect(input().files).toHaveLength(0);
  expect(screen.queryByRole('combobox', kind)).toBeNull();
  expect(patch).not.toHaveBeenCalled();
});

it('keeps unknown headings unresolved and promotes a duplicate only when the earlier match is excluded', async () => {
  const { preview, user, patch } = await setup();
  await preview(
    new File(
      ['Firma,Adresse\nA,first@example.test\nA,second@example.test'],
      'Private Kontakte.csv',
    ),
  );
  expect(
    await screen.findByText(
      'Map a column to a record type available in this workspace.',
    ),
  ).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Company ID (text)' }),
    '1 · Firma',
  );
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Contact email' }),
    '2 · Adresse',
  );
  const select = screen.getByRole('combobox', kind);
  expect(select).toHaveTextContent('Choose the links to preview');
  await chooseTransferOption(user, select, 'Companies only');
  const second = screen.getByRole('checkbox', { name: 'Select row 3' });
  expect(second).toHaveAttribute('aria-disabled', 'true');
  await user.click(button('Exclude row 2'));
  await user.click(second);
  expect(second).toBeChecked();
  expect(patch).not.toHaveBeenCalled();
  await user.click(button('Add selected rows to draft (1)'));
  expect(patch).toHaveBeenCalledExactlyOnceWith({ companies: ['A'] });
});

it('retires pending reads when editing is locked and requires a newly selected file', async () => {
  const { preview, show, patch } = await setup();
  const source = file();
  const raw = await source.arrayBuffer();
  let resolve!: (value: ArrayBuffer) => void;
  const pending = new Promise<ArrayBuffer>((done) => {
    resolve = done;
  });
  vi.spyOn(source, 'arrayBuffer').mockReturnValue(pending);

  await preview(source);
  expect(button('Checking file…')).toHaveAttribute('aria-disabled', 'true');
  show(profile, catalog, true);
  expect(input()).toBeDisabled();
  expect(
    screen.getByText(
      'Preview is unavailable while this profile cannot be edited.',
    ),
  ).toBeVisible();
  show();

  await act(async () => {
    resolve(raw);
    await pending;
  });
  expect(input().files).toHaveLength(0);
  expect(screen.queryByRole('combobox', kind)).toBeNull();
  expect(patch).not.toHaveBeenCalled();
  await preview();
  await screen.findByRole('combobox', kind);
});

it('does not resurrect a row approval after exclusion is removed or the profile revision changes', async () => {
  const { preview, show, user, patch } = await setup();
  await preview(new File(['email\nfirst@example.test'], 'single.csv'));
  const row = await screen.findByRole('checkbox', { name: 'Select row 2' });
  await user.click(row);
  expect(row).toBeChecked();
  show({ ...profile, excluded: ['first@example.test'] });
  expect(row).toHaveAttribute('aria-disabled', 'true');
  show();
  expect(row).not.toBeChecked();
  expect(button('Add selected rows to draft (0)')).toBeDisabled();

  await user.click(row);
  show({ ...profile, revision: profile.revision + 1 });
  expect(input().files).toHaveLength(0);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(patch).not.toHaveBeenCalled();
});

it('keeps checked row IDs across pages and returns focus to the column controls before correction', async () => {
  const { preview, user, patch } = await setup();
  const domains = Array.from(
    { length: 26 },
    (_, index) => `row-${index}.example.test`,
  );
  await preview(new File([['domain', ...domains].join('\n')], 'domains.csv'));

  const mapping = await screen.findByText('Match columns to fields');
  expect(mapping).toHaveFocus();
  const first = screen.getByRole('checkbox', { name: 'Select row 2' });
  await user.click(screen.getByText('Row 2', { exact: true }));
  expect(first).toBeChecked();

  await user.click(button('Next rows'));
  expect(screen.getByText('Source rows 27–27')).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('checkbox', { name: 'Select row 27' })).toHaveFocus();
  await user.keyboard(' ');
  expect(button('Add selected rows to draft (2)')).toBeEnabled();
  await user.click(button('Previous rows'));
  expect(screen.getByRole('checkbox', { name: 'Select row 2' })).toBeChecked();
  await user.click(button('Back to column mapping'));
  expect(mapping).toHaveFocus();
  await user.tab();
  expect(
    screen.getByRole('combobox', { name: 'Company ID (text)' }),
  ).toHaveFocus();
  const domain = screen.getByRole('combobox', { name: 'Domain' });
  await chooseTransferOption(user, domain, 'Unused');
  expect(screen.queryByRole('checkbox')).toBeNull();
  await chooseTransferOption(user, domain, '1 · domain');
  expect(button('Add selected rows to draft (0)')).toBeDisabled();
  expect(patch).not.toHaveBeenCalled();
});

it('binds an ambiguous email approval to the contact and company that were reviewed', async () => {
  const { preview, show, user, patch } = await setup();
  const address = 'shared@example.test';
  const directory: Catalog = {
    ...catalog,
    contacts: catalog.contacts.map((entry) => ({ ...entry, email: address })),
  };
  show(profile, directory);
  await preview(new File(['email\n' + address], 'ambiguous.csv'));
  const clarification = () =>
    screen.getByRole('combobox', { name: /Which contact/ });
  const row = () => screen.getByRole('checkbox', { name: 'Select row 2' });
  await screen.findByRole('combobox', { name: /Which contact/ });
  await chooseTransferOption(
    user,
    clarification(),
    /Person first · first · Company Alpha/,
  );
  await user.click(row());
  expect(row()).toBeChecked();
  show(profile, { ...directory, contacts: [...directory.contacts].reverse() });
  expect(row()).toBeChecked();

  show(profile, {
    ...directory,
    companies: [
      ...directory.companies,
      { scope, id: 'moved', name: 'New Employer' },
    ],
    contacts: directory.contacts.map((entry) =>
      entry.id === 'first' ? { ...entry, companyId: 'moved' } : entry,
    ),
  });
  expect(clarification()).toHaveTextContent('Leave unresolved');
  expect(row()).not.toBeChecked();
  expect(button('Add selected rows to draft (0)')).toBeDisabled();
  await chooseTransferOption(
    user,
    clarification(),
    /Person first · first · New Employer/,
  );
  await user.click(row());
  await user.click(button('Add selected rows to draft (1)'));
  expect(patch).toHaveBeenCalledExactlyOnceWith({ contacts: ['first'] });
});

it('cancels the old file review on a separator change and checks the chosen source again', async () => {
  const { preview, user, patch } = await setup();
  const source = new File(
    ['email;domain\nfirst@example.test;example.test'],
    'separated.csv',
  );
  await preview(source);
  await screen.findByText(
    'Map a column to a record type available in this workspace.',
  );
  const separator = screen.getByRole('combobox', { name: 'Separator' });
  await chooseTransferOption(user, separator, 'Semicolon');
  expect(screen.queryByText('Match columns to fields')).toBeNull();

  await user.click(button('Preview file'));
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', kind),
    'Contacts only',
  );
  await user.click(screen.getByRole('checkbox', { name: 'Select row 2' }));
  expect(button('Add selected rows to draft (1)')).toBeEnabled();
  await user.click(button('Close preview and clear file'));
  expect(input()).toHaveFocus();
  expect(patch).not.toHaveBeenCalled();
});
