import { ApiClientError } from '@nocobase/app-client';
import { renderWithApp } from '@nocobase/app-testing/client';
import deDE from '../../client/locales/de-DE.js';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MailReview } from '../../client/components/crm/mail-review.js';
const state = vi.hoisted(() => ({
  api: vi.fn(),
  write: vi.fn(),
  refresh: vi.fn(async () => undefined),
  can: true,
  pending: false,
  grantError: undefined as Error | undefined,
  mail: { listAccounts: vi.fn() },
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useAuthorizationRevision: () => 1,
  useCan: () => ({
    can: state.can,
    isPending: state.pending,
    error: state.grantError,
  }),
}));
vi.mock('@nocobase/app-plugin-mail/client', () => ({
  useMailClient: () => state.mail,
}));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => 'synthetic',
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmApi: () => state.api,
  useLiveSessionUserId: () => 'self',
  useRefresh: () => state.refresh,
}));
vi.mock('../../client/pages/settings/office-preference-write.js', () => ({
  usePreferenceWrite: () => state.write,
}));
beforeEach(() => {
  state.api.mockReset();
  state.write.mockReset();
  state.refresh.mockClear();
  state.mail.listAccounts.mockReset();
  state.can = true;
  state.pending = false;
  state.grantError = undefined;
  sessionStorage.clear();
});
afterEach(cleanup);
it('reviews one mailbox on request and keeps a mixed sender out of the proposed blocklist', async () => {
  const user = userEvent.setup();
  const account = {
    id: 'a',
    address: 'own@example.test',
    provider: { type: 'imap-smtp' },
    userId: 'self',
    status: 'active',
  };
  state.mail.listAccounts.mockResolvedValue([
    { ...account, id: 'other-profile', address: 'unselected@example.test' },
    account,
    { ...account, userId: 'other', id: 'b', address: 'other@example.test' },
  ]);
  const row = {
    id: 'one',
    address: 'offer@example.test',
    count: 3,
    sentCount: 0,
    rule: 'address',
    candidates: 3,
    exceptions: 0,
    category: 'advertising',
    confidence: 'medium',
    reasons: ['marketing'],
  };
  state.api
    .mockResolvedValueOnce({
      data: {
        accountId: 'a',
        address: account.address,
        key: 'review',
        incoming: 6,
        sent: 0,
        skipped: 0,
        months: [{ period: '2026-12', incoming: 6, sent: 0 }],
        rows: [
          row,
          {
            ...row,
            id: 'two',
            address: 'mixed@example.test',
            rule: 'message',
            exceptions: 1,
            category: 'unclear',
          },
        ],
      },
    })
    .mockResolvedValueOnce({
      data: {
        accountId: 'a',
        address: account.address,
        key: 'review',
        incoming: 3,
        sent: 1,
        skipped: 0,
        months: [],
        selection: { one: 'spam' },
        rows: [
          {
            ...row,
            sentCount: 1,
            rule: 'none',
            category: 'legitimate',
            candidates: 0,
            exceptions: 3,
            reasons: ['sent'],
          },
        ],
      },
    });
  state.write.mockResolvedValue({ one: 'spam' });
  const view = await renderWithApp(
    <MailReview
      allowed={['a', 'b']}
      profileId='first-profile'
      profileRevision={3}
    />,
    {
      locale: 'de-DE',
      application: { namespace: 'crm', resources: deDE },
      strictTranslations: true,
    },
  );
  expect(state.mail.listAccounts).not.toHaveBeenCalled();
  await user.click(screen.getByText('Absender prüfen'));
  await screen.findByText(account.address);
  expect(screen.queryByText('other@example.test')).toBeNull();
  expect(screen.queryByText('unselected@example.test')).toBeNull();
  expect(state.api).not.toHaveBeenCalled();
  await user.click(screen.getByText('Verlauf prüfen'));
  expect(state.api.mock.calls[0]?.[2]).toEqual({
    expectedUserId: 'self',
    accountId: 'a',
    profileId: 'first-profile',
    profileRevision: 3,
  });
  const item = await screen.findByRole('article', {
    name: 'mixed@example.test',
  });
  expect(
    within(item).getByRole('button', { name: 'Spam', exact: true }),
  ).toBeEnabled();
  await user.click(screen.getByText(/Monatsübersicht/));
  expect(screen.getByText('2026-12')).toBeVisible();
  const offer = screen.getByRole('article', { name: 'offer@example.test' });
  await user.click(within(offer).getByText('Kein Spam'));
  expect(within(offer).getByText('Geschützt')).toBeVisible();
  expect(
    within(offer).getByRole('button', { name: 'Spam', exact: true }),
  ).toBeEnabled();
  await user.click(within(offer).getByText('Kein Spam'));
  await user.click(within(offer).getByText('Spam'));
  await user.click(within(offer).getByText('Spam'));
  expect(state.write).not.toHaveBeenCalled();
  await user.click(within(offer).getByText('Spam'));
  await user.click(screen.getByText('Jetzt übermitteln'));
  await screen.findByText(/Entwurf gespeichert/);
  expect(state.write).toHaveBeenCalledWith(null, { one: 'spam' });
  await user.keyboard('{Escape}');
  await user.click(screen.getByText('Absender prüfen'));
  await user.click(await screen.findByText('Verlauf prüfen'));
  const protectedSender = within(
    await screen.findByRole('article', { name: row.address }),
  );
  const disabledVote = protectedSender.getByRole('button', {
    name: 'Spam',
    exact: true,
  });
  expect(disabledVote).toBeDisabled();
  expect(disabledVote).toHaveAttribute('aria-pressed', 'false');
  await user.click(protectedSender.getByText(/Alte Vormerkung pausiert/));
  expect(screen.getByText('Jetzt übermitteln')).toBeEnabled();
  state.can = false;
  view.rerender(<MailReview allowed={['a', 'b']} />);
  expect(screen.queryByText(row.address)).toBeNull();
});

