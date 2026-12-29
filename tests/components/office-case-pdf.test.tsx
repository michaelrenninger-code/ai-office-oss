import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type { AttachmentArchiveClient } from '../../client/c-attachments.js';
import type { OfficeClient } from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { editorText } from '../../client/locales/c-editor.js';
import History from '../../client/pages/profile-preview/History.js';

it('P04 previews only an explicitly opened PDF copy and clears text when changing profile', async () => {
  const profiles = ['one', 'two'].map((id) => ({
    ...blankProfile,
    id,
    name: id,
    revision: 1,
    scope: 'local',
    draft: false,
    accounts: [],
  }));
  const unexpected = vi.fn(async (): Promise<never> => {
    throw Error('unexpected effect');
  });
  const previewPdf = vi.fn(async () => ({
    sheets: [
      { page: 1, text: 'Deadline: 2027-02-18', method: 'ocr' as const },
      { page: 2, text: '', method: 'empty' as const },
    ],
  }));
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
    inspect: unexpected,
    transfer: unexpected,
    remove: unexpected,
    attachment: unexpected,
    records: async () => [],
    history: async () => [],
    previewPdf,
    archive: async (id) =>
      id === 'one'
        ? (['share', 'copy'] as const).map((mode) => ({
            mode,
            id: mode,
            subject: 'Test ' + mode,
            address: 'case@example.test',
            received: '2026-03-01',
            body: 'body',
            attachments: [
              {
                id: 'doc',
                pdfPreview: 'ready' as const,
                name: mode + '.pdf',
                size: 10,
              },
            ],
          }))
        : [],
  };
  const t = editorText(),
    user = userEvent.setup();
  await renderWithApp(<History api={api} profiles={profiles} t={t} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  const select = await screen.findByRole('combobox', {
    name: t('historySource'),
  });
  await chooseTransferOption(user, select, 'one · one');
  for (const mode of ['share', 'copy'])
    await user.click(await screen.findByText(new RegExp('Test ' + mode)));
  expect(
    screen.queryByRole('button', { name: /PDF-Text prüfen · share/ }),
  ).toBeNull();
  expect(previewPdf).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole('button', { name: 'PDF-Text prüfen · copy.pdf' }),
  );
  expect(previewPdf).toHaveBeenCalledExactlyOnceWith('one', 'copy', 'doc');
  await screen.findByText('Seite 1 · OCR');
  await screen.findByText('Kein lesbarer Text');
  const text = 'Deadline: 2027-02-18';
  await screen.findByText(text);
  await chooseTransferOption(user, select, 'two · two');
  expect(screen.queryByText(text)).toBeNull();
  expect(unexpected).not.toHaveBeenCalled();
}, 30000);
