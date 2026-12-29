import { crmMailLocation } from '../../client/components/crm/mail-record-trail.js';
import { ApiClientError } from '@nocobase/app-client';
import { webcrypto } from 'node:crypto';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import type { MailMessageAsideProps } from '@nocobase/app-plugin-mail/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';
import MailOrigin from '../../client/pages/crm-mail/mail-origin.js';
import MailAccounts from '../../client/pages/crm-mail/accounts.js';
import { MailRecordAside } from '../../client/pages/crm-mail/mail-record-aside.js';
import { saveMailboxAccountReturn } from '../../client/pages/crm-mail/mailbox-account-return.js';
import { MailLinksContext } from '../../client/pages/crm-mail/mail-links-context.js';

const state = vi.hoisted(() => ({
  getMessage: vi.fn(),
  crm: vi.fn(),
  listAccounts: vi.fn(),
  beginAuthorization: undefined as
    | undefined
    | ((
        getSession: () => string,
        receipt: { expiresAt?: string },
      ) => Promise<void>),
  nativeRenders: vi.fn(),
  listIdentities: vi.fn(),
  can: true,
  loading: false,
  session: 'synthetic-mail-session',
  accounts: [
    {
      id: 'a',
      address: 'self@example.test',
      status: 'active',
      provider: { type: 'imap' },
    },
  ],
}));
vi.mock('@nocobase/app-plugin-mail/client', () => ({
  useMailClient: () => state,
  MailAccountsPage: () => {
    state.nativeRenders();
    return null;
  },
}));
vi.mock('@nocobase/app-plugin-mail/client/components', () => ({
  MailConversationView: ({ subject }: { subject: string }) => <p>{subject}</p>,
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmApi: () => state.crm,
  useCrmText: () => ({ language: 'en-US', text: (key: string) => key }),
}));
vi.mock('../../client/components/crm/mail.js', () => ({
  useMailSetup: () => state,
}));
vi.mock('../../client/components/crm/record-mail-labels.js', () => ({
  useRecordMailLabels: () => ({}),
}));
vi.mock('../../client/pages/crm-mail/mail-session.js', () => ({
  MailSession: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => state.session,
}));
vi.mock('../../client/components/crm/mail-session-scope.js', () => ({
  MailSessionClient: ({
    children,
    onAuthorization,
  }: {
    children: React.ReactNode;
    onAuthorization: typeof state.beginAuthorization;
  }) => {
    state.beginAuthorization = onAuthorization;
    return children;
  },
}));
vi.mock('#components/crm/mail-transfer', () => ({ MailTransfer: () => null }));
vi.mock('#components/crm/mail-inventory', () => ({
  MailInventory: () => null,
}));
vi.mock('#components/crm/mail-review', () => ({ MailReview: () => null }));
const record: AppClientRegisteredRoute = {
  id: 'record',
  name: 'record',
  path: '/companies/:id/:tab',
  auth: 'required',
  source: 'application',
  packageName: 'crm',
  authz: 'skip',
  componentLoader: async () => ({ default: MailOrigin }),
};
const message = { id: 'm', accountId: 'a', subject: 'Private subject' };
function fixture(
  pathname = '/companies/42/mail',
  denied = false,
  client = new QueryClient(),
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/mail',
            state: {
              crmMailOrigin: {
                pathname,
                search: '',
                hash: '',
                accountId: 'a',
                messageId: 'm',
              },
            },
          },
        ]}
      >
        <RouteTreeProvider
          routes={[record]}
          access={{
            loading: false,
            denied: new Set(denied ? [routeKey(record)] : []),
          }}
        >
          <MailOrigin />
        </RouteTreeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  state.can = true;
  state.loading = false;
  state.crm.mockReset().mockResolvedValue({ data: [{ id: '42' }] });
  state.session = 'synthetic-mail-session';
  vi.stubGlobal('crypto', webcrypto);
  sessionStorage.clear();
  state.accounts = [
    {
      id: 'a',
      address: 'self@example.test',
      status: 'active',
      provider: { type: 'imap' },
    },
  ];
  state.listIdentities
    .mockReset()
    .mockResolvedValue([
      { id: 'alias', accountId: 'a', address: 'alias@example.test' },
    ]);
  state.getMessage.mockReset().mockResolvedValue(message);
  state.listAccounts.mockReset().mockImplementation(async () => state.accounts);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('rejects invalid and denied origins or a different mailbox before requesting content', () => {
  const view = render(fixture('//example.invalid'));
  view.rerender(fixture(undefined, true));
  state.accounts = [];
  view.rerender(fixture());
  expect(state.getMessage).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toBeVisible();
});
it.each([
  { accountId: 'b' },
  { id: 'other' },
  { draft: true },
  { scheduledSend: {} },
  { contentStatus: 'deferred' },
])('rejects a changed message %j', async (change) => {
  state.getMessage.mockResolvedValue({ ...message, ...change });
  render(fixture());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(message.subject)).toBeNull();
});
it('removes open content on access loss', async () => {
  const page = fixture();
  const view = render(page);
  expect(await screen.findByText(message.subject)).toBeVisible();
  state.can = false;
  view.rerender(fixture());
  expect(screen.queryByText(message.subject)).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'globalSearch.retry' }),
  ).toBeNull();
});
it('clears loaded content on folder-role change and rechecks the exact original', async () => {
  const query = new QueryClient();
  const view = render(fixture(undefined, false, query));
  expect(await screen.findByText(message.subject)).toBeVisible();
  state.getMessage.mockRejectedValueOnce(Error('Folder now unavailable'));
  state.accounts = [
    { ...state.accounts[0], ...{ syncFolderIds: ['sent-only'] } },
  ];
  view.rerender(fixture(undefined, false, query));
  expect(screen.queryByText(message.subject)).toBeNull();
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(state.getMessage).toHaveBeenCalledTimes(2);
  state.accounts = [{ ...state.accounts[0], status: 'error' }];
  view.rerender(fixture(undefined, false, query));
  expect(screen.queryByText(message.subject)).toBeNull();
  expect(state.getMessage).toHaveBeenCalledTimes(2);
});

