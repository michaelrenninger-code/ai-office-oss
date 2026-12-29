import { ApiClientError } from '@nocobase/app-client';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { AssignedMail, OfficeClient } from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import enUS from '../../client/locales/en-US.js';
import { AssignedMailRow } from '../../client/pages/assignment-preview/AssignedMailRow.js';

const t = inboxText('en-US');
const file = { id: 'f', name: 'DecemberArchive'.repeat(30) + '.txt', size: 20 };
const mail: AssignedMail = {
  id: 'mail',
  account: 'mailbox',
  revision: 'original',
  subject: 'Synthetic subject',
  sender: 'Archive',
  address: 'archive@example.test',
  alias: 'Inbox',
  received: '2027-01-05T10:00:00Z',
  ambiguous: false,
  profile: { id: 'profile', name: 'Test profile' },
  body: 'Synthetic original body',
  actions: [],
  attachments: [file],
};

it('closes the open original with Escape and keeps the containing archive open', async () => {
  const user = userEvent.setup();
  const delayed = Promise.withResolvers<AssignedMail>();
  const assignedMail = vi.fn(() => delayed.promise);
  const assignedAttachment = vi.fn();
  const api = { assignedMail, assignedAttachment } as unknown as OfficeClient;
  const dialogEscape = vi.fn();
  await renderWithApp(
    <div
      role='dialog'
      aria-label='Assigned mail'
      onKeyDown={(event) => {
        if (event.key === 'Escape') dialogEscape();
      }}
    >
      <ul>
        <AssignedMailRow
          row={mail}
          profileId={mail.profile.id}
          api={api}
          t={t}
          date={(value) => value}
        />
      </ul>
    </div>,
    { locale: 'en-US', namespace: 'crm', namespaces: { crm: enUS } },
  );
  const opener = screen.getByRole('button', { name: t('openOriginal') });
  await user.click(opener);
  expect(screen.getByRole('status')).toHaveTextContent(t('loading'));
  await act(async () => delayed.resolve(mail));
  const download = await screen.findByRole('button', {
    name: 'Download attachment · ' + file.name,
  });
  expect(download).toBeVisible();
  download.focus();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: t('openOriginal') })).toHaveFocus();
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.queryByText(mail.body)).toBeNull();
  expect(dialogEscape).not.toHaveBeenCalled();
  expect(assignedAttachment).not.toHaveBeenCalled();
});

it('moves focus to the access feedback when a checked attachment removes the original', async () => {
  const user = userEvent.setup();
  const api = {
    assignedMail: vi.fn().mockResolvedValue(mail),
    assignedAttachment: vi.fn().mockRejectedValue(
      new ApiClientError('Forbidden', {
        status: 403,
        method: 'POST',
        url: '/workspace/profileDesk',
      }),
    ),
  } as unknown as OfficeClient;
  await renderWithApp(
    <ul>
      <AssignedMailRow
        row={mail}
        profileId={mail.profile.id}
        api={api}
        t={t}
        date={(value) => value}
      />
    </ul>,
    { locale: 'en-US', namespace: 'crm', namespaces: { crm: enUS } },
  );
  await user.click(screen.getByRole('button', { name: t('openOriginal') }));
  const download = await screen.findByRole('button', {
    name: 'Download attachment · ' + file.name,
  });
  await user.click(download);

  expect(await screen.findByRole('alert')).toHaveTextContent(t('detailError'));
  expect(screen.getByText(t('detailError'))).toHaveFocus();
  expect(screen.queryByText(file.name)).toBeNull();
  expect(screen.queryByText(mail.body)).toBeNull();
  expect(screen.queryByRole('button', { name: t('retry') })).toBeNull();
});

it('returns from a replaced original to its row and requires a fresh read before showing anything', async () => {
  const user = userEvent.setup();
  const assignedMail = vi
    .fn()
    .mockResolvedValueOnce(mail)
    .mockResolvedValueOnce({
      ...mail,
      revision: 'new',
      body: '  ',
      attachments: [],
    });
  const api = {
    assignedMail,
    assignedAttachment: vi.fn(),
  } as unknown as OfficeClient;
  const tree = (row = mail) => (
    <ul>
      <AssignedMailRow
        row={row}
        profileId={mail.profile.id}
        api={api}
        t={t}
        date={(value) => value}
      />
    </ul>
  );
  const app = await renderWithApp(tree(), {
    locale: 'en-US',
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  await user.click(screen.getByRole('button', { name: t('openOriginal') }));
  const original = await screen.findByRole('region', { name: mail.subject });
  const download = await within(original).findByRole('button', {
    name: 'Download attachment · ' + file.name,
  });
  download.focus();
  app.rerender(tree({ ...mail, revision: 'new' }));

  const opener = screen.getByRole('button', { name: t('openOriginal') });
  expect(opener).toHaveFocus();
  expect(screen.queryByText(mail.body)).toBeNull();
  expect(assignedMail).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  const reopened = await screen.findByRole('region', { name: mail.subject });
  expect(
    await within(reopened).findByText('No message text is available.'),
  ).toBeVisible();
  expect(screen.queryByText(file.name)).toBeNull();
  expect(assignedMail).toHaveBeenLastCalledWith({
    id: mail.id,
    account: mail.account,
    profileId: mail.profile.id,
    revision: 'new',
  });
});
