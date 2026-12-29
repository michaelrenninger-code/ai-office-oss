import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { Catalog, Profile } from '../../client/c-contract.js';
import ImportPanel from '../../client/pages/profile-preview/ImportPanel.js';

it('P04 displays a new review after the catalog changes and requires a fresh selection before applying', async () => {
  const profile: Profile = {
    id: 'profile-id',
    name: 'Synthetic',
    scope: 'mandate',
    revision: 1,
    icon: '',
    color: '',
    labels: [],
    companies: [],
    contacts: [],
    domains: [],
    excluded: [],
    accounts: [],
    draft: true,
  };
  const makeCatalog = (id: string, name: string): Catalog => ({
    scopes: [{ id: 'mandate', name: 'Synthetic' }],
    companies: [{ id: 'firm', name: 'Firm', scope: 'mandate' }],
    profiles: [],
    accounts: [],
    contacts: [
      {
        id,
        name,
        companyId: 'firm',
        email: 'synthetic@example.test',
        scope: 'mandate',
      },
    ],
  });
  const patch = vi.fn<(change: Partial<Profile>) => void>();
  function Host() {
    const [catalog, setCatalog] = useState(
      makeCatalog('person-a', 'First person'),
    );
    const [draft, setDraft] = useState(profile);
    return (
      <>
        <button
          type='button'
          onClick={() => setCatalog(makeCatalog('person-b', 'Second person'))}
        >
          Refresh catalog
        </button>
        <ImportPanel
          disabled={false}
          catalog={catalog}
          profile={draft}
          patch={(change) => {
            patch(change);
            setDraft((current) => ({ ...current, ...change }));
          }}
        />
      </>
    );
  }
  await renderWithApp(<Host />);
  const user = userEvent.setup();
  await user.upload(
    screen.getByLabelText('CSV, TSV or XLSX file'),
    new File(['email\nsynthetic@example.test\ninvalid'], 'contacts.csv'),
  );
  await user.click(screen.getByRole('button', { name: 'Preview file' }));
  expect(await screen.findByText('First person')).toBeVisible();
  expect(
    screen.getByRole('checkbox', { name: 'Select row 3' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await user.click(screen.getByRole('checkbox', { name: 'Select row 2' }));
  expect(
    screen.getByRole('button', { name: 'Add selected rows to draft (1)' }),
  ).toBeEnabled();

  await user.click(screen.getByRole('button', { name: 'Refresh catalog' }));
  expect(screen.getByText('Second person')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Add selected rows to draft (0)' }),
  ).toBeDisabled();
  expect(patch).not.toHaveBeenCalled();

  await user.click(screen.getByRole('checkbox', { name: 'Select row 2' }));
  await user.click(
    screen.getByRole('button', { name: 'Add selected rows to draft (1)' }),
  );
  expect(patch).toHaveBeenCalledExactlyOnceWith({ contacts: ['person-b'] });
  expect(
    screen.getByText(
      'Added to the draft · 1. Save the profile to keep these selections.',
    ),
  ).toBeVisible();
  expect(
    screen.getByRole('checkbox', { name: 'Select row 2' }),
  ).toHaveAttribute('aria-disabled', 'true');
});