it('separates saved votes, approval and applying the current proof, then restores one of 1,000 hidden messages', async () => {
  const user = userEvent.setup();
  const account = {
    id: 'a',
    address: 'own@example.test',
    provider: { type: 'imap-smtp' },
    userId: 'self',
    status: 'active',
  };
  state.mail.listAccounts.mockResolvedValue([account]);
  const messages = Array.from({ length: 1_000 }, (_, i) => ({
    id: `m-${i + 1}`,
    subject: `Synthetische Nachricht ${i + 1}`,
    address: 'offers@example.test',
    reason: i % 2 ? 'advertising' : 'spam',
  }));
  let revision = 1;
  let selection: Record<string, string> = { offers: 'spam', protected: 'spam' };
  let approved = false;
  let hidden: typeof messages = [];
  let applied: string[] = [];
  const proof = () => `proof-${revision}`;
  const localCalls = () =>
    state.api.mock.calls.filter(([path]) => path === 'workspace/profileDesk');
  const rows = [
    {
      id: 'offers',
      address: 'offers@example.test',
      count: 1000,
      sentCount: 0,
      rule: 'address',
      candidates: 1000,
      exceptions: 0,
      category: 'advertising',
      confidence: 'medium',
      reasons: ['marketing'],
    },
    {
      id: 'protected',
      address: 'exception@example.test',
      count: 1,
      sentCount: 0,
      rule: 'address',
      candidates: 1,
      exceptions: 0,
      category: 'spam',
      confidence: 'medium',
      reasons: ['spamFlag'],
    },
  ];
  const eligible = () =>
    Number(selection.offers === 'spam') * messages.length +
    Number(selection.protected === 'spam');
  state.api.mockImplementation(async (path, method, input) => {
    if (path === 'officeMail/review') {
      return {
        data: {
          accountId: 'a',
          address: account.address,
          key: 'review',
          incoming: 1001,
          sent: 0,
          skipped: 0,
          months: [],
          rows,
          selection,
          local: {
            revision,
            proof: proof(),
            eligible: eligible(),
            approved: approved ? eligible() : 0,
            hidden,
          },
        },
      };
    }
    expect(path).toBe('workspace/profileDesk');
    expect(method).toBe('POST');
    expect(input).toMatchObject({
      action: 'localMailDecision',
      accountId: 'a',
      revision,
      proof: proof(),
      confirm: true,
    });
    if (input.decision === 'approve') approved = true;
    if (input.decision === 'apply') {
      expect(approved).toBe(true);
      applied = Object.keys(selection).filter(
        (key) => selection[key] === 'spam',
      );
      hidden = messages;
      approved = false;
    }
    if (input.decision === 'restore')
      hidden = hidden.filter(({ id }) => id !== input.messageId);
    return { data: { revision: ++revision } };
  });
  state.write.mockImplementation(async (_before, after) => {
    selection = after;
    approved = false;
    revision++;
    return after;
  });
  await renderWithApp(<MailReview allowed={['a']} spamEntry />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
  });
  const approve = () =>
    screen.getByRole('button', { name: 'Gespeicherte Spam-Auswahl freigeben' });
  const apply = () =>
    screen.getByRole('button', {
      name: 'Freigegebene Treffer lokal ausblenden',
    });
  async function accept(title: string, count?: number) {
    const alert = within(
      await screen.findByRole('alertdialog', { name: title }),
    );
    if (count) expect(alert.getByText(new RegExp(String(count)))).toBeVisible();
    alert.getByRole('button', { name: 'Bestätigen' }).focus();
    await user.keyboard('{Enter}');
  }
  await user.click(screen.getByRole('button', { name: 'Spam prüfen' }));
  await user.click(
    await screen.findByRole('button', { name: 'Verlauf prüfen' }),
  );
  await screen.findByText('Zulässige Treffer · 1001 · Freigegeben · 0');
  expect(apply()).toBeDisabled();
  await user.click(approve());
  await screen.findByRole('alertdialog');
  await user.keyboard('{Escape}');
  expect(localCalls()).toHaveLength(0);
  await user.click(approve());
  await accept('Gespeicherte Auswahl freigeben?', 1001);
  await screen.findByText('Zulässige Treffer · 1001 · Freigegeben · 1001');
  expect(apply()).toBeEnabled();

  const exception = within(
    screen.getByRole('article', { name: 'exception@example.test' }),
  );
  exception.getByRole('button', { name: 'Kein Spam' }).focus();
  await user.keyboard('{Enter}');
  expect(apply()).toBeDisabled();
  expect(approve()).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Jetzt übermitteln' }));
  await screen.findByText('Zulässige Treffer · 1000 · Freigegeben · 0');
  expect(state.write).toHaveBeenCalledExactlyOnceWith(
    { offers: 'spam', protected: 'spam' },
    { offers: 'spam', protected: 'keep' },
  );
  expect(apply()).toBeDisabled();
  await user.click(approve());
  await accept('Gespeicherte Auswahl freigeben?', 1000);
  await screen.findByText('Zulässige Treffer · 1000 · Freigegeben · 1000');
  await user.click(apply());
  await accept('Freigegebene Treffer ausblenden?', 1000);
  const hiddenButton = await screen.findByRole('button', {
    name: 'Spam/Werbung · 1000',
  });
  expect(apply()).toBeDisabled();
  expect(applied).toEqual(['offers']);
  hiddenButton.focus();
  await user.keyboard('{Enter}');
  const list = within(
    await screen.findByRole('list', {
      name: 'Lokal ausgeblendete Nachrichten',
    }),
  );
  expect(list.getAllByRole('listitem')).toHaveLength(25);
  const search = screen.getByRole('searchbox', {
    name: 'Ausgeblendete Nachrichten suchen',
  });
  await user.type(search, 'Nachricht 1000');
  expect(list.getAllByRole('listitem')).toHaveLength(1);
  expect(list.getByText('offers@example.test · Werbung')).toBeVisible();
  list
    .getByRole('button', {
      name: 'Wiederherstellen · Synthetische Nachricht 1000',
    })
    .focus();
  await user.keyboard('{Enter}');
  await accept('Diesen Treffer wiederherstellen?');
  await screen.findByRole('button', { name: 'Spam/Werbung · 999' });
  await waitFor(() =>
    expect(screen.queryByText('Synthetische Nachricht 1000')).toBeNull(),
  );
  expect(
    localCalls().map(([, , payload]) => [
      payload.decision,
      payload.revision,
      payload.messageId,
    ]),
  ).toEqual([
    ['approve', 1, undefined],
    ['approve', 3, undefined],
    ['apply', 4, undefined],
    ['restore', 5, 'm-1000'],
  ]);
  const keys = localCalls().map(([, , , key]) => key);
  expect(keys.every((key) => typeof key === 'string' && key.length > 10)).toBe(
    true,
  );
  expect(new Set(keys).size).toBe(4);
  expect(state.refresh).toHaveBeenCalledTimes(4);
  expect(
    state.api.mock.calls.filter(([path]) => path === 'officeMail/review'),
  ).toHaveLength(6);
});

