import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type { Catalog, Profile } from '../../client/c-contract.js';
import ImportPanel from '../../client/pages/profile-preview/ImportPanel.js';

it('P03 asks before linking a shared address, respects the specified firm and requires a separate draft selection', async () => {
  const scope = 'private',
    email = 'shared@example.test';
  const profile: Profile = {
    scope,
    id: 'p',
    revision: 1,
    name: 'Test',
    draft: true,
    labels: [],
    icon: '',
    color: '',
    companies: [],
    contacts: [],
    accounts: [],
    domains: [],
    excluded: ['blocked@example.test'],
  };
  const companies = ['A', 'B', 'C'].map((id) => ({
    id,
    name: 'Firm ' + id,
    scope: id === 'C' ? 'other' : scope,
  }));
  const contacts = companies.map((company) => ({
    scope: company.scope,
    id: 'person' + company.id,
    name: 'Same name',
    companyId: company.id,
    email,
  }));
  const catalog: Catalog = {
    profiles: [],
    accounts: [],
    scopes: [{ id: scope, name: 'Test' }],
    companies,
    contacts: [
      ...contacts,
      ...contacts.map((c) => ({
        ...c,
        id: c.id + 'blocked',
        email: 'blocked@example.test',
      })),
    ],
  };
  const patch = vi.fn();
  await renderWithApp(
    <ImportPanel
      profile={profile}
      catalog={catalog}
      patch={patch}
      disabled={false}
    />,
  );
  const user = userEvent.setup();
  await user.upload(
    screen.getByLabelText('CSV, TSV or XLSX file'),
    new File(
      [
        'email,companyId\n' +
          email +
          ',\n' +
          email +
          ',B\nblocked@example.test,',
      ],
      'preview.csv',
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Preview file' }));
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', {
      name: 'What should this list add to the profile?',
    }),
    'All mapped types',
  );
  const [either, onlyB] = await screen.findAllByRole('combobox', {
    name: /Which contact/,
  });
  const permitted = await openTransferSelect(user, onlyB);
  expect(permitted.getAllByRole('option')).toHaveLength(2);
  expect(permitted.getByRole('option', { name: /Firm B/ })).toBeVisible();
  expect(screen.queryByText(/Firm C/)).toBeNull();
  await user.keyboard('{Escape}');
  expect(
    screen.getAllByRole('combobox', { name: /Which contact/ }),
  ).toHaveLength(2);
  const options = await openTransferSelect(user, either);
  expect(options.getAllByRole('option')).toHaveLength(3);
  await user.click(options.getByRole('option', { name: /Firm A/ }));
  const row = screen.getByRole('checkbox', { name: 'Select row 2' });
  await user.click(row);
  await chooseTransferOption(user, either, /Firm B/);
  expect(row).not.toBeChecked();
  await chooseTransferOption(user, either, 'Leave unresolved');
  await chooseTransferOption(user, onlyB, /Firm B/);
  expect(patch).not.toHaveBeenCalled();
  await user.click(screen.getByRole('checkbox', { name: 'Select row 3' }));
  await user.click(
    screen.getByRole('button', { name: 'Add selected rows to draft (1)' }),
  );
  expect(patch).toHaveBeenCalledExactlyOnceWith({
    companies: ['B'],
    contacts: ['personB'],
  });
});
