import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { AssignedMail, OfficeClient } from '../../client/c-contract.js';
import type { ModuleClient, ModuleRow } from '../../client/c-modules.js';
import { blankProfile } from '../../client/c-transfer.js';
import enUS from '../../client/locales/en-US.js';
import { ModuleResults } from '../../client/pages/profile-preview/Modules.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmText: () => ({ language: 'de-DE' }),
}));

const source = { id: 'm', profileId: 'p', account: 'mailbox', revision: 'r' };
const profile = {
  ...blankProfile,
  id: source.profileId,
  accounts: [source.account],
  draft: false,
};
const row: ModuleRow = {
  id: source.id,
  name: 'Synthetische Originalpost',
  mailSource: source,
};
const mail: AssignedMail = {
  ...source,
  profile: { id: profile.id, name: 'Ordner' },
  subject: row.name,
  body: 'Synthetischer Originaltext',
  sender: 'Archiv',
  address: 'archive@example.test',
  received: '2027-01-05T10:00:00Z',
  alias: 'Ablage',
  ambiguous: false,
  actions: [],
};
const contact = {
  id: 'c',
  kind: 'contacts' as const,
  name: 'SynthetischerKontakt'.repeat(12),
};
const company = {
  id: 'f',
  kind: 'companies' as const,
  name: 'SynthetischeFirma'.repeat(12),
};

it('returns from a company to the exact link and drops a denied contact without losing the original', async () => {
  let revokedContact = false;
  const modules = vi.fn<ModuleClient['modules']>(async ({ id }) => {
    if (id === contact.id) {
      if (revokedContact) throw Error('Forbidden');
      return {
        rows: [{ ...contact, category: contact.kind }],
        source: contact,
        truncated: false,
        related: [company],
      };
    }
    if (id === company.id)
      return {
        rows: [{ ...company, category: company.kind }],
        source: company,
        truncated: false,
      };
    return {
      rows: [row],
      truncated: false,
      ...(id === row.id && { related: revokedContact ? [] : [contact] }),
    };
  });
  const assignedMail = vi.fn().mockResolvedValue(mail);
  const api = { modules, assignedMail } as unknown as OfficeClient &
    ModuleClient;
  const user = userEvent.setup();
  await renderWithApp(
    <ModuleResults
      api={api}
      profile={profile}
      section='mail'
      onSection={vi.fn()}
    />,
    { namespace: 'crm', namespaces: { crm: enUS } },
  );
  await user.click(
    await screen.findByRole('button', { name: row.name }),
  );
  await user.click(
    await screen.findByRole('button', { name: new RegExp(contact.name) }),
  );
  const companyLink = () =>
    screen.findByRole('button', { name: new RegExp(company.name) });
  await user.click(await companyLink());
  expect(
    await screen.findByRole('heading', { name: company.name }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  const link = await companyLink();
  expect(link).toHaveFocus();
  expect(link).toHaveAttribute('data-return-anchor', 'true');

  revokedContact = true;
  act(() => withdrawTrialAccess(profile.id));
  const back = screen.getByRole('button', { name: 'Zurück zum Eintrag' });
  expect(back).toHaveFocus();
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(company.name)).toBeNull();
  await user.keyboard('{Escape}');
  expect(await screen.findByText(mail.body)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: new RegExp(contact.name) }),
  ).toBeNull();
  expect(assignedMail).toHaveBeenLastCalledWith(source);
});
