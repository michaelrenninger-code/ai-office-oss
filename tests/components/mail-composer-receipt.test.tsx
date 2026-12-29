import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { useMailComposer } from '../../client/components/crm/mail.js';

const state = vi.hoisted(() => ({
  user: 'a',
  allowed: true,
  show: vi.fn(),
  latest: vi.fn(async () => ({ items: [{ id: 'wrong' }] })),
}));
vi.mock('@nocobase/app-client', async (original) => {
  const auth = {
    useSession: {
      subscribe: () => () => {},
      get: () => ({
        data: {
          user: { id: state.user },
          session: { id: 'login:' + state.user },
        },
      }),
    },
  };
  return {
    ...(await original<typeof import('@nocobase/app-client')>()),
    useService: () => auth,
    useToaster: () => ({ show: state.show }),
  };
});
vi.mock('@nocobase/i18n/client', () => ({
  useTranslation: () => ({ i18n: { language: 'de' }, t: (key: string) => key }),
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useAuthorizationRevision: () => 1,
  useCan: () => ({ can: state.allowed }),
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmScopeKey: () => ['crm', state.user, 'de'],
  useCrmText: () => ({ text: (key: string) => key }),
  toText: String,
}));
vi.mock('@nocobase/app-plugin-mail/client/components', () => ({
  EMPTY_MAIL_COMPOSER: {},
  MailWorkspaceComposer: () => null,
}));
vi.mock('@nocobase/app-plugin-mail/client', () => ({
  mailClientToken: Symbol('mail fixture'),
  useMailClient: () => ({
    listAccounts: async () =>
      ['smtp', 'office-gmail'].map((type) => ({
        id: state.user + '-' + type,
        status: 'active',
        provider: { type, name: type },
      })),
    listProviders: async () =>
      ['smtp', 'office-gmail'].map((type) => ({
        type,
        name: type,
        capabilities: { send: true },
      })),
    listSubmissionsPage: state.latest,
  }),
}));
it('binds completion to the returned operation and closes a stale composer on user or access change', async () => {
  const client = new QueryClient();
  const { result, rerender } = renderHook(() => useMailComposer(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.available).toBe(true));
  const sent = vi.fn();
  const open = () => act(() => result.current.compose({}, sent));
  const props = () =>
    (
      (result.current.composer as ReactElement<{ children: ReactElement }>)
        .props.children as ReactElement<{
        request: { accountId: string };
        accounts: unknown[];
        onComplete: (...args: unknown[]) => void;
      }>
    ).props;
  open();
  expect(props().accounts).toHaveLength(1);
  const receipt = { id: 'right', accountId: 'a-smtp', status: 'accepted' };
  const complete = (submissions: unknown[]) =>
    act(() =>
      props().onComplete('accepted', [], undefined, {
        kind: 'normal',
        input: { accountId: 'a-smtp' },
        submissions,
      }),
    );
  complete([receipt]);
  await waitFor(() => expect(sent).toHaveBeenCalledWith(receipt));
  expect(state.latest).not.toHaveBeenCalled();
  for (const wrong of [
    [],
    [receipt, receipt],
    [{ ...receipt, accountId: 'b-smtp' }],
    [{ ...receipt, status: 'failed' }],
  ]) {
    open();
    complete(wrong);
  }
  expect(sent).toHaveBeenCalledTimes(1);
  open();
  const old = props().onComplete;
  state.user = 'b';
  rerender();
  expect(result.current.composer).toBeNull();
  await waitFor(() => expect(result.current.available).toBe(true));
  open();
  expect(props().request.accountId).toBe('b-smtp');
  act(() =>
    old('accepted', [], undefined, {
      kind: 'normal',
      input: { accountId: 'a-smtp' },
      submissions: [receipt],
    }),
  );
  expect(sent).toHaveBeenCalledTimes(1);
  expect(props().request.accountId).toBe('b-smtp');
  state.allowed = false;
  rerender();
  expect(result.current.available).toBe(false);
  expect(result.current.composer).toBeNull();
  state.allowed = true;
  rerender();
  expect(result.current.composer).toBeNull();
});

it('returns from a closed record draft to its opener without taking focus from a different control', async () => {
  const client = new QueryClient();
  const { result } = renderHook(() => useMailComposer(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.available).toBe(true));
  const opener = document.createElement('button');
  const other = document.createElement('button');
  document.body.append(opener, other);
  try {
    function open() {
      opener.focus();
      act(() => result.current.compose({}));
    }
    function close() {
      const wrapper = result.current.composer as ReactElement<{
        children: ReactElement<{ onClose: () => void }>;
      }>;
      act(() => wrapper.props.children.props.onClose());
    }
    open();
    opener.blur();
    close();
    expect(opener).toHaveFocus();

    open();
    other.focus();
    close();
    expect(other).toHaveFocus();
  } finally {
    opener.remove();
    other.remove();
  }
});
