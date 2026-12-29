import { cleanup, render, screen, waitFor } from '@testing-library/react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '#components/ui/dialog';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MailboxAccountsJourney,
  MailboxAccountsLink,
} from '../../client/pages/crm-mail/mailbox-accounts-journey.js';

const mail = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  listIdentities: vi.fn(),
}));
vi.mock('@nocobase/app-plugin-mail/client', () => ({
  useMailClient: () => mail,
}));
vi.mock('@nocobase/i18n/client', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}));
vi.mock('../../client/pages/crm-mail/accounts.js', () => ({
  MailAccountsContent: ({ back }: { back: React.ReactNode }) => (
    <section aria-label='Accounts'>
      {back}
      <Dialog>
        <DialogTrigger>Open account details</DialogTrigger>
        <DialogContent showCloseButton={false}>
          <DialogTitle>Account details</DialogTitle>
          <button>Choose archive</button>
        </DialogContent>
      </Dialog>
    </section>
  ),
}));

const personal = {
  id: 'personal-account',
  userId: 'owner',
  address: 'synthetic@example.test',
  status: 'active',
  scopes: ['read'],
  provider: { type: 'imap-smtp', name: 'synthetic' },
};

const alias = {
  id: 'personal-alias',
  accountId: personal.id,
  address: 'alias@example.test',
  displayName: 'Synthetic Alias',
  isPrimary: false,
  canSend: true,
};

function Selection() {
  const [picked, setPicked] = useState(false);
  return (
    <button onClick={() => setPicked(true)}>
      {picked ? 'Current message' : 'Select message'}
    </button>
  );
}

function Workspace() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output>{pathname + search + hash}</output>
      <button onClick={() => void navigate(1)}>Forward in history</button>
      <MailboxAccountsJourney allowed>
        <MailboxAccountsLink to='/mail/accounts'>
          Manage accounts
        </MailboxAccountsLink>
        <Selection />
      </MailboxAccountsJourney>
    </>
  );
}

function setup() {
  mail.listIdentities.mockResolvedValue([]);
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/mail?work=mail-fixture#inbox']}>
      <Workspace />
    </MemoryRouter>,
  );
  return user;
}

afterEach(() => {
  cleanup();
  mail.listAccounts.mockReset();
  mail.listIdentities.mockReset();
});

