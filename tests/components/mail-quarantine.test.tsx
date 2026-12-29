import {
  ClientApplicationContext,
  type ClientApplication,
  useService,
} from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  MailExtensions,
  mailClientToken,
  mailExtensionsToken,
  type MailMessage,
} from '@nocobase/app-plugin-mail/client';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { MailQuarantineAside } from '../../client/components/crm/mail-quarantine.js';
import { MailSessionClient } from '../../client/components/crm/mail-session-scope.js';
import type { MailQuarantineResult } from '../../server/providers/crm/mail-quarantine-contract.js';

const state = vi.hoisted(() => ({ api: vi.fn(), can: true, revision: 1 }));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useCan: () => ({ can: state.can }),
  useAuthorizationRevision: () => state.revision,
}));
vi.mock('@nocobase/i18n/client', async (original) => ({
  ...(await original<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    i18n: { language: 'de-DE' },
    t: (_key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue,
  }),
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmApi: () => state.api,
}));
afterEach(cleanup);

it('R18 UI · shows the native aside, requires an explicit confirmation, and discards old-session or revoked previews', async () => {
  let login = 'one';
  const listeners = new Set<() => void>();
  const auth = {
    useSession: {
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get: () => ({
        data: { user: { id: 'same-reader' }, session: { id: login } },
      }),
    },
  };
  const registry = new MailExtensions();
  registry.slots.messageAside.add({
    name: 'pre-existing',
    component: () => <p>Extra Mail-Info</p>,
  });
  const mail = {};
  const services = {
    has(token: unknown) {
      return [
        authenticationClientToken,
        mailClientToken,
        mailExtensionsToken,
      ].some((candidate) => candidate === token);
    },
    resolve(token: unknown) {
      if (token === authenticationClientToken) return auth;
      if (token === mailClientToken) return mail;
      if (token === mailExtensionsToken) return registry;
      throw new Error('Unexpected fixture service');
    },
    resolveIfCreated(token: unknown) {
      return this.has(token) ? this.resolve(token) : undefined;
    },
  };
  const message = { id: 'id-1', accountId: 'expected' } as MailMessage;
  const aside = {
    name: 'office-mail-quarantine',
    component: MailQuarantineAside,
  };
  function MessageAsideFixture() {
    const extensions = useService(mailExtensionsToken);
    return extensions.slots.messageAside
      .list()
      .map(({ component: Component, name }) => (
        <Component key={name} message={message} addresses={[]} />
      ));
  }
  const view = () => (
    <ClientApplicationContext.Provider
      value={{ services } as unknown as ClientApplication}
    >
      <MailSessionClient messageAside={aside}>
        <MessageAsideFixture />
      </MailSessionClient>
    </ClientApplicationContext.Provider>
  );
  const stale = Promise.withResolvers<{ data: MailQuarantineResult }>();
  const show = Promise.withResolvers<{ data: MailQuarantineResult }>();
  const denied = Promise.withResolvers<{ data: MailQuarantineResult }>();
  const preview = (subject: string) => ({
    data: {
      status: 'ready',
      action: 'quarantine',
      ticket: 'ticket-for-synthetic-message',
      mailbox: 'reader@example.test',
      sender: 'sender@example.test',
      recipient: 'alias@example.test',
      subject,
      fromFolder: 'Inbox',
      toFolder: 'AI Office Quarantine',
    } as const,
  });
  state.api
    .mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(show.promise)
    .mockResolvedValueOnce({ data: { status: 'quarantined' } })
    .mockResolvedValueOnce({
      data: {
        ...preview('Quarantined subject').data,
        action: 'restore',
        ticket: 'restore-ticket',
        fromFolder: 'AI Office Quarantine',
        toFolder: 'Inbox',
      },
    })
    .mockResolvedValueOnce({ data: { status: 'restored' } })
    .mockReturnValueOnce(denied.promise);
  const rendered = render(view());
  expect(screen.getByText('Extra Mail-Info')).toBeVisible();
  expect(registry.slots.messageAside.list().map(({ name }) => name)).toEqual([
    'pre-existing',
  ]);
  expect(state.api).not.toHaveBeenCalled();
  const user = userEvent.setup();
  const open = () =>
    user.click(screen.getByRole('button', { name: 'Spam-Quarantäne prüfen' }));
  await open();
  act(() => {
    login = 'two';
    for (const listener of listeners) listener();
  });
  await act(async () => stale.resolve(preview('Inactive session subject')));
  expect(screen.queryByText('Inactive session subject')).toBeNull();

  await open();
  await act(async () => show.resolve(preview('Active session subject')));
  expect(screen.getByText('Active session subject')).toBeVisible();
  expect(screen.getByText('AI Office Quarantine')).toBeVisible();
  expect(state.api.mock.calls.map(([, , input]) => input.action)).toEqual([
    'preview',
    'preview',
  ]);
  await user.click(
    screen.getByRole('button', {
      name: 'Diese Nachricht in Quarantäne verschieben',
    }),
  );
  expect(state.api).toHaveBeenLastCalledWith(
    'officeMail/quarantine',
    'POST',
    {
      accountId: 'expected',
      messageId: 'id-1',
      action: 'quarantine',
      ticket: 'ticket-for-synthetic-message',
    },
    undefined,
    expect.any(AbortSignal),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Die Nachricht liegt in',
  );

  await open();
  const restore = await screen.findByRole('button', {
    name: 'In den ursprünglichen Ordner zurücklegen',
  });
  expect(
    screen.queryByRole('button', { name: 'Als Ausnahme behalten' }),
  ).toBeNull();
  expect(screen.getByText('Inbox')).toBeVisible();
  expect(state.api.mock.lastCall?.[2].action).toBe('preview');
  await user.click(restore);
  expect(state.api.mock.lastCall?.[2]).toEqual({
    accountId: 'expected',
    messageId: 'id-1',
    action: 'restore',
    ticket: 'restore-ticket',
  });
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Die Nachricht liegt wieder im ursprünglichen Ordner.',
  );

  await open();
  state.can = false;
  state.revision += 1;
  rendered.rerender(view());
  await act(async () => denied.resolve(preview('Revoked subject')));
  expect(screen.queryByText('Revoked subject')).toBeNull();
  expect(screen.queryByRole('button', { name: /Spam-Quarantäne/ })).toBeNull();
});