it('discards late content after mailbox removal', async () => {
  let finish!: (data: typeof message) => void;
  state.getMessage.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(fixture());
  await expect.poll(() => state.getMessage.mock.calls).toEqual([['a', 'm']]);
  state.accounts = [];
  view.rerender(fixture());
  await act(async () => {
    finish(message);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.queryByText(message.subject)).toBeNull();
});
it('uses currently verified native envelope addresses and leaves archive badges to the plugin', async () => {
  const links = vi.fn(() => <span>Company</span>);
  const client = new QueryClient();
  const email = {
    ...message,
    from: { address: 'alias@example.test' },
    to: [{ address: 'client@example.test' }, { address: 'self@example.test' }],
    cc: [],
  } as unknown as MailMessageAsideProps['message'];
  let props = { message: email, addresses: ['foreign-aside@example.test'] };
  const aside = () => (
    <QueryClientProvider client={client}>
      <MailLinksContext.Provider value={links}>
        <MailRecordAside {...props} />
      </MailLinksContext.Provider>
    </QueryClientProvider>
  );
  const view = render(aside());
  expect(await screen.findByText('Company')).toBeVisible();
  expect(links).toHaveBeenLastCalledWith(undefined, true, [
    'client@example.test',
  ]);
  props = {
    ...props,
    message: { ...props.message, contentStatus: 'deferred' },
  };
  view.rerender(aside());
  expect(screen.queryByText('Company')).toBeNull();
  props = { ...props, message: email };
  state.accounts[0].provider.type = 'office-gmail';
  view.rerender(aside());
  expect(screen.queryByText('Company')).toBeNull();
  state.accounts[0].provider.type = 'imap';
  state.can = false;
  view.rerender(aside());
  expect(links).toHaveBeenCalledTimes(1);
});

it('does not render a late CRM badge once the mailbox provider or account changes', async () => {
  const links = vi.fn(() => <span>Stale company</span>);
  const client = new QueryClient();
  const pending = Promise.withResolvers<never[]>();
  state.listIdentities.mockReturnValueOnce(pending.promise);
  const props = {
    message: {
      ...message,
      from: { address: 'buyer@example.test' },
      to: [{ address: 'self@example.test' }],
      cc: [],
    },
    addresses: ['old@example.test'],
  } as unknown as MailMessageAsideProps;
  const aside = () => (
    <QueryClientProvider client={client}>
      <MailLinksContext.Provider value={links}>
        <MailRecordAside {...props} />
      </MailLinksContext.Provider>
    </QueryClientProvider>
  );
  const view = render(aside());
  state.accounts = [];
  view.rerender(aside());
  await act(async () => pending.resolve([]));
  expect(links).not.toHaveBeenCalled();
});

it('revalidates the original when the provider changes under the same account ID', async () => {
  const client = new QueryClient();
  const page = () => fixture(undefined, false, client);
  const view = render(page());
  expect(await screen.findByText(message.subject)).toBeVisible();
  let finish!: (data: typeof message) => void;
  state.getMessage.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  state.accounts = [
    {
      id: 'a',
      address: 'self@example.test',
      status: 'active',
      provider: { type: 'office-gmail' },
    },
  ];
  view.rerender(page());
  expect(screen.queryByText(message.subject)).toBeNull();
  expect(screen.getByRole('status')).toBeVisible();
  await act(async () =>
    finish({ ...message, subject: 'Current provider subject' }),
  );
  expect(await screen.findByText('Current provider subject')).toBeVisible();
  expect(state.getMessage).toHaveBeenCalledTimes(2);
});

it('retries the same original after a temporary failure and keeps the CRM return', async () => {
  state.getMessage.mockRejectedValueOnce(Error('Temporary failure'));
  render(fixture());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Back to CRM record' }),
  ).toHaveAttribute('href', '/companies/42/mail');
  fireEvent.click(screen.getByRole('button', { name: 'globalSearch.retry' }));
  expect(screen.getByRole('region')).toHaveFocus();
  expect(await screen.findByText(message.subject)).toBeVisible();
  expect(state.getMessage.mock.calls).toEqual([
    ['a', 'm'],
    ['a', 'm'],
  ]);
});

