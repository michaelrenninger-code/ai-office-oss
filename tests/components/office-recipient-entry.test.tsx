import { chooseTransferValue } from './helpers/transfer-select.js';
// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeRecipientEntry } from '../../client/components/crm/office-recipient-entry.js';
import { recipientDraftText } from '../../client/locales/office-recipient-draft.js';

const state = vi.hoisted(() => ({
  user: 'alice',
  can: true,
  revision: 1,
  api: vi.fn(),
}));
vi.mock('@nocobase/app-plugin-authorization/client', async (load) => ({
  ...(await load<object>()),
  useCan: () => ({ can: state.can }),
  useAuthorizationRevision: () => state.revision,
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useMetadata: () => ({
    data: {
      userId: 'alice',
      permissions: { companies: { read: true }, contacts: { read: true } },
    },
  }),
  useCrmText: () => ({ language: 'de', text: (key: string) => key }),
  useLiveSessionUserId: () => state.user,
  useCrmApi: () => state.api,
}));
afterEach(cleanup);
it('drops open recipient data after a mandate, permission or user change and never expands an empty CRM page', async () => {
  const user = userEvent.setup();
  const text = recipientDraftText('de');
  const entry = (id: string) => (
    <MemoryRouter>
      <OfficeRecipientEntry entry='acquisition' mandateId={id} />
    </MemoryRouter>
  );
  const view = render(entry('a'.repeat(64)));
  const open = async () => {
    await user.click(screen.getByRole('button', { name: text('open') }));
    return within(await screen.findByRole('dialog'));
  };
  state.api.mockResolvedValue({
    data: { type: 'options', industries: ['industrial'], senders: [] },
  });
  expect(state.api).not.toHaveBeenCalled();
  const dialog = await open();
  await user.type(await dialog.findByLabelText(text('subject')), 'Private');
  view.rerender(entry('b'.repeat(64)));
  expect(screen.queryByDisplayValue('Private')).toBeNull();
  await open();
  state.revision++;
  view.rerender(entry('b'.repeat(64)));
  expect(screen.queryByRole('dialog')).toBeNull();
  state.can = false;
  view.rerender(entry('b'.repeat(64)));
  expect(screen.queryByRole('button')).toBeNull();
  state.can = true;
  state.user = 'bob';
  view.rerender(entry('a'.repeat(64)));
  expect(screen.queryByRole('button')).toBeNull();
  state.user = 'alice';
  view.rerender(
    <MemoryRouter>
      <OfficeRecipientEntry entry='crm' contactIds={[]} />
    </MemoryRouter>,
  );
  expect(screen.queryByRole('button')).toBeNull();
  expect(state.api).toHaveBeenCalledTimes(2);
});

it('checks the existing plan after confirmation loss instead of offering a second write', async () => {
  const user = userEvent.setup();
  const t = recipientDraftText('de');
  const contactId = crypto.randomUUID();
  const planId = crypto.randomUUID();
  const address = 'person@example.invalid';
  const sender = {
    accountId: crypto.randomUUID(),
    identityId: crypto.randomUUID(),
    address,
    mailbox: address,
  };
  state.api
    .mockReset()
    .mockResolvedValueOnce({
      data: { type: 'options', industries: ['industrial'], senders: [sender] },
    })
    .mockResolvedValueOnce({
      data: {
        type: 'review',
        planId,
        approval: 'a'.repeat(64),
        eligible: [{ id: contactId, name: 'Customer', address }],
        skipped: [],
        subject: 'Test',
        text: 'Hi',
        from: address,
      },
    })
    .mockRejectedValueOnce(new Error('Response lost'))
    .mockResolvedValueOnce({
      data: {
        type: 'receipt',
        planId,
        status: 'executed',
        drafts: [{ id: contactId, draftId: 'saved' }],
        skipped: [],
      },
    });
  render(
    <MemoryRouter>
      <OfficeRecipientEntry entry='crm' contactIds={[contactId]} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('button', { name: t('open') }));
  await user.click(await screen.findByRole('checkbox'));
  await chooseTransferValue(
    user,
    screen.getByLabelText(t('sender')),
    sender.accountId + '/' + sender.identityId,
  );
  await user.type(screen.getByLabelText(t('subject')), 'Test');
  await user.type(screen.getByLabelText(t('text')), 'Hi');
  await user.click(screen.getByRole('button', { name: t('preview') }));
  await user.click(await screen.findByRole('button', { name: t('confirm') }));
  const retry = await screen.findByRole('button', { name: t('retry') });
  expect(screen.queryByRole('button', { name: t('confirm') })).toBeNull();
  expect(screen.queryByText(address)).toBeNull();
  await user.click(retry);
  expect(await screen.findByText(t('saved') + ' · 1')).toBeTruthy();
  const commands = state.api.mock.calls.map((call) => call[2]);
  expect(commands.map((command) => command.type)).toEqual([
    'options',
    'preview',
    'confirm',
    'review',
  ]);
  expect(commands[1].selection).toEqual({
    entry: 'crm',
    industries: ['industrial'],
    contactIds: [contactId],
  });
  expect(commands[3]).toEqual({ type: 'review', planId });
});
