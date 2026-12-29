import userEvent from '@testing-library/user-event';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { Button } from '#components/ui/button';
import { afterEach, expect, it, vi } from 'vitest';
import type { AssignedMail, OfficeClient } from '../../client/c-contract.js';
import type { ModuleRow } from '../../client/c-modules.js';
import { blankProfile } from '../../client/c-transfer.js';
import { ModuleMail } from '../../client/pages/profile-preview/ModuleMail.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmText: () => ({ language: 'en-US' }),
}));
vi.mock('../../client/components/loading.js', () => ({
  Loading: ({ label }: { label: string }) => <p role='status'>{label}</p>,
}));

const source = { id: 'm', profileId: 'p', account: 'mailbox', revision: 'r' };
const profile = {
  ...blankProfile,
  id: source.profileId,
  draft: false,
  accounts: [source.account],
};
const row = {
  id: source.id,
  account: source.account,
  mailSource: source,
} as ModuleRow;
const longValue = 'DecemberArchive'.repeat(30);
const message: AssignedMail = {
  ...source,
  profile: { id: 'p', name: 'Profile' },
  sender: longValue,
  address: 'archive@example.test',
  subject: longValue,
  body: `One paragraph\n\n${longValue}`,
  received: '2027-01-05T10:00:00Z',
  alias: 'Inbox',
  ambiguous: false,
  actions: [],
};

afterEach(cleanup);

it('labels the original by its full subject and preserves long original values', async () => {
  const api = {
    assignedMail: vi.fn().mockResolvedValue(message),
  } as unknown as OfficeClient;
  render(<ModuleMail api={api} profile={profile} id={source.id} row={row} />);

  const article = await screen.findByRole('article', { name: longValue });
  expect(
    within(article).getByRole('heading', { name: longValue }),
  ).toBeVisible();
  expect(
    within(article).getByText(`${longValue} · archive@example.test`),
  ).toBeVisible();
  const show = within(article).getByRole('button', {
    name: 'Read full message',
  });
  expect(show).toHaveAttribute('aria-expanded', 'false');
  await userEvent.setup().click(show);
  expect(show).toHaveAttribute('aria-expanded', 'true');
  expect(
    within(article).getByText(
      (_, element) => element?.textContent === message.body,
    ),
  ).toBeVisible();
});

it('returns focus from removed nested actions to the original heading when access changes', async () => {
  const api = {
    assignedMail: vi.fn().mockResolvedValue(message),
  } as unknown as OfficeClient;
  render(
    <ModuleMail api={api} profile={profile} id={source.id} row={row}>
      <Button type='button'>Open related contact</Button>
    </ModuleMail>,
  );
  const contact = await screen.findByRole('button', {
    name: 'Open related contact',
  });
  contact.focus();
  act(() => withdrawTrialAccess(profile.id));

  expect(
    screen.queryByRole('button', { name: 'Open related contact' }),
  ).toBeNull();
  expect(screen.queryByText(longValue)).toBeNull();
  expect(
    screen.getByRole('heading', { name: 'Original message' }),
  ).toHaveFocus();
});
