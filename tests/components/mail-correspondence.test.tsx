import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useMailWorkspaceData } from '../../node_modules/@nocobase/app-plugin-mail/client/hooks/use-mail-workspace-data.js';
import {
  correspondentKey,
  sameCorrespondence,
} from '../../node_modules/@nocobase/app-plugin-mail/client/lib/mail-correspondent.js';
import type { MailMessage } from '../../node_modules/@nocobase/app-plugin-mail/client/mail-client.js';

const state = vi.hoisted(() => ({ refresh: () => {} }));
vi.mock(
  '../../node_modules/@nocobase/app-plugin-mail/client/hooks/use-mail-invalidations.js',
  () => ({
    useMailInvalidations: (fn: () => void) => {
      state.refresh = fn;
    },
  }),
);
const own = 'office@example.test',
  peer = 'buyer@example.test',
  another = 'other@example.test';
function message(id: string, from: string, to: string, accountId = 'a') {
  return {
    accountId,
    id,
    conversationId: 'shared',
    subject: 'Pricing',
    subjectCount: 5,
    from: { address: from, name: 'Same name' },
    to: [{ address: to }],
    cc: [],
    bcc: [],
    labelIds: [],
    receivedAt: '2026-01-0' + id + 'T12:00:00Z',
    folderIds: [from === own ? 'SENT' : 'INBOX'],
    read: false,
  } as unknown as MailMessage;
}
const alias = 'mail-alias@example.test';
const ownAddresses = [own, alias];
const selected = message('5', peer, own);
const reply = {
  ...message('3', alias, peer.toUpperCase()),
  folderIds: ['provider-sent-folder'],
};
const unrelated = message('4', own, another);
const otherSender = message('2', another, own);
const old = message('1', peer, own);
it('splits a shared provider thread by actual address and mailbox, including sent rows', () => {
  expect(correspondentKey(selected, ownAddresses)).toBe(
    correspondentKey(reply, ownAddresses),
  );
  for (const item of [
    otherSender,
    unrelated,
    message('5', peer, own, 'b'),
    { ...old, conversationId: 'different' },
    { ...old, from: undefined },
    { ...old, draft: true },
  ]) {
    expect(correspondentKey(selected, ownAddresses)).not.toBe(
      correspondentKey(item, ownAddresses),
    );
    expect(sameCorrespondence(selected, item, ownAddresses)).toBe(false);
  }
  expect(
    sameCorrespondence(
      selected,
      { ...unrelated, cc: [{ address: peer }] },
      ownAddresses,
    ),
  ).toBe(false);
  expect(sameCorrespondence(reply, selected, ownAddresses)).toBe(true);
  expect(sameCorrespondence(selected, old, undefined)).toBe(false);
  expect(sameCorrespondence(selected, reply, [own])).toBe(false);
  expect(
    sameCorrespondence(
      selected,
      { ...old, to: [{ address: another }] },
      ownAddresses,
    ),
  ).toBe(false);
});
function setup(provider = 'gmail') {
  const mail = {
    listMessages: vi.fn().mockResolvedValue({ items: [selected, otherSender] }),
    listConversationMessages: vi.fn(),
    getMessage: vi.fn().mockResolvedValue(selected),
    updateMessage: vi.fn(async ({ messageId }) => ({
      id: messageId,
      accountId: 'a',
      read: true,
    })),
  };
  const config = {
    mail,
    accounts: [
      { id: 'a', status: 'active', address: own, provider: { type: provider } },
    ],
    mailboxAddresses: new Map([['a', ownAddresses]]),
    messageQuery: {},
    reloadVersion: 0,
    requestError: vi.fn(),
    setError: vi.fn(),
    onFocus: vi.fn(),
  };
  const { result } = renderHook(() =>
    useMailWorkspaceData(
      config as unknown as Parameters<typeof useMailWorkspaceData>[0],
    ),
  );
  const ids = () => result.current.conversation.map((item) => item.id);
  return { result, mail, ids };
}
it('filters before marking read on open, older pages and background refresh', async () => {
  const { result, mail, ids } = setup();
  await waitFor(() => expect(result.current.messages).toHaveLength(2));
  mail.listConversationMessages
    .mockResolvedValueOnce({
      items: [reply, unrelated, selected],
      nextCursor: 'more',
    })
    .mockResolvedValueOnce({ items: [old, otherSender] })
    .mockResolvedValueOnce({
      items: [old, otherSender, reply, unrelated, selected],
    });
  act(() => result.current.selectMessage(selected));
  await waitFor(() => expect(ids()).toEqual(['3', '5']));
  act(() => result.current.loadMoreConversation());
  await waitFor(() => expect(ids()).toEqual(['1', '3', '5']));
  mail.listMessages.mockResolvedValueOnce({ items: [otherSender] });
  await act(async () => state.refresh());
  await waitFor(() =>
    expect(mail.listConversationMessages).toHaveBeenCalledTimes(3),
  );
  expect(result.current.selected?.id).toBe('5');
  expect(ids()).toEqual(['1', '3', '5']);
  expect(
    mail.updateMessage.mock.calls.map(([input]) => input.messageId).sort(),
  ).toEqual(['5']);
});
it('keeps the clicked message on a truncated thread and ignores a late prior selection', async () => {
  const { result, mail, ids } = setup();
  await waitFor(() => expect(result.current.messages).toHaveLength(2));
  let resolve!: (value: unknown) => void;
  mail.listConversationMessages
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    )
    .mockResolvedValueOnce({ items: [unrelated], nextCursor: 'more' })
    .mockResolvedValueOnce({ items: [old, selected] });
  act(() => result.current.selectMessage(otherSender));
  act(() => result.current.selectMessage(selected));
  await waitFor(() => expect(ids()).toEqual(['5']));
  await act(async () => resolve({ items: [otherSender] }));
  expect(ids()).toEqual(['5']);
  act(() => result.current.loadMoreConversation());
  await waitFor(() => expect(ids()).toEqual(['1', '5']));
  expect(
    mail.updateMessage.mock.calls.map(([input]) => input.messageId).sort(),
  ).toEqual(['5']);
});

