import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { ModuleClient, ModuleRow } from '../../client/c-modules.js';
import type { OfficeClient, Profile } from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import enUS from '../../client/locales/en-US.js';
import {
  ModuleResults,
  type WorkFilters,
} from '../../client/pages/profile-preview/Modules.js';

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmText: () => ({ language: 'de-DE' }),
}));

it('keeps the paged relationship and restores its opener after a second detail', async () => {
  const profile: Profile = {
    ...blankProfile,
    id: 'team',
    name: 'Synthetisches Geschäftsprofil',
    revision: 1,
  };
  const contact: ModuleRow = { id: 'c', name: 'Kontakt', category: 'contacts' };
  const company = {
    id: 'f',
    name: 'Firmenname'.repeat(16),
    category: 'companies',
  } as const satisfies ModuleRow;
  const task = {
    id: 't',
    name: 'Termin',
    category: 'tasks',
  } as const satisfies ModuleRow;
  const modules = vi.fn<ModuleClient['modules']>(
    async ({ id, relatedPage }) => {
      if (id === company.id) {
        return { rows: [company], truncated: false };
      }
      const linked = relatedPage === 2 ? company : task;
      return {
        rows: [contact],
        truncated: false,
        related: [{ id: linked.id, kind: linked.category, name: linked.name }],
        relatedPages: { current: relatedPage ?? 1, total: 2 },
      };
    },
  );
  const api = { modules } as unknown as OfficeClient & ModuleClient;
  function Harness() {
    const [filters, setFilters] = useState<WorkFilters>({
      company: '',
      search: '',
      entryId: contact.id,
    });
    return (
      <ModuleResults
        api={api}
        profile={profile}
        filters={filters}
        onFilters={setFilters}
        section='acquisition'
        onSection={() => {}}
      />
    );
  }
  await renderWithApp(<Harness />, {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  const user = userEvent.setup();
  const related = () =>
    screen.getByRole('region', { name: 'Verknüpfte Einträge' });
  await screen.findByRole('region', { name: 'Verknüpfte Einträge' });
  const page = within(related()).getByRole('group', {
    name: 'Verknüpfte Einträge',
  });
  expect(within(page).getByRole('status')).toHaveTextContent('1 / 2');
  await user.click(within(page).getByRole('button', { name: 'Weiter' }));
  const openerName = new RegExp(company.name);
  const opener = await screen.findByRole('button', { name: openerName });
  expect(within(related()).getByRole('status')).toHaveTextContent('2 / 2');
  expect(within(related()).getByRole('heading')).toHaveFocus();
  await user.click(opener);
  expect(
    await screen.findByRole('heading', { name: company.name }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  const restored = await screen.findByRole('button', { name: openerName });
  expect(restored).toHaveFocus();
  expect(restored).toHaveAttribute('data-return-anchor', 'true');
  expect(within(related()).getByRole('status')).toHaveTextContent('2 / 2');
  expect(modules).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: contact.id, relatedPage: 2 }),
  );
});
