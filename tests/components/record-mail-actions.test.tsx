import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordDrawerContext } from '../../client/components/crm/record-drawer.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';

// A record's Mail tab acting on a conversation's message: read or unread,
// and deleted, which moves it to the mailbox's trash where the provider can
// move messages. The message the API returns replaces the one shown.

const state = vi.hoisted(() => ({
  updateMessage: vi.fn(),
  deleteMessage: vi.fn(),
  movable: true,
  pages: vi.fn(),
  identities: vi.fn(),
  detail: vi.fn(),
  provider: 'gmail',
  session: 'session-1',
  can: true,
  includeOlder: false,
  collapseAnchor: false,
  changeAnchorExpansion: vi.fn(),
  anchor: undefined as typeof message | undefined,
}));
const message = {
  id: 'm1',
  accountId: 'acc-1',
  conversationId: 'c1',
  subject: 'Quote',
  text: 'Newest quote body',
  from: { address: 'a@x.example' },
  to: [{ address: 'mailbox@example.test' }],
  cc: [],
  bcc: [],
  read: true,
  starred: false,
  receivedAt: '2026-10-09T01:00:00.000Z',
};
const older = {
  ...message,
  id: 'm0',
  subject: 'Initial quote',
  text: 'Older quote body',
  receivedAt: '2026-10-08T01:00:00.000Z',
};

// Only the reader's own mail here: no colleagues' conversations.
vi.mock('../../client/components/crm/colleagues-mail.js', () => ({
  useColleaguesMail: () => undefined,
}));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useSessionMailClient: () => ({
    listIdentities: state.identities,
    listConversationMessages: state.pages,
    getMessage: state.detail,
    updateMessage: state.updateMessage,
    deleteMessage: state.deleteMessage,
  }),
}));
// The plugin's conversation view, reduced to its actions on each message.
vi.mock('@nocobase/app-plugin-mail/client/components', () => ({
  MailConversationView: ({
    messages,
    nextCursor,
    onLoadMore,
    actions,
    badge,
    anchorId,
  }: {
    messages: (typeof message)[];
    nextCursor?: string;
    onLoadMore: () => void;
    anchorId?: string;
    badge?: (m: typeof message) => React.ReactNode;
    actions?: {
      toggleRead: (m: typeof message) => void;
      delete: (m: typeof message) => void;
      canDelete?: (m: typeof message) => boolean;
    };
  }) => {
    const [expanded, setExpanded] = useState(false);
    const changeExpansion = (open: boolean) => {
      state.changeAnchorExpansion(open);
      setExpanded(open);
    };
    return (
      <ul>
        {nextCursor && (
          <li>
            <button type='button' onClick={onLoadMore}>
              more
            </button>
          </li>
        )}
        {messages.map((m) => {
          const anchor = state.collapseAnchor && m.id === anchorId;
          return (
            <li key={m.id}>
              <article data-anchor={m.id === anchorId} aria-label={m.subject}>
                {anchor && !expanded ? (
                  <button
                    className='mail-history-summary'
                    type='button'
                    aria-expanded={false}
                    onClick={() => changeExpansion(true)}
                  >
                    {m.subject}
                  </button>
                ) : (
                  <>
                    {anchor && (
                      <header>
                        <button
                          type='button'
                          aria-expanded={true}
                          onClick={() => changeExpansion(false)}
                        >
                          Collapse message
                        </button>
                      </header>
                    )}
                    <span>{m.read ? 'read' : 'unread'}</span>
                    <span>{m.subject}</span>
                    <p>{m.text}</p>
                    {badge?.(m)}
                    {actions && (
                      <button
                        type='button'
                        onClick={() => actions?.toggleRead(m)}
                      >
                        toggle
                      </button>
                    )}
                    {actions?.canDelete?.(m) ? (
                      <button type='button' onClick={() => actions.delete(m)}>
                        delete
                      </button>
                    ) : null}
                  </>
                )}
              </article>
            </li>
          );
        })}
      </ul>
    );
  },
}));
vi.mock('@nocobase/app-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/app-client')>()),
  useToaster: () => ({ show: vi.fn() }),
}));
vi.mock('@nocobase/i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? '',
  }),
}));
vi.mock('../../client/components/crm/mail.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/mail.js')
  >()),
  useMailSetup: () => ({
    can: state.can,
    readScope: state.session,
    accounts: [
      {
        id: 'acc-1',
        address: 'mailbox@example.test',
        provider: { type: state.provider, name: 'gmail' },
      },
    ],
    providers: [
      { name: 'gmail', capabilities: { moveMessage: state.movable } },
    ],
    senders: [],
    loading: false,
  }),
  useMailComposer: () => ({
    available: true,
    compose: () => undefined,
    composer: null,
  }),
  useRecordMessages: () => ({
    data: [
      {
        key: 'acc-1:c1',
        latest: state.anchor ?? message,
        messageIds: state.includeOlder
          ? [message.id, older.id]
          : [(state.anchor ?? message).id],
        count: 1,
        unread: false,
      },
    ],
    isLoading: false,
    error: null,
  }),
  useMailSent: () => () => undefined,
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmScopeKey: () => ['crm', 'rep', 'de'],
  useCrmText: () => ({ text: (key: string) => key }),
  useMetadata: () => ({ data: { settings: { timeZone: 'UTC' } } }),
}));

