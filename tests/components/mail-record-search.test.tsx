import {
  ClientApplicationContext,
  type ClientApplication,
} from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { MailClient, mailClientToken } from '@nocobase/app-plugin-mail/client';
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  useMailSetup,
  useRecordMessages,
} from '../../client/components/crm/mail.js';

const access = vi.hoisted(() => ({ can: true }));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useAuthorizationRevision: () => 1,
  useCan: () => ({ can: access.can, isPending: false }),
}));
vi.mock('@nocobase/i18n/client', async (original) => ({
  ...(await original<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({ i18n: { language: 'en' } }),
}));
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmScopeKey: () => ['crm', 'same-reader', 'en'],
}));

afterEach(cleanup);

it('filters every record search page against the current account and ignores a pending page from the previous session', async () => {
  const subject = (id: string, value: string, accountId = 'personal') => ({
    id,
    subject: value,
    accountId,
    from: { address: 'peer@example.test' },
  });
  const held = Promise.withResolvers<{ data: ReturnType<typeof subject>[] }>();
  const user = { id: 'same-reader' };
  let login = 'one';
  const listeners = new Set<() => void>();
  const auth = {
    useSession: {
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get: () => ({ data: { user, session: { id: login } } }),
    },
  };
  let folder = 'INBOX';
  const nextScope = Promise.withResolvers<{
    data: ReturnType<typeof subject>[];
    meta?: { nextPageToken: string };
  }>();
  let reviewing = false;
  const firstHundred = Array.from({ length: 100 }, (_, index) =>
    subject(
      'local-' + index,
      index === 0 ? 'New page one' : 'Visible peer ' + index,
    ),
  );
  const request = vi.fn(({ path, query }) => {
    if (path === 'mail/accounts')
      return Promise.resolve({
        data: [
          {
            id: 'personal',
            address: 'own@example.test',
            status: 'active',
            syncFolderIds: [folder],
            provider: {},
          },
        ],
      });
    if (path === 'mail/providers') return Promise.resolve({ data: [] });
    expect(path).toBe('mail/messages');
    expect(query.q).toBe('peer@example.test');
    if (reviewing) return nextScope.promise;
    if (login === 'one' && query.pageToken === 'second') return held.promise;
    if (login === 'one')
      return Promise.resolve({
        data: [subject('1', 'Old page one')],
        meta: { nextPageToken: 'second' },
      });
    if (query.pageToken === 'second')
      return Promise.resolve({
        data: [
          subject('2', 'New page two'),
          subject('3', 'Foreign page two', 'foreign'),
        ],
      });
    return Promise.resolve({
      data: [...firstHundred, subject('4', 'Foreign page one', 'foreign')],
      meta: { nextPageToken: 'second' },
    });
  });
  const mail = new MailClient({ request } as never);
  const services = {
    resolve(token: unknown) {
      if (token === authenticationClientToken) return auth;
      if (token === mailClientToken) return mail;
      throw new Error('Unexpected fixture service');
    },
  };
  function Record() {
    const { data } = useRecordMessages(
      { addresses: ['peer@example.test'] },
      true,
    );
    return (
      <ul>
        {data?.map(({ latest }) => (
          <li key={latest.id}>{latest.subject}</li>
        ))}
      </ul>
    );
  }
  const client = new QueryClient();
  const view = () => (
    <ClientApplicationContext.Provider
      value={{ services } as unknown as ClientApplication}
    >
      <QueryClientProvider client={client}>
        <Record />
      </QueryClientProvider>
    </ClientApplicationContext.Provider>
  );
  const rendered = render(view());
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'mail/messages',
        query: expect.objectContaining({ pageToken: 'second' }),
      }),
    ),
  );

  act(() => {
    login = 'two';
    for (const listener of listeners) listener();
  });
  expect(await screen.findByText('New page one')).toBeVisible();
  expect(screen.getByText('New page two')).toBeVisible();
  await act(async () =>
    held.resolve({ data: [subject('9', 'Late old page')] }),
  );
  expect(screen.getAllByRole('listitem')).toHaveLength(101);
  expect(screen.queryByText(/Old page|Late old|Foreign page/iu)).toBeNull();

  reviewing = true;
  await act(async () => {
    void client.invalidateQueries({
      predicate: (query) => query.queryKey.includes('record'),
    });
  });
  await waitFor(() =>
    expect(screen.queryAllByRole('listitem')).toHaveLength(0),
  );
  folder = 'sent-only';
  const pageReads = request.mock.calls.filter(
    ([call]) => call.path === 'mail/messages',
  ).length;
  await act(async () =>
    nextScope.resolve({
      data: [subject('late-scope', 'Must stay hidden after folder change')],
      meta: { nextPageToken: 'revoked-scope' },
    }),
  );
  await waitFor(() => {
    const current = client
      .getQueryCache()
      .findAll({
        predicate: (query) => query.queryKey.includes('record'),
      })
      .at(-1);
    expect(current?.state.status).toBe('error');
  });
  expect(screen.queryByText('Must stay hidden after folder change')).toBeNull();
  expect(
    request.mock.calls.filter(([call]) => call.path === 'mail/messages'),
  ).toHaveLength(pageReads);

  access.can = false;
  rendered.rerender(view());
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  access.can = true;
});

