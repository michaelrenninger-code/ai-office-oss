import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OfficeChat, { type ChatApi } from '../../client/office-chat/index.js';
import {
  ChatAccessChanged,
  type ChatMessage,
} from '../../client/office-chat/transport.js';

afterEach(cleanup);
const chats = [
  { id: '1', kind: 'general', name: 'Zentrale', profile: 'Eins' },
  { id: '2', kind: 'specialist', name: 'Anfragen', profile: 'Zwei' },
] as const;
const stale: ChatMessage[] = [
  { id: 'a', text: 'Vertraulich', role: 'assistant' },
];
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
function start(change: Partial<ChatApi>) {
  const api: ChatApi = {
    list: async () => [...chats],
    history: async () => [],
    send: async () => [],
    ...change,
  };
  return render(<OfficeChat language='de' api={api} logout={vi.fn()} />);
}
it('discards a late history even if the request ignores abort', async () => {
  const deferred = Promise.withResolvers<ChatMessage[]>();
  const history = vi
    .fn<ChatApi['history']>()
    .mockReturnValueOnce(deferred.promise)
    .mockResolvedValueOnce([]);
  start({ history });
  await screen.findByRole('button', { name: 'Anfragen Zwei' });
  click('Anfragen Zwei');
  expect(history.mock.calls[0][1].aborted).toBe(true);
  await act(async () => deferred.resolve(stale));
  expect(screen.queryByText('Vertraulich')).toBeNull();
  expect(screen.getByRole('log')).toHaveAccessibleName('Anfragen');
});
it('purges all drafts when access is withdrawn during a response', async () => {
  const list = vi.fn<ChatApi['list']>().mockResolvedValue([...chats]);
  const deferred = Promise.withResolvers<ChatMessage[]>();
  start({ list, send: () => deferred.promise });
  fireEvent.change(await screen.findByRole('textbox'), {
    target: { value: 'Privat' },
  });
  click('Anfragen Zwei');
  fireEvent.change(await screen.findByRole('textbox'), {
    target: { value: 'Senden' },
  });
  click('Senden');
  list.mockResolvedValue([chats[0]]);
  await act(async () => deferred.resolve(stale));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Vertraulich')).toBeNull();
  expect(screen.queryByText('Anfragen')).toBeNull();
  click('Erneut versuchen');
  expect(await screen.findByRole('textbox')).toHaveValue('');
});
it('rechecks access before rendering protected history and ignores invalid duplicates', async () => {
  const list = vi
    .fn<ChatApi['list']>()
    .mockResolvedValueOnce([...chats])
    .mockResolvedValue([chats[1], chats[1]]);
  start({ list, history: async () => stale });
  await screen.findByRole('alert');
  expect(screen.queryByText('Vertraulich')).toBeNull();
});
it('discards the previous page when restored from the browser cache', async () => {
  const history = vi
    .fn<ChatApi['history']>()
    .mockResolvedValueOnce(stale)
    .mockRejectedValueOnce(new ChatAccessChanged());
  start({ history });
  await screen.findByText('Vertraulich');
  fireEvent(window, new Event('pagehide'));
  expect(screen.queryByText('Vertraulich')).toBeNull();
  fireEvent(window, new Event('pageshow'));
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
  await screen.findByRole('alert');
  expect(screen.queryByText('Vertraulich')).toBeNull();
});
