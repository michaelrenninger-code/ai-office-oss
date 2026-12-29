import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  MailDetail,
  OfficeClient,
  Profile,
  Selection,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import Inbox from '../../client/pages/assignment-preview/Inbox.js';
import systemEnUS from '../../client/locales/system/en-US.js';

const mandate = 'MandatMitSehrLangerBezeichnung'.repeat(10);
const title = 'SynthetischerBetreff'.repeat(14);
const source = {
  id: 'm',
  revision: 'r',
  subject: title,
  sender: 'Archiv',
  address: 'archive@example.test',
  received: '2027-01-05T10:00:00Z',
  account: 'mailbox',
  alias: 'Ablage@example.test',
  ambiguous: false,
};

const first: Profile = {
  ...blankProfile,
  id: 'shared01-a',
  scope: 'mandate',
  name: 'Fachpost',
  draft: false,
  accounts: [source.account],
};
const second = { ...first, id: 'shared01-b' };
const locked = {
  ...first,
  id: 'locked',
  name: 'Gesperrtes Ziel',
  accounts: ['other'],
};
const reply: MailDetail = {
  ...source,
  body: 'Nur Testinhalt',
  replyTo: source.address,
  profiles: [first, second, locked],
  matches: [],
};
const reviewLabel = (profile: Profile) =>
  `Fachpost · ${mandate} · ${profile.id} prüfen`;

afterEach(() => vi.unstubAllGlobals());

async function show() {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const preview = vi.fn(async (selection: Selection) => ({
    token: 'preview',
    selection,
  }));
  const confirm = vi.fn<OfficeClient['confirm']>();
  const undo = vi.fn<OfficeClient['undo']>();
  const page = {
    rows: [source],
    count: 1,
    complete: true,
    asOf: source.received,
  };
  const list = vi.fn().mockResolvedValue(page);
  const api = {
    list,
    catalog: vi.fn().mockResolvedValue({
      profiles: reply.profiles,
      scopes: [{ id: 'mandate', name: mandate }],
      accounts: [{ id: source.account, name: source.alias }],
      contacts: [],
      companies: [],
    }),
    detail: vi.fn().mockResolvedValue(reply),
    preview,
    confirm,
    undo,
    history: vi.fn().mockResolvedValue([source]),
  } as unknown as OfficeClient;
  const user = userEvent.setup();
  await renderWithApp(<Inbox api={api} />, {
    locale: 'de-DE',
    namespaces: { '@nocobase/i18n': systemEnUS },
  });
  await user.click(
    await screen.findByRole('button', { name: new RegExp(title) }),
  );
  const opener = await screen.findByRole('button', {
    name: reviewLabel(second),
  });
  return { user, opener, preview, confirm, undo, list, page };
}

it('separates identically named authorized profiles and returns to the exact review button', async () => {
  const { user, opener, preview, confirm } = await show();
  expect(
    screen.getByRole('button', { name: reviewLabel(first) }),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: /Gesperrtes Ziel/u })).toBeNull();
  opener.focus();
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog', {
    name: reviewLabel(second),
  });
  expect(within(dialog).getByText(title)).toBeVisible();
  expect(within(dialog).getByText(source.address)).toBeVisible();
  expect(within(dialog).getByText(source.alias)).toBeVisible();
  await waitFor(() =>
    expect(
      within(dialog).getByRole('button', { name: 'Abbrechen' }),
    ).toHaveFocus(),
  );
  expect(preview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ profileId: second.id }),
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(opener).toHaveFocus());
  expect(confirm).not.toHaveBeenCalled();
});

it.each([409, 403])(
  'keeps target review inert after status %i and focuses the feedback',
  async (status) => {
    const { user, opener, preview, confirm } = await show();
    preview.mockRejectedValueOnce(
      Object.assign(Error('Synthetic response'), { status }),
    );
    await user.click(opener);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      status === 409
        ? 'Auswahl erneut prüfen'
        : 'für die aktuelle Auswahl nicht verfügbar',
    );
    expect(alert).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  },
);

it('returns from the result archive and preserves the receipt when an undo attempt fails', async () => {
  const { user, opener, confirm, undo, list, page } = await show();
  confirm.mockResolvedValueOnce({
    id: 'receipt',
    profileId: second.id,
    messageId: source.id,
  });
  await user.click(opener);
  const review = await screen.findByRole('dialog', {
    name: reviewLabel(second),
  });
  list.mockResolvedValueOnce({ ...page, rows: [], count: 0 });
  await user.click(
    within(review).getByRole('button', {
      name: 'Nur diese Nachricht zuordnen',
    }),
  );
  const result = await screen.findByRole('button', { name: 'Öffnen' });
  await user.click(result);
  const history = await screen.findByRole('dialog');
  expect(await within(history).findByText(title)).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(result).toHaveFocus());

  const undoResult = screen.getByRole('button', { name: 'Rückgängig' });
  await user.click(undoResult);
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Zuordnung zurücknehmen?' }),
  );
  expect(dialog.getByText(title, { exact: true })).toBeVisible();
  await waitFor(() =>
    expect(dialog.getByRole('button', { name: 'Zurück' })).toHaveFocus(),
  );
  undo.mockRejectedValueOnce(Error('Synthetic transport failure'));
  await user.click(dialog.getByRole('button', { name: 'Rückgängig' }));
  const warning = await dialog.findByRole('alert');
  expect(warning).toHaveTextContent('Erneut versuchen');
  expect(warning).toHaveFocus();
  expect(undo).toHaveBeenCalledExactlyOnceWith('receipt', expect.any(String));
  await user.click(dialog.getByRole('button', { name: 'Zurück' }));
  await waitFor(() => expect(undoResult).toHaveFocus());
  expect(screen.queryByRole('alert')).toBeNull();
  expect(result).toBeVisible();
});

it('distinguishes a failed direct preview from an uncertain submitted assignment', async () => {
  const { user, preview, confirm } = await show();
  const card = screen.getByRole('button', {
    name: /^Fachpost · .*shared01-b(?! prüfen)/u,
  });
  preview.mockRejectedValueOnce(Error('Cannot preview'));
  await user.click(card);
  const previewError = await screen.findByRole('alert');
  expect(previewError).toHaveTextContent('Erneut versuchen');
  expect(previewError).toHaveFocus();
  expect(confirm).not.toHaveBeenCalled();

  confirm.mockRejectedValueOnce(Error('Receipt was not delivered'));
  await user.click(card);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Vor einem neuen Versuch den Verlauf prüfen',
  );
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Öffnen' })).toBeNull();
});