it.each([
  [
    '/mail',
    '?work=mail-fixture-workplace',
    '#inbox',
    false,
    '/mail?work=mail-fixture-workplace#inbox',
  ],
  [
    '/companies/42/mail',
    '?scope=mine&view=team',
    '#mail',
    false,
    '/companies/42/mail?scope=mine&view=team#mail',
  ],
  ['/companies/42/mail', '?scope=mine', '#mail', true, '/mail'],
  ['/companies/42/mail', '?unsupported=private', '#mail', false, '/mail'],
  ['//example.invalid', '', '', false, '/mail'],
  ['/mail/accounts', '', '', false, '/mail'],
])(
  'checks the account settings return for %s %s %s (blocked: %s)',
  (pathname, search, hash, denied, expected) => {
    const mailbox = {
      ...record,
      id: 'mailbox',
      name: 'mailbox',
      path: '/mail',
    };
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/mail/accounts',
            state: { officeMailboxReturn: { pathname, search, hash } },
          },
        ]}
      >
        <RouteTreeProvider
          routes={[mailbox, record]}
          access={{
            loading: false,
            denied: new Set(denied ? [routeKey(record)] : []),
          }}
        >
          <MailAccounts />
        </RouteTreeProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link')).toHaveAttribute('href', expected);
  },
);

it.each(['success', 'failure'])(
  'recovers the exact authorized CRM origin after a separate %s callback, once',
  async (status) => {
    const mailbox = {
      ...record,
      id: 'mailbox',
      name: 'mailbox',
      path: '/mail',
    };
    const origin = {
      pathname: '/companies/42/mail',
      search: '?scope=mine',
      hash: '#mail',
    } as const;
    const callback = () => (
      <MemoryRouter
        initialEntries={[
          '/mail/accounts?mailAuthorization=' +
            status +
            (status === 'success' ? '&mailAccountId=a' : ''),
        ]}
      >
        <RouteTreeProvider routes={[mailbox, record]}>
          <MailAccounts />
        </RouteTreeProvider>
      </MemoryRouter>
    );
    await saveMailboxAccountReturn(() => state.session, origin);
    const view = render(callback());
    await expect
      .poll(() => screen.getByRole('link').getAttribute('href'))
      .toBe('/companies/42/mail?scope=mine#mail');
    view.unmount();
    render(callback());
    expect(screen.getByRole('link')).toHaveAttribute('href', '/mail');
  },
);

it('ignores a stored authorization origin under a different signed-in session', async () => {
  const mailbox = { ...record, id: 'mailbox', name: 'mailbox', path: '/mail' };
  await saveMailboxAccountReturn(() => state.session, {
    pathname: '/companies/42/mail',
    search: '',
    hash: '#mail',
  });
  state.session = 'new-same-user-session';
  await act(async () => {
    render(
      <MemoryRouter
        initialEntries={[
          '/mail/accounts?mailAuthorization=success&mailAccountId=a',
        ]}
      >
        <RouteTreeProvider routes={[mailbox, record]}>
          <MailAccounts />
        </RouteTreeProvider>
      </MemoryRouter>,
    );
  });
  expect(screen.getByRole('link')).toHaveAttribute('href', '/mail');
  expect(sessionStorage.length).toBe(0);
});

