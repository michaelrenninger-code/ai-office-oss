import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type {
  AttachmentArchiveClient,
  AttachmentRequest,
} from '../../client/c-attachments.js';
import type {
  MailRow,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { editorText } from '../../client/locales/c-editor.js';
import History from '../../client/pages/profile-preview/History.js';

const source: Profile = {
  ...blankProfile,
  id: 'source',
  name: 'Synthetische Quelle',
  revision: 3,
  scope: 'mandate',
  draft: false,
  accounts: ['fixture-account'],
};
const target: Profile = {
  ...source,
  id: 'target',
  name: 'Synthetisches Ziel',
  revision: 4,
  accounts: [],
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

it('P09 asks for individual attachment selection and submits the reviewed IDs once', async () => {
  const unrelated = async (): Promise<never> => {
    throw new Error('unexpected effect');
  };
  const inspect = vi.fn(async (request: AttachmentRequest) => ({
    token: request.attachmentIds?.length
      ? 'selection-reviewed'
      : 'text-reviewed',
    body: 'Testinhalt',
    attachments: [
      { id: 'include-file', name: 'Auswahl.pdf', size: 12 },
      { id: 'exclude-file', name: 'Separat.pdf', size: 16 },
    ],
  }));
  const transfer = vi.fn(async () => ({ id: 'copied' }));
  const api: OfficeClient & AttachmentArchiveClient = {
    catalog: unrelated,
    save: unrelated,
    list: unrelated,
    detail: unrelated,
    preview: unrelated,
    confirm: unrelated,
    undo: unrelated,
    later: unrelated,
    revokeRule: unrelated,
    records: async () => [],
    archive: async () => [],
    history: async (id) => (id === source.id ? [row] : []),
    inspect,
    transfer,
    remove: unrelated,
    attachment: unrelated,
  };
  const t = editorText();
  const user = userEvent.setup();
  await renderWithApp(<History api={api} profiles={[source, target]} t={t} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });

  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: t('historySource') }),
    source.name + ' · ' + source.id,
  );
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: t('historyTarget') }),
    target.name + ' · ' + target.id,
  );
  await user.click(await screen.findByRole('button', { name: t('copyText') }));
  await user.click(
    await screen.findByRole('checkbox', { name: 'Auswahl.pdf' }),
  );
  await waitFor(() =>
    expect(inspect).toHaveBeenLastCalledWith(
      expect.objectContaining({
        account: row.account,
        messageId: row.id,
        attachmentIds: ['include-file'],
      }),
    ),
  );
  expect(transfer).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole('button', {
      name: 'Text und ausgewählte Anhänge übernehmen',
    }),
  );
  await waitFor(() =>
    expect(transfer).toHaveBeenCalledExactlyOnceWith(
      {
        account: row.account,
        messageId: row.id,
        revision: row.revision,
        mode: 'copy',
        sourceId: source.id,
        sourceRevision: source.revision,
        profileId: target.id,
        profileRevision: target.revision,
        attachmentIds: ['include-file'],
      },
      'selection-reviewed',
    ),
  );
});