const { RecordMailPanel } =
  await import('../../client/components/crm/record-mail.js');

beforeEach(() => {
  state.movable = true;
  state.provider = 'gmail';
  state.session = 'session-1';
  state.can = true;
  state.includeOlder = false;
  state.collapseAnchor = false;
  state.changeAnchorExpansion.mockReset();
  state.anchor = undefined;
  state.pages.mockReset().mockResolvedValue({ items: [message] });
  state.detail.mockReset();
  state.identities.mockReset().mockResolvedValue([
    { id: 'alias-1', accountId: 'acc-1', address: 'active-alias@example.test' },
    { id: 'foreign', accountId: 'other', address: 'different-mailbox@example.test' },
  ]);
  state.updateMessage.mockReset();
  state.deleteMessage.mockReset();
  state.updateMessage.mockImplementation(async (input: { read?: boolean }) => ({
    ...message,
    read: input.read ?? message.read,
  }));
  state.deleteMessage.mockResolvedValue(undefined);
});
afterEach(cleanup);

function show() {
  const client = new QueryClient();
  const view = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RecordMailPanel
          target={{ addresses: ['a@x.example', 'b@x.example'] }}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const rendered = render(view());
  return () => rendered.rerender(view());
}

const recordPath = '/companies/company-1/mail';
const mailRoutes = ['/mail', recordPath].map(
  (path): AppClientRegisteredRoute => ({
    path,
    name: path,
    id: path,
    packageName: 'test',
    auth: 'required',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
  }),
);

function Post() {
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  const origin: unknown = state;
  const source = (
    origin as
      { crmMailOrigin?: { accountId: string; messageId: string } } | undefined
  )?.crmMailOrigin;
  return (
    <>
      <button type='button' onClick={() => void navigate(-1)}>Browser Back</button>
      <output aria-label='Post URL'>{`${pathname}${search}${hash}`}</output>
      <output aria-label='Post state'>{JSON.stringify(origin)}</output>
      <Link
        to={`${recordPath}?scope=mine#mail`}
        state={{
          crmMailReturn: {
            accountId: source?.accountId,
            messageId: source?.messageId,
          },
        }}
      >
        Return to CRM
      </Link>
    </>
  );
}

