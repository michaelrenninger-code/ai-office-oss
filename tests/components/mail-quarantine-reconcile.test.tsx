import type { MailMessage } from '@nocobase/app-plugin-mail/client';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { MailQuarantineAside } from '../../client/components/crm/mail-quarantine.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/crm/api.js', () => ({ useCrmApi: () => api }));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => 'new-session',
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useCan: () => ({ can: true }),
  useAuthorizationRevision: () => 1,
}));
vi.mock('@nocobase/i18n/client', async (original) => ({
  ...(await original<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    i18n: { language: 'de-DE' },
    t: (_key: string, values: { defaultValue: string }) => values.defaultValue,
  }),
}));
afterEach(() => {
  cleanup();
  api.mockReset();
});

it('R20 UI · offers an explicit read-only check and keeps an unproven move visibly blocked', async () => {
  api
    .mockResolvedValueOnce({ data: { status: 'pending' } })
    .mockResolvedValueOnce({ data: { status: 'pending' } })
    .mockRejectedValueOnce(new Error('Synthetic read failure'))
    .mockResolvedValueOnce({ data: { status: 'quarantined' } });
  render(
    <MailQuarantineAside
      message={{ id: 'm', accountId: 'box' } as MailMessage}
      addresses={[]}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    screen.getByRole('button', { name: 'Spam-Quarantäne prüfen' }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'bleibt gesperrt',
  );
  expect(api).toHaveBeenCalledTimes(1);

  const check = () =>
    user.click(
      screen.getByRole('button', {
        name: 'Quarantänestatus abgleichen',
      }),
    );
  await check();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'bleibt gesperrt',
  );
  expect(
    screen.queryByRole('button', {
      name: 'Diese Nachricht in Quarantäne verschieben',
    }),
  ).toBeNull();
  expect(
    screen.queryByRole('button', {
      name: 'In den ursprünglichen Ordner zurücklegen',
    }),
  ).toBeNull();
  await check();
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('bleibt gesperrt');
  await check();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Die Nachricht liegt in',
  );
  expect(api.mock.calls.map(([, , request]) => request)).toEqual([
    { accountId: 'box', messageId: 'm', action: 'preview' },
    { accountId: 'box', messageId: 'm', action: 'reconcile' },
    { accountId: 'box', messageId: 'm', action: 'reconcile' },
    { accountId: 'box', messageId: 'm', action: 'reconcile' },
  ]);
});

it('checks a lost confirmation without replaying it and scopes the receipt to the active mailbox', async () => {
  const view = (accountId: string) => (
    <MailQuarantineAside
      message={{ id: 'm', accountId } as MailMessage}
      addresses={[]}
    />
  );
  let resolveOldCheck!: (value: { data: { status: string } }) => void;
  const oldCheck = new Promise<{ data: { status: string } }>((resolve) => {
    resolveOldCheck = resolve;
  });
  api
    .mockResolvedValueOnce({
      data: {
        status: 'ready',
        action: 'quarantine',
        ticket: 'synthetic-ticket',
        mailbox: 'box@example.test',
        sender: 'sender@example.test',
        recipient: 'box@example.test',
        subject: 'Synthetic message',
        fromFolder: 'Inbox',
        toFolder: 'AI Office Quarantine',
      },
    })
    .mockRejectedValueOnce(new Error('Synthetic loss of the HTTP response'))
    .mockReturnValueOnce(oldCheck)
    .mockResolvedValueOnce({ data: { status: 'notRecorded' } })
    .mockResolvedValueOnce({ data: { status: 'quarantined' } });

  const user = userEvent.setup();
  const rendered = render(view('box'));
  const checkButton = () =>
    screen.getByRole('button', { name: 'Quarantänestatus abgleichen' });
  await user.click(
    screen.getByRole('button', { name: 'Spam-Quarantäne prüfen' }),
  );
  await user.click(
    await screen.findByRole('button', {
      name: 'Diese Nachricht in Quarantäne verschieben',
    }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Das Ergebnis der Bestätigung ist unklar',
  );
  expect(
    screen.queryByRole('button', { name: 'Spam-Quarantäne prüfen' }),
  ).toBeNull();

  await user.click(checkButton());
  const oldSignal = api.mock.lastCall?.[4] as AbortSignal;
  rendered.rerender(view('other'));
  expect(oldSignal.aborted).toBe(true);
  await act(async () => resolveOldCheck({ data: { status: 'quarantined' } }));
  expect(screen.queryByText(/Die Nachricht liegt/)).toBeNull();

  await user.click(checkButton());
  expect(await screen.findByRole('status')).toHaveTextContent(
    'keine Quarantäneaktion verzeichnet',
  );

  rendered.rerender(view('box'));
  await user.click(checkButton());
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Die Nachricht liegt in',
  );
  expect(api.mock.calls.map(([, , request]) => request)).toEqual([
    { accountId: 'box', messageId: 'm', action: 'preview' },
    {
      accountId: 'box',
      messageId: 'm',
      action: 'quarantine',
      ticket: 'synthetic-ticket',
    },
    { accountId: 'box', messageId: 'm', action: 'reconcile' },
    { accountId: 'other', messageId: 'm', action: 'reconcile' },
    { accountId: 'box', messageId: 'm', action: 'reconcile' },
  ]);
});