it('keeps the active mail session and exact URI across settings and browser forward', async () => {
  mail.listAccounts.mockResolvedValue([personal]);
  const user = setup();
  const manage = screen.getByRole('link', { name: 'Manage accounts' });
  await user.click(screen.getByRole('button', { name: 'Select message' }));
  await user.click(manage);
  expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Current message' })).toBeNull();
  await user.keyboard('{Enter}');
  expect(
    await screen.findByRole('button', { name: 'Current message' }),
  ).toBeVisible();
  await waitFor(() => expect(manage).toHaveFocus());
  expect(screen.getByText('/mail?work=mail-fixture#inbox')).toBeVisible();

  await user.click(screen.getByRole('button', { name: 'Forward in history' }));
  expect(screen.getByRole('region', { name: 'Accounts' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(
    await screen.findByRole('button', { name: 'Current message' }),
  ).toBeVisible();
});

it.each([[[]], [[{ ...personal, status: 'revoked' }]]])(
  'discards the prior message after the account access changes to %j',
  async (changed) => {
    mail.listAccounts
      .mockResolvedValueOnce([personal])
      .mockResolvedValueOnce([personal])
      .mockResolvedValue(changed);
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Select message' }));
    await user.click(screen.getByRole('link', { name: 'Manage accounts' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(
      await screen.findByRole('button', { name: 'Select message' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Current message' }),
    ).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole('link', { name: 'Manage accounts' }),
      ).toHaveFocus(),
    );
  },
);

it.each([
  { ...alias, address: 'changed@example.test' },
  { ...alias, canSend: false },
  { ...alias, id: 'replacement-alias' },
])('reopens the workspace after a changed alias %#', async (changed) => {
  mail.listAccounts.mockResolvedValue([personal]);
  const user = setup();
  mail.listIdentities
    .mockResolvedValueOnce([alias])
    .mockResolvedValueOnce([changed]);
  await user.click(screen.getByRole('button', { name: 'Select message' }));
  await user.click(screen.getByRole('link', { name: 'Manage accounts' }));
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(
    await screen.findByRole('button', { name: 'Select message' }),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Current message' })).toBeNull();
  expect(mail.listIdentities.mock.calls).toEqual([
    [personal.id],
    [personal.id],
  ]);
  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'Manage accounts' })).toHaveFocus(),
  );
});

it('keeps selection if equally named accounts and aliases are returned in a different order', async () => {
  const other = { ...personal, id: 'work-account' };
  const primary = {
    ...alias,
    id: 'primary',
    address: personal.address,
    isPrimary: true,
  };
  const workAlias = { ...alias, accountId: other.id };
  mail.listAccounts
    .mockResolvedValueOnce([personal, other])
    .mockResolvedValue([other, personal]);
  const user = setup();
  let first = true;
  mail.listIdentities.mockImplementation(async (id: string) => {
    if (id === other.id) return [workAlias];
    if (first) {
      first = false;
      return [primary, alias, workAlias];
    }
    return [alias, primary];
  });
  await user.click(screen.getByRole('button', { name: 'Select message' }));
  await user.click(screen.getByRole('link', { name: 'Manage accounts' }));
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(
    await screen.findByRole('button', { name: 'Current message' }),
  ).toBeVisible();
});

it('checks again after identity lookup fails and preserves a newly selected message on return', async () => {
  mail.listAccounts.mockResolvedValue([personal]);
  const user = setup();
  mail.listIdentities
    .mockResolvedValueOnce([alias])
    .mockRejectedValueOnce(new Error('Synthetic lookup failure'))
    .mockResolvedValue([alias]);
  const choose = async () =>
    user.click(await screen.findByRole('button', { name: 'Select message' }));
  const roundTrip = async () => {
    await user.click(screen.getByRole('link', { name: 'Manage accounts' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
  };
  await choose();
  await roundTrip();
  await choose();
  await roundTrip();
  expect(
    await screen.findByRole('button', { name: 'Current message' }),
  ).toBeVisible();
  expect(mail.listIdentities).toHaveBeenCalledTimes(4);
});

it('closes the accounts journey immediately on role loss even if its prior check never settles', async () => {
  const wait = Promise.withResolvers<(typeof personal)[]>();
  mail.listAccounts.mockReturnValue(wait.promise);
  const user = userEvent.setup();
  function ChangingRole() {
    const [allowed, setAllowed] = useState(true);
    const navigate = useNavigate();
    return (
      <>
        <button onClick={() => setAllowed((old) => !old)}>
          Change account role
        </button>
        <button onClick={() => void navigate(-1)}>Browser Back</button>
        <button onClick={() => void navigate(1)}>Browser Forward</button>
        <MailboxAccountsJourney allowed={allowed}>
          {allowed && (
            <MailboxAccountsLink to='/mail/accounts'>
              Manage accounts
            </MailboxAccountsLink>
          )}
          <Selection />
        </MailboxAccountsJourney>
      </>
    );
  }
  render(
    <MemoryRouter initialEntries={['/mail']}>
      <ChangingRole />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('button', { name: 'Select message' }));
  await user.click(screen.getByRole('link', { name: 'Manage accounts' }));
  expect(screen.getByRole('region', { name: 'Accounts' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Change account role' }));
  const fallback = screen.getByRole('button', { name: 'Select message' });
  expect(fallback).toHaveFocus();
  expect(screen.queryByRole('region', { name: 'Accounts' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Current message' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Browser Back' }));
  await user.click(screen.getByRole('button', { name: 'Change account role' }));
  await user.click(screen.getByRole('button', { name: 'Browser Forward' }));
  expect(screen.queryByRole('region', { name: 'Accounts' })).toBeNull();
  expect(mail.listAccounts).toHaveBeenCalledTimes(1);
  wait.resolve([personal]);
});

it('discards the prior reader when native scope changes while its return aliases are loading', async () => {
  const loading = Promise.withResolvers<(typeof alias)[]>();
  mail.listAccounts
    .mockResolvedValueOnce([personal])
    .mockResolvedValueOnce([personal])
    .mockResolvedValueOnce([personal])
    .mockResolvedValue([{ ...personal, scopes: ['other-scope'] }]);
  const user = setup();
  mail.listIdentities
    .mockResolvedValueOnce([alias])
    .mockReturnValueOnce(loading.promise);
  await user.click(screen.getByRole('button', { name: 'Select message' }));
  await user.click(screen.getByRole('link', { name: 'Manage accounts' }));
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByRole('button', { name: 'Current message' })).toBeNull();
  loading.resolve([alias]);
  expect(
    await screen.findByRole('button', { name: 'Select message' }),
  ).toBeVisible();
  expect(screen.getByRole('link', { name: 'Manage accounts' })).toHaveFocus();
});

it.each(['account', 'alias'])(
  'resets the reader when both snapshots repeat the same %s ID',
  async (ambiguous) => {
    mail.listAccounts.mockResolvedValue(
      ambiguous === 'account'
        ? [personal, { ...personal, status: 'suspended' }]
        : [personal],
    );
    const user = setup();
    if (ambiguous === 'alias')
      mail.listIdentities.mockResolvedValue([
        alias,
        { ...alias, canSend: false },
      ]);
    await user.click(screen.getByRole('button', { name: 'Select message' }));
    await user.click(screen.getByRole('link', { name: 'Manage accounts' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(
      await screen.findByRole('button', { name: 'Select message' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Current message' }),
    ).toBeNull();
  },
);

it('closes the nested account dialog before Escape returns to the preserved mailbox', async () => {
  mail.listAccounts.mockResolvedValue([personal]);
  const user = setup();
  await user.click(screen.getByRole('button', { name: 'Select message' }));
  const manage = screen.getByRole('link', { name: 'Manage accounts' });
  await user.click(manage);
  const details = screen.getByRole('button', { name: 'Open account details' });
  await user.click(details);
  const archive = await screen.findByRole('button', { name: 'Choose archive' });
  await waitFor(() => expect(archive).toHaveFocus());
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('region', { name: 'Accounts' })).toBeVisible();
  await waitFor(() => expect(details).toHaveFocus());
  await user.keyboard('{Escape}');
  expect(
    await screen.findByRole('button', { name: 'Current message' }),
  ).toBeVisible();
  await waitFor(() => expect(manage).toHaveFocus());
});