function showNavigation(
  returnSelection?: { accountId: string; messageId: string },
  denied = new Set<string>(),
) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[
          {
            pathname: recordPath,
            search: '?scope=mine&q=a%40x.example&subject=Quote',
            hash: '#mail',
            state: { crmMailReturn: returnSelection },
          },
        ]}
      >
        <RouteTreeProvider
          routes={mailRoutes}
          access={{ denied, loading: false }}
        >
          <Routes>
            <Route
              path={recordPath}
              element={
                <RecordMailPanel
                  target={{ addresses: ['a@x.example'] }}
                  record={{ entity: 'companies', id: 'company-1' }}
                />
              }
            />
            <Route path='/mail' element={<Post />} />
          </Routes>
        </RouteTreeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('opens the confirmed mail in Post with opaque IDs and restores the exact conversation on return', async () => {
  const user = userEvent.setup();
  showNavigation();
  expect(screen.queryByRole('link', { name: 'mail.openInMailbox' })).toBeNull();
  await user.click(screen.getByRole('button', { name: /Quote/ }));
  await user.click(
    await screen.findByRole('link', { name: 'mail.openInMailbox' }),
  );
  expect(screen.getByLabelText('Post URL')).toHaveTextContent(/^\/mail$/u);
  expect(
    JSON.parse(screen.getByLabelText('Post state').textContent ?? ''),
  ).toEqual({
    crmMailOrigin: {
      pathname: recordPath,
      search: '?scope=mine',
      hash: '#mail',
      accountId: message.accountId,
      messageId: message.id,
    },
  });
  await user.click(screen.getByRole('link', { name: 'Return to CRM' }));
  expect(screen.getByRole('button', { name: /Quote/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(
    await screen.findByRole('link', { name: 'mail.openInMailbox' }),
  ).toBeVisible();
});

it('restores the older exact message and its keyboard focus on browser Back', async () => {
  state.includeOlder = true;
  state.pages.mockResolvedValue({ items: [older, message] });
  const user = userEvent.setup();
  showNavigation();
  await user.click(screen.getByRole('button', { name: /Quote/ }));
  const earlier = await screen.findByRole('article', { name: older.subject });
  await user.click(within(earlier).getByRole('link', { name: 'mail.openInMailbox' }));
  await user.click(screen.getByRole('button', { name: 'Browser Back' }));
  const restored = await screen.findByRole('article', { name: older.subject });
  expect(restored).toHaveAttribute('data-anchor', 'true');
  await waitFor(() => expect(within(restored).getByRole('link', { name: 'mail.openInMailbox' })).toHaveFocus());
});

it('opens an older authorized message in Post and restores it as the conversation anchor', async () => {
  state.includeOlder = true;
  state.pages.mockResolvedValue({ items: [older, message] });
  const user = userEvent.setup();
  showNavigation();
  await user.click(screen.getByRole('button', { name: /Quote/ }));
  const earlier = await screen.findByRole('article', { name: older.subject });
  await user.click(
    within(earlier).getByRole('link', { name: 'mail.openInMailbox' }),
  );
  expect(
    JSON.parse(screen.getByLabelText('Post state').textContent ?? ''),
  ).toMatchObject({
    crmMailOrigin: { accountId: older.accountId, messageId: older.id },
  });
  await user.click(screen.getByRole('link', { name: 'Return to CRM' }));
  expect(
    await screen.findByRole('article', { name: older.subject }),
  ).toHaveAttribute('data-anchor', 'true');
});

it('reveals the restored older message once and lets the user collapse it again', async () => {
  state.includeOlder = true;
  state.collapseAnchor = true;
  state.pages.mockResolvedValue({ items: [older, message] });
  const user = userEvent.setup();
  showNavigation({ accountId: older.accountId, messageId: older.id });
  const restored = await screen.findByRole('article', { name: older.subject });
  expect(await within(restored).findByText(older.text)).toBeVisible();
  expect(state.changeAnchorExpansion).toHaveBeenCalledExactlyOnceWith(true);

  await user.click(
    within(restored).getByRole('button', { name: 'Collapse message' }),
  );
  expect(
    within(restored).getByRole('button', { name: older.subject }),
  ).toHaveAttribute('aria-expanded', 'false');
  expect(within(restored).queryByText(older.text)).toBeNull();
  expect(state.changeAnchorExpansion.mock.calls).toEqual([[true], [false]]);
});

function DrawerLocation() {
  const { pathname, search, hash } = useLocation();
  return <output aria-label='Drawer URL'>{pathname + search + hash}</output>;
}

it('opens an exact older message inside the CRM drawer and discards it when access is withdrawn', async () => {
  state.includeOlder = true;
  state.pages.mockResolvedValue({ items: [older, message] });
  const user = userEvent.setup();
  const client = new QueryClient();
  const drawerURL = '/mail?work=inbox&open=companies%2Fcompany-1#keep';
  const drawer = { inDrawer: true, open: vi.fn(), close: vi.fn() };
  const view = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[drawerURL]}>
        <RouteTreeProvider routes={mailRoutes}>
          <DrawerLocation />
          <RecordDrawerContext.Provider value={drawer}>
            <RecordMailPanel
              target={{ addresses: ['a@x.example'] }}
              record={{ entity: 'companies', id: 'company-1' }}
            />
          </RecordDrawerContext.Provider>
        </RouteTreeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(view());
  const location = screen.getByLabelText('Drawer URL');
  const thread = screen.getByRole('button', { name: /Quote/ });
  await user.click(thread);
  const olderArticle = await screen.findByRole('article', {
    name: older.subject,
  });
  const open = within(olderArticle).getByRole('button', {
    name: 'mail.openInMailbox',
  });
  await user.click(open);
  const dialog = await screen.findByRole('dialog', {
    name: 'mail.openInMailbox',
  });
  expect(within(dialog).getAllByRole('article')).toHaveLength(1);
  const original = within(dialog).getByRole('article', { name: older.subject });
  expect(original).toHaveAttribute('data-anchor', 'true');
  expect(within(original).getByText(older.text)).toBeVisible();
  expect(within(dialog).queryByText(message.text)).toBeNull();
  expect(location).toHaveTextContent(drawerURL);

  await user.keyboard('{Escape}');
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(thread).toHaveAttribute('aria-expanded', 'true');
  expect(open).toBeVisible();
  expect(location).toHaveTextContent(drawerURL);
  expect(drawer.close).not.toHaveBeenCalled();

  await user.click(open);
  expect(
    await screen.findByRole('dialog', { name: 'mail.openInMailbox' }),
  ).toBeVisible();
  state.can = false;
  rerender(view());
  expect(
    screen.queryByRole('dialog', { name: 'mail.openInMailbox' }),
  ).toBeNull();
  expect(screen.queryByText(older.text)).toBeNull();
  expect(screen.queryByText(message.text)).toBeNull();
  expect(location).toHaveTextContent(drawerURL);
  expect(state.pages).toHaveBeenCalledTimes(1);
  expect(state.detail).not.toHaveBeenCalled();
  expect(state.updateMessage).not.toHaveBeenCalled();
  expect(drawer.open).not.toHaveBeenCalled();
  expect(drawer.close).not.toHaveBeenCalled();
});

it('reads an authorized return anchor directly when it is off the first conversation page', async () => {
  state.includeOlder = true;
  state.detail.mockResolvedValue(older);
  showNavigation({ accountId: older.accountId, messageId: older.id });
  expect(
    await screen.findByRole('article', { name: older.subject }),
  ).toHaveAttribute('data-anchor', 'true');
  expect(state.detail).toHaveBeenCalledExactlyOnceWith(
    older.accountId,
    older.id,
  );
});

it.each([
  { accountId: 'other', messageId: message.id },
  { accountId: message.accountId, messageId: 'different-message' },
])(
  'does not open a returned message unmatched by this record: $accountId/$messageId',
  (selection) => {
    showNavigation(selection);
    expect(screen.getByRole('button', { name: /Quote/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(
      screen.queryByRole('link', { name: 'mail.openInMailbox' }),
    ).toBeNull();
    expect(state.pages).not.toHaveBeenCalled();
  },
);

it('withholds the Post link when the route is denied', async () => {
  const user = userEvent.setup();
  showNavigation(undefined, new Set(['test:/mail:/mail']));
  await user.click(screen.getByRole('button', { name: /Quote/ }));
  expect(await screen.findByRole('button', { name: 'toggle' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'mail.openInMailbox' })).toBeNull();
  expect(screen.queryByRole('link', { name: /a@x.example/ })).toBeNull();
});

describe("a record's Mail tab, on a message", () => {
  it('loads the next page once and ignores overlaps, unrelated mail and looping cursors', async () => {
    state.pages
      .mockResolvedValueOnce({ items: [message], nextCursor: 'two' })
      .mockResolvedValueOnce({
        items: [
          message,
          {
            ...message,
            id: 'm2',
            subject: 'Valid alias reply',
            from: { address: 'active-alias@example.test' },
            to: [{ address: 'a@x.example' }],
            read: false,
          },
          {
            ...message,
            id: 'same-topic',
            subject: 'Other record contact',
            from: { address: 'b@x.example' },
          },
          {
            ...message,
            id: 'multi',
            subject: 'Recipient group',
            to: [...message.to, { address: 'b@x.example' }],
          },
          {
            ...message,
            id: 'no-mailbox',
            subject: 'Other recipient',
            to: [{ address: 'different-mailbox@example.test' }],
          },
          { ...message, id: 'm3', accountId: 'other' },
          { ...message, id: 'm4', conversationId: 'other' },
        ],
        nextCursor: 'two',
      });
    show();
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    await userEvent.click(await screen.findByText('more'));
    expect(await screen.findByText('unread')).toBeTruthy();
    expect(screen.getByText('Valid alias reply')).toBeVisible();
    expect(
      screen.queryByText(
        /Other record contact|Recipient group|Other recipient/,
      ),
    ).toBeNull();
    expect(screen.getAllByText('read')).toHaveLength(1);
    expect(screen.queryByText('more')).toBeNull();
    expect(state.pages).toHaveBeenLastCalledWith('acc-1', 'c1', {
      pageSize: 50,
      pageToken: 'two',
    });
    expect(state.pages).toHaveBeenCalledTimes(2);
  });
  it('opens a message addressed to a group by its exact id without expanding the provider thread', async () => {
    state.anchor = {
      ...message,
      to: [...message.to, { address: 'b@x.example' }],
    };
    state.detail.mockResolvedValue({
      ...state.anchor,
      subject: 'Exact group message body',
    });
    show();
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    expect(await screen.findByText('Exact group message body')).toBeVisible();
    expect(state.detail).toHaveBeenCalledExactlyOnceWith('acc-1', 'm1');
    expect(state.pages).not.toHaveBeenCalled();
  });
  it('discards a late conversation page when a new login and a grant change reuse the same keys', async () => {
    const late = Promise.withResolvers<{ items: (typeof message)[] }>();
    state.pages
      .mockResolvedValueOnce({ items: [message], nextCursor: 'two' })
      .mockReturnValueOnce(late.promise)
      .mockResolvedValue({
        items: [{ ...message, subject: 'Current login body' }],
      });
    const rerender = show();
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    await userEvent.click(await screen.findByText('more'));
    await waitFor(() => expect(state.pages).toHaveBeenCalledTimes(2));

    state.can = false;
    rerender();
    expect(screen.queryByRole('button', { name: /Quote/u })).toBeNull();
    state.session = 'session-2';
    state.can = true;
    rerender();
    expect(screen.getByRole('button', { name: /Quote/u })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    expect(await screen.findByText('Current login body')).toBeVisible();
    await act(async () =>
      late.resolve({ items: [{ ...message, subject: 'Late revoked body' }] }),
    );
    expect(screen.queryByText('Late revoked body')).toBeNull();
    expect(screen.getByText('Current login body')).toBeVisible();
  });
  it('keeps office Gmail read only when a second mailbox permits sending', async () => {
    state.provider = 'office-gmail';
    show();
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    expect(await screen.findByText('read')).toBeTruthy();
    expect(screen.queryByText('toggle')).toBeNull();
    expect(screen.queryByText('delete')).toBeNull();
  });
  it('marks it unread at once, from what the API returns', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    expect(await screen.findByText('read')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(state.updateMessage).toHaveBeenCalledWith({
      accountId: 'acc-1',
      messageId: 'm1',
      read: false,
    });
    expect(await screen.findByText('unread')).toBeTruthy();
  });

  it('moves it to the trash, never deleting it outright', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'delete' }),
    );
    expect(state.deleteMessage).toHaveBeenCalledWith('acc-1', 'm1', false);
    await waitFor(() => expect(screen.queryByText('read')).toBeNull());
  });

  it('offers no delete where the provider cannot move messages', async () => {
    state.movable = false;
    show();
    await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
    expect(await screen.findByText('read')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'delete' })).toBeNull();
  });
});