it('revalidates mailbox setup on window focus before presenting its changed account status', async () => {
  const box = {
    id: 'personal',
    address: 'owned@example.test',
    status: 'active',
    provider: { type: 'imap-smtp', name: 'synthetic' },
  };
  const ambiguous = {
    ...box,
    id: 'ambiguous',
    address: 'ambiguous@example.test',
  };
  const provider = {
    ...box.provider,
    capabilities: { send: true },
  };
  const pending = Promise.withResolvers<{ data: (typeof box)[] }>();
  const request = vi.fn(({ path }) =>
    path === 'mail/accounts'
      ? Promise.resolve({
          data: [box, ambiguous, { ...ambiguous, status: 'suspended' }],
        })
      : Promise.resolve({
          data: [provider, { ...provider, configured: false }],
        }),
  );
  const mail = new MailClient({ request } as never);
  const auth = {
    useSession: {
      subscribe: () => () => undefined,
      get: () => ({
        data: { user: { id: 'reader' }, session: { id: 'focus-probe' } },
      }),
    },
  };
  const services = {
    resolve(token: unknown) {
      if (token === authenticationClientToken) return auth;
      if (token === mailClientToken) return mail;
      throw new Error('Unexpected fixture service');
    },
  };
  function Setup() {
    const view = useMailSetup();
    return view.loading ? (
      <p role='status'>Checking account</p>
    ) : (
      <p>
        {view.accounts.length
          ? view.accounts.map(({ address }) => address).join(', ')
          : 'No active account'}
        {view.senders.length > 0 && ' — composer available'}
      </p>
    );
  }
  const client = new QueryClient();
  render(
    <ClientApplicationContext.Provider
      value={{ services } as unknown as ClientApplication}
    >
      <QueryClientProvider client={client}>
        <Setup />
      </QueryClientProvider>
    </ClientApplicationContext.Provider>,
  );
  expect(await screen.findByText(box.address)).toBeVisible();
  expect(screen.queryByText(/ambiguous@example|composer available/)).toBeNull();
  request.mockImplementation(({ path }) =>
    path === 'mail/accounts' ? pending.promise : Promise.resolve({ data: [] }),
  );
  try {
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Checking account',
    );
    expect(screen.queryByText(box.address)).toBeNull();
    await act(async () =>
      pending.resolve({ data: [{ ...box, status: 'suspended' }] }),
    );
    expect(await screen.findByText('No active account')).toBeVisible();
  } finally {
    focusManager.setFocused(undefined);
  }
});