it('stores only a valid mailbox folder across the provider trip', async () => {
  await saveMailboxAccountReturn(() => state.session, {
    pathname: '/mail',
    search: '?q=private@example.test',
    hash: '#inbox',
  });
  expect(sessionStorage.length).toBe(1);
  const value = sessionStorage.getItem(sessionStorage.key(0)!);
  expect(value).not.toContain('private@example.test');
  expect(value).not.toContain(state.session);
  expect(value).toContain('#inbox');
});

it('uses the authorization receipt deadline for an otherwise still fresh return', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(5_000);
  try {
    await saveMailboxAccountReturn(
      () => state.session,
      { pathname: '/mail', search: '', hash: '#sent' },
      new Date(6_000).toISOString(),
    );
    expect(sessionStorage.length).toBe(1);
    vi.setSystemTime(6_000);
    const { consumeMailboxAccountReturn } =
      await import('../../client/pages/crm-mail/mailbox-account-return.js');
    expect(await consumeMailboxAccountReturn(state.session)).toBeUndefined();
    expect(sessionStorage.length).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('clears only the abandoned attempt on bfcache return and remounts native controls', async () => {
  const mailbox = { ...record, id: 'mailbox', name: 'mailbox', path: '/mail' };
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/mail/accounts',
          state: {
            officeMailboxReturn: {
              pathname: '/mail',
              search: '',
              hash: '#sent',
            },
          },
        },
      ]}
    >
      <RouteTreeProvider routes={[mailbox, record]}>
        <MailAccounts />
      </RouteTreeProvider>
    </MemoryRouter>,
  );
  const event = () => Object.assign(new Event('pageshow'), { persisted: true });
  const start = () => state.beginAuthorization!(() => state.session, {});
  await start();
  expect(sessionStorage.length).toBe(1);
  const n = state.nativeRenders.mock.calls.length;
  act(() => window.dispatchEvent(event()));
  expect(state.nativeRenders).toHaveBeenCalledTimes(n + 1);
  expect(sessionStorage.length).toBe(0);
  await start();
  await saveMailboxAccountReturn(() => state.session, {
    pathname: '/mail',
    search: '',
    hash: '#drafts',
  });
  act(() => window.dispatchEvent(event()));
  expect(sessionStorage.getItem(sessionStorage.key(0)!)).toContain('#drafts');
});

it.each([
  '?mailAuthorization=success',
  '?mailAuthorization=success&mailAccountId=another-account',
  '?mailAuthorization=success&mailAccountId=a&mailAccountId=a',
  '?mailAuthorization=failure&mailAccountId=a',
])('ignores a malformed or unowned account callback %s', async (search) => {
  const mailbox = { ...record, id: 'mailbox', name: 'mailbox', path: '/mail' };
  const origin = {
    pathname: '/companies/42/mail',
    search: '',
    hash: '#mail',
  } as const;
  await saveMailboxAccountReturn(() => state.session, origin);
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/mail/accounts' + search]}>
        <RouteTreeProvider routes={[mailbox, record]}>
          <MailAccounts />
        </RouteTreeProvider>
      </MemoryRouter>,
    );
  });
  expect(screen.getByRole('link')).toHaveAttribute('href', '/mail');
  expect(sessionStorage.length).toBe(0);
});

it.each(['duplicate', 'address', 'revoked', 'folder'])(
  'never revives a consumed account return after %s',
  async (change) => {
    const mailbox = {
      ...record,
      id: 'mailbox',
      name: 'mailbox',
      path: '/mail',
    };
    const tree = () => (
      <MemoryRouter
        initialEntries={[
          '/mail/accounts?mailAuthorization=success&mailAccountId=a',
        ]}
      >
        <RouteTreeProvider routes={[mailbox, record]}>
          <MailAccounts />
        </RouteTreeProvider>
      </MemoryRouter>
    );
    await saveMailboxAccountReturn(() => state.session, {
      pathname: '/companies/42/mail',
      search: '?scope=mine',
      hash: '#mail',
    });
    const app = render(tree());
    await expect
      .poll(() => screen.getByRole('link').getAttribute('href'))
      .toBe('/companies/42/mail?scope=mine#mail');
    const original = state.accounts;
    if (change === 'duplicate') state.accounts = [...original, ...original];
    if (change === 'address')
      state.accounts = [{ ...original[0], address: 'other@example.test' }];
    if (change === 'revoked') state.can = false;
    if (change === 'folder')
      state.accounts = [
        { ...original[0], ...{ syncFolderIds: ['sent-only'] } },
      ];
    app.rerender(tree());
    expect(screen.getByRole('link')).toHaveAttribute('href', '/mail');
    state.can = true;
    state.accounts = original;
    await act(async () => app.rerender(tree()));
    expect(screen.getByRole('link')).toHaveAttribute('href', '/mail');
  },
);