it('never sends read mutations from the read-only office connector', async () => {
  const { result, mail, ids } = setup('office-gmail');
  await waitFor(() => expect(result.current.messages).toHaveLength(2));
  mail.listConversationMessages.mockResolvedValue({
    items: [selected, reply, unrelated],
  });
  act(() => result.current.selectMessage(selected));
  await waitFor(() => expect(ids()).toEqual(['3', '5']));
  await act(async () => state.refresh());
  expect(mail.updateMessage).not.toHaveBeenCalled();
  expect(result.current.selected?.read).toBe(false);
});

it('discards an in-flight older thread page after switching correspondents', async () => {
  const { result, mail, ids } = setup('office-gmail');
  await waitFor(() => expect(result.current.messages).toHaveLength(2));
  const pending = Promise.withResolvers<{ items: MailMessage[] }>();
  mail.listConversationMessages
    .mockResolvedValueOnce({ items: [selected, reply], nextCursor: 'more' })
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ items: [otherSender, unrelated] });

  act(() => result.current.selectMessage(selected));
  await waitFor(() => expect(ids()).toEqual(['3', '5']));
  act(() => result.current.loadMoreConversation());
  await waitFor(() => expect(result.current.loadingConversation).toBe(true));
  act(() => result.current.selectMessage(otherSender));
  await waitFor(() => expect(ids()).toEqual(['2', '4']));
  await act(async () => pending.resolve({ items: [old] }));

  expect(result.current.selected?.id).toBe(otherSender.id);
  expect(ids()).toEqual(['2', '4']);
  expect(result.current.conversationCursor).toBeUndefined();
  expect(result.current.loadingConversation).toBe(false);
});
