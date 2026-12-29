/// <reference lib="es2024.promise" />
import { ApiClientError } from '@nocobase/app-client';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadArchiveAttachment } from '../../client/c-attachments.js';
import type {
  ArchiveDownload,
  AssignedMail,
  AssignedMailSource,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { AssignedMailAttachments } from '../../client/components/crm/assigned-mail-attachments.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import enUS from '../../client/locales/en-US.js';
import { AssignedMailRow } from '../../client/pages/assignment-preview/AssignedMailRow.js';
import { ModuleMail } from '../../client/pages/profile-preview/ModuleMail.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

vi.mock('../../client/c-attachments.js', async (load) => ({
  ...(await load<object>()),
  downloadArchiveAttachment: vi.fn(),
}));

const source: AssignedMailSource = {
  id: 'mail',
  account: 'mailbox',
  profileId: 'profile',
  revision: 'mail-revision',
};
const profile: Profile = {
  ...blankProfile,
  id: source.profileId,
  revision: 3,
  name: 'Lokales Arbeitsprofil',
  accounts: [source.account],
  draft: false,
};
const attachments = [
  {
    id: 'file-original',
    name: 'Testakte.pdf',
    size: 1500,
    pdfPreview: 'ready' as const,
  },
  {
    id: 'file-text',
    name: 'LangeDateibezeichnung'.repeat(7) + '.txt',
    size: 60,
  },
];
const original: AssignedMail = {
  ...source,
  alias: 'Testpostfach',
  sender: 'Synthetischer Absender',
  address: 'sender@example.test',
  subject: 'Bestätigtes Original',
  received: '2027-01-05T10:00:00Z',
  body: 'Nachricht im Arbeitsprofil',
  ambiguous: false,
  profile: { id: source.profileId, name: profile.name },
  actions: [],
  attachments,
  omittedAttachments: 2,
};
const result: ArchiveDownload = {
  name: attachments[0].name,
  base64: 'Zml4dHVyZQ==',
};
const config = {
  locale: 'de-DE',
  namespace: 'crm',
  namespaces: { crm: enUS },
};
const firstDownload = () =>
  screen.getByRole('button', { name: 'Anhang herunterladen · Testakte.pdf' });
afterEach(() => vi.clearAllMocks());

it.each(['module', 'assigned'] as const)(
  'uses the same explicit file download in the %s original',
  async (where) => {
    const local = Promise.withResolvers<ArchiveDownload>();
    const load = vi.fn(async () => original);
    const download = vi.fn<NonNullable<OfficeClient['assignedAttachment']>>(
      () => local.promise,
    );
    const api: Partial<OfficeClient> = {
      assignedMail: load,
      assignedAttachment: download,
    };
    const element =
      where === 'module' ? (
        <ModuleMail
          api={api as OfficeClient}
          profile={profile}
          id={source.id}
          row={{ id: source.id, name: original.subject, mailSource: source }}
        />
      ) : (
        <ul>
          <AssignedMailRow
            row={original}
            profileId={profile.id}
            api={api as OfficeClient}
            t={inboxText('de-DE')}
            date={(value) => value}
          />
        </ul>
      );
    const user = userEvent.setup();
    await renderWithApp(element, config);
    if (where === 'assigned') {
      expect(load).not.toHaveBeenCalled();
      await user.click(
        screen.getByRole('button', {
          name: inboxText('de-DE')('openOriginal'),
        }),
      );
    }
    const region = within(
      await screen.findByRole('region', { name: 'Anhänge' }),
    );
    expect(load).toHaveBeenCalledExactlyOnceWith(source);
    const group = region.getByRole('button', { name: 'Anhänge' });
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(region.queryByRole('listitem')).toBeNull();
    await user.click(group);
    expect(region.getAllByRole('listitem')).toHaveLength(2);
    expect(region.getByText(attachments[1].name)).toBeVisible();
    expect(region.getByText(/1,5\s*kB/u)).toBeVisible();
    expect(region.getByText(/2 Dateien konnten/u)).toBeVisible();
    expect(region.queryByRole('link')).toBeNull();
    expect(
      region.getByRole('button', {
        name: 'Textvorschau · ' + attachments[1].name,
      }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(
      region.queryByRole('button', { name: /Vorschau.*pdf/iu }),
    ).toBeNull();
    expect(download).not.toHaveBeenCalled();

    const button = firstDownload();
    button.focus();
    await user.keyboard('{Enter}');
    expect(download).toHaveBeenCalledExactlyOnceWith(source, attachments[0].id);
    expect(region.getByRole('status')).toHaveTextContent('Anhang wird geladen');
    expect(button).toHaveFocus();
    expect(downloadArchiveAttachment).not.toHaveBeenCalled();
    await act(async () => local.resolve(result));
    expect(downloadArchiveAttachment).toHaveBeenCalledExactlyOnceWith(
      result,
      attachments[0].size,
    );
    expect(region.queryByRole('status')).toBeNull();

    download.mockRejectedValueOnce(
      new ApiClientError('Forbidden', {
        status: 403,
        method: 'POST',
        url: '/workspace/profileDesk',
      }),
    );
    await user.click(button);
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText(original.body)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Anhänge' })).toBeNull();
    expect(downloadArchiveAttachment).toHaveBeenCalledTimes(1);
  },
);

it('does not show file controls when the original has only an omitted file', async () => {
  await renderWithApp(
    <AssignedMailAttachments source={source} omitted={1} download={vi.fn()} />,
    config,
  );
  expect(screen.getByText(/Eine Datei konnte/u)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each(['blur', 'source change', 'rights withdrawal', 'unmount'] as const)(
  'ignores a pending file after %s',
  async (change) => {
    const local = Promise.withResolvers<ArchiveDownload>();
    const download = vi.fn<NonNullable<OfficeClient['assignedAttachment']>>(
      () => local.promise,
    );
    const tree = (target: AssignedMailSource) => (
      <AssignedMailAttachments
        source={target}
        files={attachments}
        download={download}
      />
    );
    const user = userEvent.setup();
    const app = await renderWithApp(tree(source), config);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Anhänge' }));
    await user.click(firstDownload());
    expect(download).toHaveBeenCalledExactlyOnceWith(source, attachments[0].id);
    switch (change) {
      case 'blur':
        act(() => window.dispatchEvent(new Event('blur')));
        break;
      case 'source change':
        app.rerender(tree({ ...source, id: 'different-mail' }));
        break;
      case 'rights withdrawal':
        act(() => withdrawTrialAccess(source.profileId));
        expect(screen.queryByText(attachments[0].name)).toBeNull();
        expect(screen.getByRole('alert')).toHaveTextContent(
          'derzeit nicht verfügbar',
        );
        break;
      case 'unmount':
        app.unmount();
        break;
    }
    await act(async () => local.resolve(result));
    expect(downloadArchiveAttachment).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  },
);

it('checks the returned filename and keeps the failed file individually retryable', async () => {
  const user = userEvent.setup();
  const download = vi
    .fn<NonNullable<OfficeClient['assignedAttachment']>>()
    .mockResolvedValueOnce({ ...result, name: 'Wrong file.pdf' })
    .mockResolvedValueOnce(result);
  await renderWithApp(
    <AssignedMailAttachments
      source={source}
      files={attachments}
      download={download}
    />,
    config,
  );
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Anhänge' }));
  await user.click(firstDownload());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Versuche es erneut',
  );
  expect(downloadArchiveAttachment).not.toHaveBeenCalled();
  await user.click(firstDownload());
  expect(downloadArchiveAttachment).toHaveBeenCalledExactlyOnceWith(
    result,
    attachments[0].size,
  );
});

it('withdraws the asset names after the server refuses the download', async () => {
  const user = userEvent.setup();
  const download = vi
    .fn<NonNullable<OfficeClient['assignedAttachment']>>()
    .mockRejectedValueOnce(
      new ApiClientError('Forbidden', {
        status: 403,
        method: 'POST',
        url: '/workspace/profileDesk',
      }),
    );
  await renderWithApp(
    <AssignedMailAttachments
      source={source}
      files={attachments}
      download={download}
    />,
    config,
  );
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Anhänge' }));
  await user.click(firstDownload());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'derzeit nicht verfügbar',
  );
  expect(screen.queryByText(attachments[0].name)).toBeNull();
  expect(screen.queryByText(attachments[1].name)).toBeNull();
  expect(downloadArchiveAttachment).not.toHaveBeenCalled();
});

it('keeps attachments withdrawn across rerenders of the same original identity', async () => {
  const download = vi.fn();
  const tree = (target: AssignedMailSource) => (
    <AssignedMailAttachments
      source={{ ...target }}
      files={[...attachments]}
      download={download}
    />
  );
  const app = await renderWithApp(tree(source), config);
  act(() => withdrawTrialAccess(source.profileId));
  app.rerender(tree(source));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'derzeit nicht verfügbar',
  );
  expect(screen.queryByText(attachments[0].name)).toBeNull();
  app.rerender(tree({ ...source, revision: 'confirmed-new-original' }));
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Anhänge' }));
  expect(firstDownload()).toBeVisible();
});

it('finishes the same download across equivalent rerenders but discards a changed file list', async () => {
  const first = Promise.withResolvers<ArchiveDownload>();
  const second = Promise.withResolvers<ArchiveDownload>();
  const download = vi
    .fn<NonNullable<OfficeClient['assignedAttachment']>>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  const tree = (files = attachments) => (
    <AssignedMailAttachments
      source={{ ...source }}
      files={files.map((file) => ({ ...file }))}
      download={download}
      onUnavailable={() => undefined}
    />
  );
  const app = await renderWithApp(tree(), config);
  const user = userEvent.setup();
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Anhänge' }));
  await user.click(firstDownload());
  app.rerender(tree([...attachments].reverse()));
  expect(screen.getByRole('status')).toBeVisible();
  await act(async () => first.resolve(result));
  expect(downloadArchiveAttachment).toHaveBeenCalledExactlyOnceWith(
    result,
    attachments[0].size,
  );
  await user.click(firstDownload());
  app.rerender(tree([{ ...attachments[0], size: 1501 }, attachments[1]]));
  await act(async () => second.resolve(result));
  expect(screen.queryByRole('status')).toBeNull();
  expect(downloadArchiveAttachment).toHaveBeenCalledTimes(1);
});

it('does not open a download when its byte count differs from the original metadata', async () => {
  const { downloadArchiveAttachment: actual } = await vi.importActual<
    typeof import('../../client/c-attachments.js')
  >('../../client/c-attachments.js');
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click');
  const decode = vi.spyOn(globalThis, 'atob');
  try {
    expect(() => actual(result, attachments[0].size)).toThrow(
      'Attachment size changed',
    );
    expect(decode).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  } finally {
    decode.mockRestore();
    download.mockRestore();
  }
});

it('retries the same assigned original by keyboard and waits for a new selection after rebinding', async () => {
  const unknown = new ApiClientError('Timeout', {
    status: 408,
    method: 'POST',
    url: '/workspace/profileDesk',
  });
  const load = vi
    .fn()
    .mockRejectedValueOnce(unknown)
    .mockResolvedValueOnce(original);
  const api: Partial<OfficeClient> = { assignedMail: load };
  const tree = (row = original) => (
    <ul>
      <AssignedMailRow
        row={row}
        profileId={profile.id}
        api={api as OfficeClient}
        t={inboxText('de-DE')}
        date={(value) => value}
      />
    </ul>
  );
  const app = await renderWithApp(tree(), config);
  const user = userEvent.setup();
  const opener = () =>
    screen.getByRole('button', { name: inboxText('de-DE')('openOriginal') });
  expect(opener()).toHaveAccessibleDescription(
    original.subject + ' ' + original.sender + ' · ' + original.received,
  );
  opener().focus();
  await user.keyboard('{Enter}');
  const retry = await screen.findByRole('button', {
    name: inboxText('de-DE')('retry'),
  });
  retry.focus();
  await user.keyboard('{Enter}');
  expect(
    await screen.findByText(
      inboxText('de-DE')('assigned') + ' ' + profile.name,
    ),
  ).toHaveFocus();
  expect(load.mock.calls).toEqual([[source], [source]]);
  app.rerender(tree({ ...original, revision: 'later-revision' }));
  expect(opener()).toBeVisible();
  expect(screen.queryByText(original.body)).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});

it('omits ambiguous native file IDs without hiding distinct attachments', async () => {
  const download = vi.fn();
  await renderWithApp(
    <AssignedMailAttachments
      source={source}
      files={[
        attachments[0],
        { ...attachments[0], name: 'Conflicting private filename.pdf' },
        attachments[1],
      ]}
      download={download}
    />,
    config,
  );
  expect(screen.queryByText(attachments[0].name)).toBeNull();
  expect(screen.queryByText('Conflicting private filename.pdf')).toBeNull();
  expect(screen.getByText(attachments[1].name)).toBeVisible();
  expect(
    screen.getAllByRole('button', { name: /Anhang herunterladen/u }),
  ).toHaveLength(1);
  expect(screen.getByText(/2 Dateien konnten/u)).toBeVisible();
  expect(download).not.toHaveBeenCalled();
});

it('releases the isolated object URL when the browser refuses to start the download', async () => {
  const { downloadArchiveAttachment: actual } = await vi.importActual<
    typeof import('../../client/c-attachments.js')
  >('../../client/c-attachments.js');
  const createObjectURL = vi.fn(() => 'blob:synthetic');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    },
  );
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementationOnce(() => {
      throw Error('Synthetic download refusal');
    });
  try {
    expect(() => actual({ ...result, base64: 'Zg==' }, 1)).toThrow(
      'Synthetic download refusal',
    );
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic');
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('renders text as inert content, closes it on revocation and never implicitly saves it', async () => {
  const content = '<b>Original</b>';
  const file = { id: 'attachment', name: 'original.csv', size: content.length };
  const download = vi.fn(async () => ({
    name: file.name,
    base64: btoa(content),
  }));
  await renderWithApp(
    <AssignedMailAttachments
      source={source}
      files={[file]}
      download={download}
    />,
    config,
  );
  const user = userEvent.setup();
  const open = screen.getByRole('button', { name: /Textvorschau/ });
  await user.click(open);
  expect(await screen.findByText(content)).toBeVisible();
  expect(download).toHaveBeenCalledExactlyOnceWith(source, file.id);
  act(() => withdrawTrialAccess(source.profileId));
  expect(screen.queryByText(content)).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
  expect(downloadArchiveAttachment).not.toHaveBeenCalled();
});

it.each(['wrong size', 'invalid encoding', 'binary content'])(
  'rejects a text preview with %s',
  async (reason) => {
    const file = { id: 'a', name: 'test.txt', size: 1 };
    const download = async () => ({
      name: file.name,
      base64: btoa(
        reason === 'wrong size'
          ? 'ab'
          : String.fromCharCode(reason === 'invalid encoding' ? 255 : 0),
      ),
    });
    await renderWithApp(
      <AssignedMailAttachments
        source={source}
        files={[file]}
        download={download}
      />,
      config,
    );
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /Textvorschau/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Textvorschau nicht verfügbar',
    );
    expect(downloadArchiveAttachment).not.toHaveBeenCalled();
  },
);