it('retries account discovery without reopening and discards a mailbox when the API withdraws access', async () => {
  const account = {
    id: 'a',
    address: 'own@example.test',
    provider: { type: 'imap-smtp' },
    userId: 'self',
    status: 'active',
  };
  const duplicate = {
    ...account,
    id: 'duplicate',
    address: 'ambiguous@example.test',
  };
  const revised = { ...account, id: 'b', address: 'current@example.test' };
  state.mail.listAccounts
    .mockRejectedValueOnce(Error('Synthetic account listing interruption'))
    .mockResolvedValueOnce([
      account,
      { ...account, userId: 'someone-else', address: 'hidden@example.test' },
      duplicate,
      { ...duplicate, address: 'duplicate-identity@example.test' },
    ])
    .mockResolvedValueOnce([revised]);
  state.api
    .mockRejectedValueOnce(
      new ApiClientError('access withdrawn', {
        status: 403,
        method: 'POST',
        url: '/officeMail/review',
      }),
    )
    .mockResolvedValueOnce({
      data: {
        accountId: revised.id,
        address: revised.address,
        key: 'current',
        incoming: 0,
        sent: 0,
        skipped: 0,
        months: [],
        rows: [],
      },
    });
  const user = userEvent.setup();
  await renderWithApp(<MailReview />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
    strictTranslations: true,
  });
  const opener = screen.getByRole('button', { name: 'Absender prüfen' });
  await user.click(opener);
  const dialog = within(
    screen.getByRole('dialog', { name: 'Absender prüfen' }),
  );
  const retry = await dialog.findByRole('button', {
    name: 'Postfächer erneut prüfen',
  });
  await waitFor(() => expect(retry).toHaveFocus());
  await user.keyboard('{Enter}');
  const loaded = await dialog.findByRole('combobox', {
    name: 'Postfach auswählen',
  });
  await waitFor(() => expect(loaded).toHaveFocus());
  expect(loaded).toHaveTextContent(account.address);
  expect(state.api).not.toHaveBeenCalled();
  await user.click(dialog.getByRole('button', { name: 'Verlauf prüfen' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'Die Postfachliste konnte nicht geprüft werden.',
  );
  expect(dialog.queryByText(account.address)).toBeNull();
  expect(
    dialog.queryByRole('combobox', { name: 'Postfach auswählen' }),
  ).toBeNull();
  const next = dialog.getByRole('button', { name: 'Postfächer erneut prüfen' });
  await waitFor(() => expect(next).toHaveFocus());
  await user.keyboard('{Enter}');
  expect(
    await dialog.findByRole('combobox', { name: 'Postfach auswählen' }),
  ).toHaveTextContent(revised.address);
  expect(state.api).toHaveBeenCalledTimes(1);
  await user.click(dialog.getByRole('button', { name: 'Verlauf prüfen' }));
  await dialog.findByText(revised.address);
  expect(state.api.mock.calls.map(([, , body]) => body.accountId)).toEqual([
    account.id,
    revised.id,
  ]);
  expect(state.write).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(opener).toHaveFocus());
});

it('withdraws an outstanding review while a new authorization result is pending or unavailable', async () => {
  const pending = Promise.withResolvers<never>();
  state.mail.listAccounts.mockResolvedValue([
    {
      id: 'a',
      address: 'private@example.test',
      provider: { type: 'imap-smtp' },
      userId: 'self',
      status: 'active',
    },
  ]);
  state.api.mockReturnValue(pending.promise);
  const user = userEvent.setup();
  const view = await renderWithApp(<MailReview />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
  });
  await user.click(screen.getByRole('button', { name: 'Absender prüfen' }));
  await user.click(
    await screen.findByRole('button', { name: 'Verlauf prüfen' }),
  );
  const signal = state.api.mock.calls[0]?.[4] as AbortSignal;
  state.pending = true;
  view.rerender(<MailReview />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('private@example.test')).toBeNull();
  expect(signal.aborted).toBe(true);
  state.pending = false;
  state.grantError = new Error('Synthetic grant lookup failure');
  view.rerender(<MailReview />);
  expect(screen.queryByRole('button', { name: 'Absender prüfen' })).toBeNull();
});