it('retains the CRM return but withholds retry when the native original no longer grants access', async () => {
  state.getMessage.mockRejectedValueOnce(
    new ApiClientError('Forbidden', {
      status: 403,
      method: 'GET',
      url: '/mail/accounts/a/messages/m',
    }),
  );
  render(fixture());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'globalSearch.retry' }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Back to CRM record' }),
  ).toBeVisible();
  expect(screen.queryByText(message.subject)).toBeNull();
});

it('withholds an old original when the native account changes before CRM receives the body', async () => {
  const box = state.accounts[0];
  const result = Promise.withResolvers<typeof message>();
  state.getMessage.mockReturnValueOnce(result.promise);
  state.listAccounts.mockResolvedValueOnce([{ ...box, status: 'suspended' }]);
  render(fixture());
  expect(screen.getByRole('status')).toBeVisible();
  await act(async () => result.resolve(message));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(message.subject)).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'globalSearch.retry' }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Back to CRM record' }),
  ).toBeVisible();
});

it('withholds the CRM original and its return control if the exact record becomes unreadable during native reading', async () => {
  const opening = Promise.withResolvers<typeof message>();
  state.crm
    .mockResolvedValueOnce({ data: [{ id: '42' }] })
    .mockResolvedValueOnce({ data: [] });
  state.getMessage.mockReturnValueOnce(opening.promise);
  render(fixture());
  await expect.poll(() => state.getMessage.mock.calls.length).toBe(1);
  await act(async () => opening.resolve(message));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(message.subject)).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Back to CRM record' }),
  ).toBeNull();
  expect(state.crm.mock.calls.map(([path]) => path)).toEqual([
    'companies?ids=42&pageSize=1',
    'companies?ids=42&pageSize=1',
  ]);
});

it('keeps the latest return when two independent account starts finish hashing out of order', async () => {
  const delayed = Promise.withResolvers<ArrayBuffer>();
  const firstHash = delayed.promise;
  const digest = vi
    .fn()
    .mockReturnValueOnce(firstHash)
    .mockImplementation((algorithm, bytes) =>
      webcrypto.subtle.digest(algorithm, bytes),
    );
  vi.stubGlobal('crypto', {
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    randomUUID: webcrypto.randomUUID.bind(webcrypto),
    subtle: { digest },
  });
  const first = saveMailboxAccountReturn(() => state.session, {
    pathname: '/mail',
    search: '',
    hash: '#sent',
  });
  const second = saveMailboxAccountReturn(() => state.session, {
    pathname: '/mail',
    search: '',
    hash: '#drafts',
  });
  await second;
  delayed.resolve(
    await webcrypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(state.session),
    ),
  );
  await first;
  const { consumeMailboxAccountReturn } =
    await import('../../client/pages/crm-mail/mailbox-account-return.js');
  expect(await consumeMailboxAccountReturn(state.session)).toEqual({
    pathname: '/mail',
    search: '',
    hash: '#drafts',
  });
});

it.each([false, true])(
  'confirms the exact CRM contact address across the original read (changed: %s)',
  async (changed) => {
    const personal = {
      ...record,
      id: 'contact-route',
      path: '/contacts/:id/:tab',
    };
    const initial = {
      pathname: '/mail',
      state: {
        crmMailOrigin: {
          pathname: '/contacts/42/mail',
          search: '',
          hash: '#mail',
          accountId: 'a',
          messageId: 'm',
        },
      },
    };
    state.crm
      .mockResolvedValueOnce({
        data: [{ id: '42', email: 'old@example.test' }],
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: '42',
            email: changed ? 'new@example.test' : 'old@example.test',
          },
        ],
      });
    state.getMessage.mockResolvedValueOnce({
      ...message,
      from: { address: 'old@example.test' },
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[initial]}>
          <RouteTreeProvider routes={[personal]}>
            <MailOrigin />
          </RouteTreeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    if (changed) {
      expect(await screen.findByRole('alert')).toBeVisible();
      expect(screen.queryByText(message.subject)).toBeNull();
    } else {
      expect(await screen.findByText(message.subject)).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
    }
    expect(
      screen.getByRole('button', { name: 'Back to CRM record' }),
    ).toBeVisible();
    expect(state.getMessage).toHaveBeenCalledExactlyOnceWith('a', 'm');
  },
);