it('discards the prior conversation after a provider change reuses the same account and message IDs', async () => {
  const pending = Promise.withResolvers<{ items: (typeof message)[] }>();
  state.pages
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ items: [{ ...message, subject: 'Current provider body' }] });
  const rerender = show();
  await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
  await waitFor(() => expect(state.pages).toHaveBeenCalledOnce());
  state.provider = 'office-gmail';
  rerender();
  expect(screen.getByRole('button', { name: /Quote/u })).toHaveAttribute('aria-expanded', 'false');
  await act(async () => pending.resolve({ items: [{ ...message, subject: 'Late previous provider body' }] }));
  expect(screen.queryByText('Late previous provider body')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
  expect(await screen.findByText('Current provider body')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'toggle' })).toBeNull();
});

it('refuses to show a cached CRM correspondence after its alias changes during a provider read', async () => {
  const pending = Promise.withResolvers<{ items: (typeof message)[]; nextCursor: string }>();
  state.pages
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ items: [message] });
  show();
  await userEvent.click(screen.getByRole('button', { name: /Quote/u }));
  await waitFor(() => expect(state.pages).toHaveBeenCalledOnce());
  state.identities.mockResolvedValue([
    { id: 'alias-1', accountId: 'acc-1', address: 'changed@example.test' },
    { id: 'foreign', accountId: 'other', address: 'active-alias@example.test' },
  ]);
  await act(async () => pending.resolve({
    items: [{ ...message, subject: 'Outdated alias message' }],
    nextCursor: 'another-page',
  }));
  expect(await screen.findByRole('alert')).toHaveTextContent('mail.loadFailed');
  expect(screen.queryByText('Outdated alias message')).toBeNull();
  expect(screen.queryByText('more')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'globalSearch.retry' }));
  expect(await screen.findByText('Newest quote body')).toBeVisible();
});
