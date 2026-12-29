import { chooseTransferOption } from './helpers/transfer-select.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MailInventory } from '../../client/components/crm/mail-inventory.js';
import { mailInventoryText } from '../../client/locales/crm/mail-inventory.js';

const env = vi.hoisted(() => ({
  api: vi.fn(),
  can: true,
  isPending: false,
  grantError: null as Error | null,
  owner: 'synthetic-person' as string | undefined,
  session: 'synthetic-session' as string | undefined,
  revision: 1,
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useAuthorizationRevision: () => env.revision,
  useCan: () => ({
    can: env.can,
    isPending: env.isPending,
    error: env.grantError,
  }),
}));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => env.session,
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmApi: () => env.api,
  useLiveSessionUserId: () => env.owner,
}));

const account = {
  accountId: 'account-a',
  address: 'synthetic@example.test',
  folderId: 'folder-a',
  folder: 'Synthetischer Eingang',
  direction: 'inbound',
  binding: '7'.repeat(64),
};
const sent = {
  ...account,
  folderId: 'folder-b',
  folder: 'Synthetischer Versand',
  direction: 'sent',
  binding: '9'.repeat(64),
};
const inventory = {
  count: 13,
  overlaps: 2,
  bytes: null,
  unknownDate: 4,
  coverage: 'unverified',
};
const endpoint = 'officeMail/historyInventory';

beforeEach(() => {
  env.api
    .mockReset()
    .mockImplementation(async (_path, _method, input) =>
      input.action === 'sources'
        ? { data: { sources: [account, sent] } }
        : { data: inventory },
    );
  env.can = true;
  env.isPending = false;
  env.grantError = null;
  env.owner = 'synthetic-person';
  env.session = 'synthetic-session';
  env.revision = 1;
});
async function setup(locale = 'de-DE') {
  const t = mailInventoryText(locale);
  const user = userEvent.setup();
  const app = await renderWithApp(
    <main style={{ width: 320 }}>
      <MailInventory />
    </main>,
    { locale },
  );
  const trigger = () =>
    screen.getByRole('button', { name: t('title'), exact: true });
  const open = async () => {
    await user.click(trigger());
    return within(await screen.findByRole('dialog', { name: t('title') }));
  };
  async function pickSources() {
    const dialog = await open();
    await user.click(
      dialog.getByRole('button', { name: t('choose'), exact: true }),
    );
    await dialog.findByRole('combobox', { name: t('source') });
    return dialog;
  }
  async function setSource(dialog: ReturnType<typeof within>, item = account) {
    await chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: t('source') }),
      [item.address, item.folder, t(item.direction as 'inbound' | 'sent')].join(
        ' · ',
      ),
    );
  }
  function year(dialog: ReturnType<typeof within>) {
    return dialog.getByRole('textbox', { name: t('year') });
  }
  async function setYear(dialog: ReturnType<typeof within>, value: string) {
    await user.clear(year(dialog));
    await user.type(year(dialog), value);
  }
  async function confirm(dialog: ReturnType<typeof within>) {
    await user.click(dialog.getByRole('checkbox', { name: t('acknowledge') }));
    await user.click(
      dialog.getByRole('button', { name: t('start'), exact: true }),
    );
  }
  const rerender = () =>
    app.rerender(
      <main style={{ width: 320 }}>
        <MailInventory />
      </main>,
    );
  return {
    t,
    user,
    trigger,
    open,
    pickSources,
    setSource,
    year,
    setYear,
    confirm,
    rerender,
  };
}

