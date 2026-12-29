import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { AttachmentArchiveClient } from '../../client/c-attachments.js';
import type {
  MailRow,
  OfficeClient,
  Profile,
  RecordView,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { editorText } from '../../client/locales/c-editor.js';
import History from '../../client/pages/profile-preview/History.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { chooseTransferOption } from './helpers/transfer-select.js';

const source: Profile = {
  ...blankProfile,
  id: 'source',
  name: 'Synthetische Quelle',
  revision: 3,
  scope: 'mandate',
  draft: false,
  accounts: ['fixture-account'],
};
const target = {
  ...source,
  id: 'target',
  name: 'Synthetisches Ziel',
  revision: 4,
};
const row: MailRow = {
  id: 'fixture-mail',
  revision: 'mail-revision',
  subject: 'Testnachricht',
  received: '2026-12-26T14:00:00Z',
  sender: 'Muster',
  address: 'sender@example.test',
  account: source.accounts[0],
  alias: 'office@example.test',
  ambiguous: false,
  operationId: 'confirmation',
};
const company: RecordView = {
  id: 'company-one',
  name: 'Synthetische Firma',
  kind: 'companies',
};
const t = editorText();

async function setup(
  overrides: Partial<OfficeClient & AttachmentArchiveClient>,
) {
  const unexpected = async (): Promise<never> => {
    throw Error('unexpected effect');
  };
  const api: OfficeClient & AttachmentArchiveClient = {
    catalog: unexpected,
    save: unexpected,
    list: unexpected,
    detail: unexpected,
    preview: unexpected,
    confirm: unexpected,
    undo: unexpected,
    later: unexpected,
    revokeRule: unexpected,
    records: async () => [],
    history: async () => [row],
    archive: async () => [],
    inspect: unexpected,
    transfer: unexpected,
    remove: unexpected,
    ...overrides,
  };
  const user = userEvent.setup();
  await renderWithApp(<History api={api} profiles={[source, target]} t={t} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: t('historySource') }),
    source.name + ' · ' + source.id,
  );
  return user;
}

it('keeps the filtered records and assigned history when the archive fails', async () => {
  const archive = vi
    .fn<AttachmentArchiveClient['archive']>()
    .mockRejectedValueOnce(Error('archive unavailable'))
    .mockResolvedValueOnce([]);
  const records = vi.fn<AttachmentArchiveClient['records']>(
    async (_, search, __, id) => {
      if (id)
        return [
          {
            ...company,
            rules: [{ id: 'rule1', key: 'Prüfregel', value: 'Nur PDF' }],
          },
        ];
      return search === 'Firma' ? [company] : [];
    },
  );
  const user = await setup({ archive, records });
  expect(await screen.findByText(row.subject)).toBeVisible();
  expect(await screen.findByRole('alert')).toHaveTextContent(t('loadError'));
  await user.click(screen.getByRole('button', { name: /neu laden/i }));
  expect(archive).toHaveBeenCalledTimes(2);
  expect(screen.getByText(row.subject)).toBeVisible();

  await user.click(screen.getByRole('button', { name: t('records') }));
  const search = screen.getByRole('textbox', { name: t('catalogSearch') });
  await user.type(search, 'Firma');
  const rule = await screen.findByRole('button', { name: t('companyRules') });
  rule.focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByText('Prüfregel · Nur PDF')).toBeVisible();
  expect(records).toHaveBeenLastCalledWith(source.id, '', false, company.id);
  await user.keyboard('{Enter}');
  expect(rule).toHaveFocus();
  expect(search).toHaveValue('Firma');
  expect(screen.queryByText('Prüfregel · Nur PDF')).toBeNull();
});

it('returns from a preview by keyboard and ignores late previews after targeted withdrawal', async () => {
  const delayed = Promise.withResolvers<{ token: string; body: string }>();
  const inspect = vi
    .fn<AttachmentArchiveClient['inspect']>()
    .mockResolvedValueOnce({ token: 'copy-token', body: 'Vorschautext' })
    .mockReturnValueOnce(delayed.promise);
  const user = await setup({ inspect });
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: t('historyTarget') }),
    target.name + ' · ' + target.id,
  );
  const copy = await screen.findByRole('button', { name: t('copyText') });
  await user.click(copy);
  expect(await screen.findByText('Vorschautext')).toBeVisible();
  expect(
    screen.getByText(target.name + ' · ' + target.id + ' · ' + t('copyText')),
  ).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(copy).toHaveFocus();
  expect(screen.queryByText('Vorschautext')).toBeNull();
  await user.click(copy);
  await act(async () => {
    withdrawTrialAccess(target.id);
    delayed.resolve({ token: 'stale-token', body: 'Verspäteter Vorschautext' });
    await delayed.promise;
  });
  expect(screen.getByText(row.subject)).toBeVisible();
  expect(screen.queryByText('Verspäteter Vorschautext')).toBeNull();
  expect(screen.queryByRole('button', { name: t('confirmText') })).toBeNull();

  act(() => withdrawTrialAccess(source.id));
  expect(screen.queryByText(row.subject)).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
});

it('P09 opens only the filtered reference and rejects a late answer from another selection', async () => {
  const entries = Array.from({ length: 48 }, (_, i) => ({
    id: 'entry-' + i,
    version: 'v' + i,
    subject: 'Beleg ' + i,
    body: '',
    mode: 'share' as const,
    address: row.address,
    received: row.received,
  }));
  const pending = Promise.withResolvers<typeof entries>();
  const read = vi
    .fn<NonNullable<AttachmentArchiveClient['archiveEntry']>>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce([
      { ...entries[47], body: 'Aktuelle Fassung', sourceId: target.id },
    ]);
  const user = await setup({
    archive: async () => entries,
    archiveEntry: read,
  });
  const filter = await screen.findByRole('searchbox', {
    name: t('archiveSearch'),
  });
  expect(screen.queryByText(/Beleg 47$/)).toBeNull();
  await user.click(screen.getByRole('button', { name: t('archiveMore') }));
  expect(screen.getByRole('button', { name: /Beleg 20$/ })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: /Beleg 20$/ }));
  await user.type(filter, 'Beleg 47');
  await user.click(screen.getByRole('button', { name: /Beleg 47$/ }));
  expect(await screen.findByText('Aktuelle Fassung')).toBeVisible();
  expect(read).toHaveBeenLastCalledWith(source.id, 'entry-47', 'v47');
  await act(async () =>
    pending.resolve([{ ...entries[20], body: 'Verworfen' }]),
  );
  expect(screen.queryByText('Verworfen')).toBeNull();
  expect(screen.getByText('Aktuelle Fassung')).toBeVisible();
  await act(async () => withdrawTrialAccess(target.id));
  expect(screen.queryByText('Aktuelle Fassung')).toBeNull();
});
it('P09 rejects an archive response for another reference', async () => {
  const entry = {
    id: 'entry',
    version: 'v1',
    subject: 'Prüfbeleg',
    body: '',
    mode: 'copy' as const,
    address: row.address,
    received: row.received,
  };
  const user = await setup({
    archive: async () => [entry],
    archiveEntry: async () => [
      { ...entry, version: 'v2', body: 'Fremder Inhalt' },
    ],
  });
  await user.click(await screen.findByRole('button', { name: /Prüfbeleg/ }));
  await screen.findByRole('alert');
  expect(screen.queryByText('Fremder Inhalt')).toBeNull();
});