it('retains the armed account return when only the setup loading state settles', async () => {
  const view = () => (
    <MemoryRouter initialEntries={['/mail/accounts']}>
      <RouteTreeProvider routes={[record]}>
        <MailAccounts />
      </RouteTreeProvider>
    </MemoryRouter>
  );
  state.loading = true;
  const app = render(view());
  await saveMailboxAccountReturn(() => state.session, {
    pathname: '/mail',
    search: '',
    hash: '#sent',
  });
  expect(sessionStorage.length).toBe(1);
  state.loading = false;
  app.rerender(view());
  expect(sessionStorage.length).toBe(1);
});

it('rejects repeated CRM return filters while preserving independent scope and view', () => {
  const pathname = '/companies/42/mail';
  const hash = '#mail';
  expect(
    crmMailLocation.safeParse({
      pathname,
      hash,
      search: '?scope=mine&scope=all',
    }).success,
  ).toBe(false);
  expect(
    crmMailLocation.safeParse({
      pathname,
      hash,
      search: '?view=team&view=team',
    }).success,
  ).toBe(false);
  expect(
    crmMailLocation.safeParse({
      pathname,
      hash,
      search: '?scope=mine&view=team',
    }).success,
  ).toBe(true);
});

it('omits a previous record return if the setup origin moves before the provider receipt', async () => {
  const mailbox = { ...record, id: 'mailbox', name: 'mailbox', path: '/mail' };
  function ChangeOrigin() {
    const navigate = useNavigate();
    return (
      <button
        onClick={() =>
          void navigate('/mail/accounts', {
            state: {
              officeMailboxReturn: {
                pathname: '/companies/99/mail',
                search: '',
                hash: '',
              },
            },
          })
        }
      >
        Change origin
      </button>
    );
  }
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/mail/accounts',
          state: {
            officeMailboxReturn: {
              pathname: '/companies/42/mail',
              search: '',
              hash: '',
            },
          },
        },
      ]}
    >
      <RouteTreeProvider routes={[mailbox, record]}>
        <MailAccounts />
        <ChangeOrigin />
      </RouteTreeProvider>
    </MemoryRouter>,
  );
  const prior = state.beginAuthorization;
  expect(prior).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Change origin' }));
  expect(screen.getByRole('link')).toHaveAttribute(
    'href',
    '/companies/99/mail',
  );
  await prior?.(() => state.session, {});
  expect(sessionStorage.length).toBe(0);
  await state.beginAuthorization?.(() => state.session, {});
  expect(sessionStorage.getItem('office.mail.account-return')).toContain(
    '/companies/99/mail',
  );
});

it('withholds the original if the native account changes during the final CRM record read', async () => {
  const wait = Promise.withResolvers<{ data: { id: string }[] }>();
  state.crm
    .mockResolvedValueOnce({ data: [{ id: '42' }] })
    .mockReturnValueOnce(wait.promise);
  render(fixture());
  await expect.poll(() => state.crm.mock.calls.length).toBe(2);
  state.listAccounts.mockResolvedValueOnce([
    { ...state.accounts[0], syncFolderIds: ['elsewhere'] },
  ]);
  await act(async () => wait.resolve({ data: [{ id: '42' }] }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(message.subject)).toBeNull();
});

it('withholds CRM shortcuts if the native alias read outlasts access to the mailbox', async () => {
  const links = vi.fn(() => <span>Stale company</span>);
  const wait = Promise.withResolvers<never[]>();
  state.listIdentities.mockReturnValueOnce(wait.promise);
  const props = {
    message: {
      ...message,
      from: { address: 'buyer@example.test' },
      to: [{ address: 'self@example.test' }],
      cc: [],
    },
    addresses: [],
  } as unknown as MailMessageAsideProps;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MailLinksContext.Provider value={links}>
        <MailRecordAside {...props} />
      </MailLinksContext.Provider>
    </QueryClientProvider>,
  );
  await expect.poll(() => state.listIdentities.mock.calls.length).toBe(1);
  state.listAccounts.mockResolvedValueOnce([]);
  await act(async () => wait.resolve([]));
  expect(state.listAccounts).toHaveBeenCalledOnce();
  expect(links).not.toHaveBeenCalled();
});