it('explains before either read, requires one explicit source, UTC year and confirmation, and sends only the chosen scope', async () => {
  env.api.mockResolvedValueOnce({ data: { sources: [sent] } });
  const { t, user, trigger, open, setSource, setYear, year, confirm } =
    await setup();
  expect(env.api).not.toHaveBeenCalled();
  const dialog = await open();
  expect(
    dialog.getByText(/bereits lokal synchronisierte Nachrichten/),
  ).toBeVisible();
  expect(
    dialog.getByText(/Vollständigkeit des Zeitraums ist nicht belegt/),
  ).toBeVisible();
  expect(dialog.queryByRole('combobox')).toBeNull();
  expect(env.api).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger()).toHaveFocus());
  expect(env.api).not.toHaveBeenCalled();
  const reopened = await open();
  await user.click(
    reopened.getByRole('button', { name: t('choose'), exact: true }),
  );
  const source = await reopened.findByRole('combobox', { name: t('source') });
  expect(source).toHaveAttribute('data-value', '');
  expect(year(reopened)).toHaveValue('');
  expect(env.api).toHaveBeenCalledExactlyOnceWith(
    endpoint,
    'POST',
    { action: 'sources', expectedUserId: env.owner },
    undefined,
    expect.any(AbortSignal),
  );
  expect(reopened.getByText(/derselben Internet-Message-ID/)).toHaveTextContent(
    'Undatierte Nachrichten im Ordner werden separat erfasst.',
  );
  await setSource(reopened, sent);
  await setYear(reopened, '21000');
  expect(reopened.getByRole('checkbox')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await setYear(reopened, '2100');
  expect(reopened.getByRole('button', { name: t('start') })).toBeDisabled();
  expect(env.api).toHaveBeenCalledTimes(1);
  await confirm(reopened);
  expect(env.api.mock.lastCall?.[2]).toEqual({
    action: 'inventory',
    expectedUserId: env.owner,
    binding: sent.binding,
    accountId: sent.accountId,
    folderId: sent.folderId,
    direction: 'sent',
    year: 2100,
    purpose: 'inventory',
    confirm: true,
  });
  const results = within(
    await reopened.findByRole('region', { name: t('results') }),
  );
  expect(results.getByText(t('count')).nextElementSibling).toHaveTextContent(
    '13',
  );
  expect(results.getByText(t('overlaps')).nextElementSibling).toHaveTextContent(
    '2',
  );
  expect(
    results.getByText(t('unknownDate')).nextElementSibling,
  ).toHaveTextContent('4');
  expect(results.getByText(t('bytes')).nextElementSibling).toHaveTextContent(
    'Unbekannt',
  );
  expect(results.getByRole('status')).toHaveTextContent(
    'Die Vollständigkeit des Zeitraums ist nicht belegt.',
  );
  expect(reopened.queryByText(sent.binding)).toBeNull();
});

it('cancels a pending check after a year or source changes and requires new explicit consent', async () => {
  const pending = Promise.withResolvers<{ data: typeof inventory }>();
  env.api
    .mockResolvedValueOnce({ data: { sources: [account, sent] } })
    .mockReturnValueOnce(pending.promise);
  const { t, user, pickSources, setSource, setYear, confirm } = await setup();
  const dialog = await pickSources();
  await setSource(dialog);
  await setYear(dialog, '2026');
  await confirm(dialog);
  const oldSignal = env.api.mock.calls[1][4] as AbortSignal;
  expect(oldSignal.aborted).toBe(false);
  await setYear(dialog, '1900');
  expect(oldSignal.aborted).toBe(true);
  await act(async () => pending.resolve({ data: inventory }));
  expect(dialog.queryByRole('region', { name: t('results') })).toBeNull();
  expect(dialog.getByRole('checkbox')).not.toBeChecked();
  expect(dialog.getByRole('button', { name: t('start') })).toBeDisabled();
  await confirm(dialog);
  expect(
    await dialog.findByRole('region', { name: t('results') }),
  ).toBeVisible();
  expect(env.api.mock.lastCall?.[2]).toMatchObject({ year: 1900 });
  await setSource(dialog, sent);
  expect(dialog.queryByRole('region', { name: t('results') })).toBeNull();
  expect(dialog.getByRole('checkbox')).not.toBeChecked();
  await user.click(
    dialog.getByRole('button', { name: t('cancel'), exact: true }),
  );
  expect(env.api).toHaveBeenCalledTimes(3);
});

it('allows retry after a transient error and discards all old sources on stale access', async () => {
  env.api
    .mockRejectedValueOnce(Error('test source failure'))
    .mockResolvedValueOnce({ data: { sources: [account] } })
    .mockRejectedValueOnce({ status: 403 });
  const { t, user, open, setSource, setYear, confirm } = await setup();
  const dialog = await open();
  await user.click(dialog.getByRole('button', { name: t('choose') }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'konnte nicht abgeschlossen werden',
  );
  await user.click(dialog.getByRole('button', { name: t('choose') }));
  await dialog.findByRole('combobox', { name: t('source') });
  await setSource(dialog);
  await setYear(dialog, '2026');
  await confirm(dialog);
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'Quelle ist nicht mehr bestätigt',
  );
  expect(dialog.queryByRole('combobox')).toBeNull();
  expect(dialog.queryByText(account.address)).toBeNull();
  expect(dialog.queryByRole('region', { name: t('results') })).toBeNull();
  expect(dialog.getByRole('button', { name: t('choose') })).toBeEnabled();
});

