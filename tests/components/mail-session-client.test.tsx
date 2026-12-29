import {
  ClientApplicationContext,
  type ClientApplication,
} from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  mailClientToken,
  prepareMailReply,
  type MailClient,
  type MailMessage,
} from '@nocobase/app-plugin-mail/client';
import type { MailWorkspaceComposerProps } from '@nocobase/app-plugin-mail/client/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { useMailComposer } from '../../client/components/crm/mail.js';
import { guardMailSession } from '../../client/components/crm/mail-session-client.js';

const state = vi.hoisted(() => ({ composer: vi.fn(), toast: vi.fn() }));
vi.mock('@nocobase/app-client', async (original) => ({
  ...(await original<typeof import('@nocobase/app-client')>()),
  useToaster: () => ({ show: state.toast }),
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useAuthorizationRevision: () => 1,
  useCan: () => ({ can: true }),
}));
vi.mock('@nocobase/i18n/client', async (original) => ({
  ...(await original<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, opts?: { defaultValue?: string }) =>
      opts?.defaultValue ?? key,
  }),
}));
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmText: () => ({ text: (key: string) => key }),
}));
vi.mock('@nocobase/app-plugin-mail/client/components', async (original) => ({
  ...(await original<
    typeof import('@nocobase/app-plugin-mail/client/components')
  >()),
  MailWorkspaceComposer: (props: MailWorkspaceComposerProps) => {
    state.composer(props);
    return <p>{props.request.value.subject}</p>;
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const inline: MailMessage = {
  accountId: 'original-mailbox',
  id: 'm1',
  subject: 'Source',
  from: { address: 'partner@example.invalid' },
  to: [],
  replyTo: [{ address: 'reply-address@example.invalid' }],
  html: '<p>Source <img src="cid:picture"></p>',
  text: 'Source',
  contentStatus: 'complete',
  attachments: [
    {
      id: 'inline',
      messageId: 'm1',
      fileName: 'inline.png',
      contentType: 'image/png',
      inline: true,
      contentId: 'picture',
    },
    {
      id: 'regular',
      messageId: 'm1',
      fileName: 'regular.txt',
      contentType: 'text/plain',
      inline: false,
    },
  ],
} as MailMessage;

it('stops native reply attachment copying when the authenticated session changes during download', async () => {
  let current = true;
  const downloaded = Promise.withResolvers<ReadableStream<Uint8Array>>();
  const mail = {
    downloadAttachment: vi.fn(() => downloaded.promise),
    uploadAttachment: vi.fn(),
  };
  const draft = prepareMailReply(
    guardMailSession(mail as unknown as MailClient, () => current),
    inline,
  );
  expect(mail.downloadAttachment).toHaveBeenCalledExactlyOnceWith(
    'original-mailbox',
    'm1',
    'inline',
  );
  current = false;
  downloaded.resolve(new Response('old session bytes').body!);
  await expect(draft).rejects.toMatchObject({ name: 'AbortError' });
  expect(mail.uploadAttachment).not.toHaveBeenCalled();
});

it('preserves Reply-To and copies only a referenced image from the bound original', async () => {
  const mail = {
    retryMessageContent: vi.fn(),
    downloadAttachment: vi.fn(
      async () => new Response('synthetic image').body!,
    ),
    uploadAttachment: vi.fn(async (file: File) => ({
      id: 'owned-upload',
      fileName: file.name,
      size: file.size,
      contentType: file.type,
    })),
  };
  const scoped = guardMailSession(mail as unknown as MailClient, () => true);
  const draft = await prepareMailReply(scoped, inline);
  expect(draft).toMatchObject({
    accountId: inline.accountId,
    value: { relatedMessageId: inline.id, to: 'reply-address@example.invalid' },
    uploads: [{ id: 'owned-upload', fileName: 'inline.png' }],
    attachments: [],
  });
  expect(mail.downloadAttachment).toHaveBeenCalledExactlyOnceWith(
    inline.accountId,
    inline.id,
    'inline',
  );
  expect(mail.uploadAttachment).toHaveBeenCalledTimes(1);

  mail.retryMessageContent.mockResolvedValue({
    ...inline,
    accountId: 'other-mailbox',
  });
  await expect(
    prepareMailReply(scoped, { ...inline, contentStatus: 'deferred' }),
  ).rejects.toThrow('Mail source changed');
  expect(mail.uploadAttachment).toHaveBeenCalledTimes(1);
});

it('keeps the record composer request stable and ignores a late completion from the old mailbox', async () => {
  const auth = {
    useSession: {
      subscribe: () => () => {},
      get: () => ({
        data: { user: { id: 'owner' }, session: { id: 'active-session' } },
      }),
    },
  };
  let providerRuntime = 'fixture';
  let identityCheck: (() => void) | undefined;
  const mail = {
    listAccounts: async () =>
      ['personal', 'shared'].map((id) => ({
        id,
        status: 'active',
        provider: { type: 'fixture', name: providerRuntime },
      })),
    listIdentities: async () => {
      identityCheck?.();
      return [
        {
          accountId: 'personal',
          id: 'alternate',
          address: 'reply-alias@example.test',
          isPrimary: false,
          canSend: true,
        },
      ];
    },
    listProviders: async () => [
      { type: 'fixture', name: providerRuntime, capabilities: { send: true } },
    ],
  };
  const services = {
    resolve(token: unknown) {
      if (token === authenticationClientToken) return auth;
      if (token === mailClientToken) return mail;
      throw new Error('Unexpected fixture service');
    },
    has(token: unknown) {
      return token === authenticationClientToken || token === mailClientToken;
    },
    resolveIfCreated(token: unknown) {
      return this.has(token) ? this.resolve(token) : undefined;
    },
  };
  const onSent = vi.fn();
  function RecordComposer() {
    const { available, compose, composer, reply } = useMailComposer();
    return (
      <>
        <button
          disabled={!available}
          onClick={() =>
            compose({ subject: 'First request' }, onSent, 'personal')
          }
        >
          Open
        </button>
        <button
          disabled={!available}
          onClick={() =>
            compose({ subject: 'Other request' }, onSent, 'personal')
          }
        >
          Replace
        </button>
        <button
          disabled={!available}
          onClick={() =>
            reply(
              {
                ...inline,
                accountId: 'personal',
                to: [{ address: 'reply-alias@example.test' }],
                contentStatus: 'complete',
                html: undefined,
                attachments: [],
              },
              onSent,
              () => true,
            )
          }
        >
          Reply via alias
        </button>
        {composer}
      </>
    );
  }
  const query = new QueryClient();
  render(
    <ClientApplicationContext.Provider
      value={{ services } as unknown as ClientApplication}
    >
      <QueryClientProvider client={query}>
        <RecordComposer />
      </QueryClientProvider>
    </ClientApplicationContext.Provider>,
  );
  const action = userEvent.setup();
  await screen.findByRole('button', { name: 'Open' });
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Open' })).toBeEnabled(),
  );
  await action.click(screen.getByRole('button', { name: 'Open' }));
  const composer = (): MailWorkspaceComposerProps =>
    state.composer.mock.lastCall![0];
  const initial = composer().request;
  act(() => composer().onSelectAccount('shared'));
  expect(composer().request).toBe(initial);
  await action.click(screen.getByRole('button', { name: 'Replace' }));
  expect(composer().request).toBe(initial);
  act(
    () =>
      void composer().onComplete('draft', undefined, undefined, {
        kind: 'draft',
        submissions: [],
        draft: { id: 'old-save', accountId: 'personal' },
      }),
  );
  expect(screen.getByText('First request')).toBeVisible();
  expect(onSent).not.toHaveBeenCalled();
  act(
    () =>
      void composer().onComplete('draft', undefined, undefined, {
        kind: 'draft',
        submissions: [],
        draft: { id: 'new-save', accountId: 'shared' },
      }),
  );
  expect(screen.queryByText('First request')).toBeNull();
  await action.click(screen.getByRole('button', { name: 'Open' }));
  expect(screen.getByText('First request')).toBeVisible();
  const old = composer();
  providerRuntime = 'replacement';
  await act(async () =>
    query.invalidateQueries({ queryKey: ['mail', 'setup'] }),
  );
  await vi.waitFor(() =>
    expect(screen.queryByText('First request')).toBeNull(),
  );
  act(() =>
    old.onComplete('draft', undefined, undefined, {
      kind: 'draft',
      submissions: [],
      draft: { accountId: 'personal', id: 'late' },
    }),
  );
  expect(onSent).not.toHaveBeenCalled();
  const draws = state.composer.mock.calls.length;
  identityCheck = () => {
    providerRuntime = 'changed-during-reply';
  };
  await action.click(screen.getByRole('button', { name: 'Reply via alias' }));
  await vi.waitFor(() =>
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' }),
    ),
  );
  expect(state.composer.mock.calls).toHaveLength(draws);
  identityCheck = undefined;
  providerRuntime = 'replacement';
  await action.click(screen.getByRole('button', { name: 'Reply via alias' }));
  await vi.waitFor(() =>
    expect(composer().request.value.fromAddress).toBe(
      'reply-alias@example.test',
    ),
  );
});

it('allows just one in-flight authorization and never records a receipt after session replacement', async () => {
  const started =
    Promise.withResolvers<
      Awaited<ReturnType<MailClient['startAuthorization']>>
    >();
  const input = {
    type: 'office-gmail',
    name: 'local',
    initialSyncReceivedAfter: '2026-01-01',
  };
  const receipt = {
    state: 'synthetic-state',
    authorizationUrl: 'https://provider.example.invalid/connect',
    expiresAt: '2026-01-01T10:00:00Z',
  };
  const mail = {
    startAuthorization: vi
      .fn()
      .mockReturnValueOnce(started.promise)
      .mockResolvedValue(receipt),
  };
  const record = vi.fn();
  let current = true;
  const guarded = guardMailSession(
    mail as unknown as MailClient,
    () => current,
    record,
  );
  const action = guarded.startAuthorization(input);
  await expect(guarded.startAuthorization(input)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mail.startAuthorization).toHaveBeenCalledTimes(1);
  current = false;
  started.resolve(receipt);
  await expect(action).rejects.toMatchObject({ name: 'AbortError' });
  expect(record).not.toHaveBeenCalled();
  current = true;
  await expect(guarded.startAuthorization(input)).resolves.toEqual(receipt);
  expect(record).toHaveBeenCalledExactlyOnceWith(receipt);
});