it('retires pending replies on same-user session change and hides the entry after access loss', async () => {
  const pending = Promise.withResolvers<{
    data: { sources: (typeof account)[] };
  }>();
  env.api.mockReturnValueOnce(pending.promise);
  const { t, user, open, rerender, trigger } = await setup();
  const dialog = await open();
  await user.click(dialog.getByRole('button', { name: t('choose') }));
  const signal = env.api.mock.calls[0][4] as AbortSignal;
  expect(signal.aborted).toBe(false);
  env.session = 'new-same-user-session';
  await act(async () => rerender());
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve({ data: { sources: [account] } }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger()).toBeVisible();
  await open();
  env.can = false;
  await act(async () => rerender());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(
    screen.queryByRole('button', { name: t('title'), exact: true }),
  ).toBeNull();
  expect(env.api).toHaveBeenCalledTimes(1);
});

it('closes on a permission revision change even before a new read is requested', async () => {
  const { open, rerender } = await setup();
  await open();
  env.revision += 1;
  await act(async () => rerender());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(env.api).not.toHaveBeenCalled();
});

it.each([
  [
    'en-US',
    'Check earlier mail',
    'Account and folder',
    'UTC year',
    'Coverage for the period is unverified.',
  ],
  [
    'zh-CN',
    '检查历史邮件',
    '账号和文件夹',
    'UTC 年份',
    '此时间段的覆盖范围尚未验证。',
  ],
])(
  'localizes consent, scope and empty-but-unverified coverage for %s',
  async (locale, title, source, year, coverage) => {
    env.api
      .mockResolvedValueOnce({ data: { sources: [account] } })
      .mockResolvedValueOnce({
        data: {
          count: 0,
          bytes: 0,
          overlaps: 0,
          unknownDate: 0,
          coverage: 'unverified',
        },
      });
    const { t, pickSources, setSource, setYear, confirm, trigger } =
      await setup(locale);
    expect(trigger()).toHaveAccessibleName(title);
    const dialog = await pickSources();
    expect(dialog.getByRole('combobox', { name: source })).toBeVisible();
    expect(dialog.getByRole('textbox', { name: year })).toBeVisible();
    await setSource(dialog);
    await setYear(dialog, '2000');
    await confirm(dialog);
    const result = within(
      await dialog.findByRole('region', { name: t('results') }),
    );
    expect(result.getByRole('status')).toHaveTextContent(coverage);
    expect(result.getByText(t('count')).nextElementSibling).toHaveTextContent(
      '0',
    );
  },
);

it('rejects a response that mixes inventory counts with message content', async () => {
  env.api
    .mockResolvedValueOnce({ data: { sources: [account] } })
    .mockResolvedValueOnce({
      data: { ...inventory, subject: 'Mustertext aus Nachricht' },
    });
  const { t, pickSources, setSource, setYear, confirm } = await setup();
  const dialog = await pickSources();
  await setSource(dialog);
  await setYear(dialog, '2026');
  await confirm(dialog);
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'konnte nicht abgeschlossen werden',
  );
  expect(dialog.queryByText('Mustertext aus Nachricht')).toBeNull();
  expect(dialog.queryByRole('region', { name: t('results') })).toBeNull();
  expect(dialog.getByRole('checkbox')).not.toBeChecked();
});

it('returns from an empty source list without closing and requires another explicit confirmation after refreshing sources', async () => {
  env.api
    .mockResolvedValueOnce({ data: { sources: [] } })
    .mockResolvedValueOnce({ data: { sources: [account] } })
    .mockResolvedValueOnce({ data: inventory })
    .mockResolvedValueOnce({ data: { sources: [sent] } });
  const { t, user, open, setSource, setYear, confirm, year } = await setup();
  const dialog = await open();
  await user.click(dialog.getByRole('button', { name: t('choose') }));
  await dialog.findByText(t('noSources'));
  const tryAgain = dialog.getByRole('button', { name: t('refreshSources') });
  expect(tryAgain).toHaveFocus();
  await user.keyboard('{Enter}');
  const source = await dialog.findByRole('combobox', { name: t('source') });
  expect(source).toHaveFocus();
  await setSource(dialog);
  await setYear(dialog, '2026');
  await confirm(dialog);
  expect(
    await dialog.findByRole('region', { name: t('results') }),
  ).toBeVisible();
  await user.click(dialog.getByRole('button', { name: t('refreshSources') }));
  const current = await dialog.findByRole('combobox', { name: t('source') });
  expect(current).toHaveFocus();
  expect(current).toHaveAttribute('data-value', '');
  expect(year(dialog)).toHaveValue('');
  expect(dialog.queryByText(account.folder)).toBeNull();
  expect(dialog.queryByRole('region', { name: t('results') })).toBeNull();
  expect(dialog.getByRole('button', { name: t('start') })).toBeDisabled();
  expect(env.api.mock.calls.map(([, , body]) => body.action)).toEqual([
    'sources',
    'sources',
    'inventory',
    'sources',
  ]);
});
