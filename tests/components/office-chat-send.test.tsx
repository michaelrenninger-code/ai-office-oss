import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OfficeChat, { type ChatApi } from '../../client/office-chat/index.js';

afterEach(cleanup);
async function start(send: ChatApi['send']) {
  const api: ChatApi = {
    list: async () => [
      {
        id: 'acquisition',
        name: 'Akquise',
        profile: 'Nord',
        kind: 'specialist',
      },
      { id: 'main', name: 'Zentrale', profile: 'Nord', kind: 'general' },
    ],
    history: async () => [],
    send,
  };
  render(<OfficeChat language='de' api={api} logout={vi.fn()} />);
  await screen.findByRole('textbox');
}

const edit = (text: string) =>
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
const button = (name: string) => screen.getByRole('button', { name });
it('keeps unsent drafts separate and sends only to the selected chat', async () => {
  const send = vi
    .fn<ChatApi['send']>()
    .mockResolvedValue([{ id: 'reply', role: 'assistant', text: 'Antwort' }]);
  await start(send);
  edit('Hauptfrage');
  fireEvent.click(button('Akquise Nord'));
  expect(await screen.findByRole('textbox')).toHaveValue('');
  edit('Fachfrage');
  fireEvent.click(button('Senden'));
  await within(screen.getByRole('log')).findByText('Antwort');
  expect(screen.getByRole('log')).toHaveAttribute('aria-live', 'off');
  expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
  expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(
    'Antwort',
  );
  expect(send).toHaveBeenCalledWith(
    'acquisition',
    'Fachfrage',
    expect.any(String),
    expect.any(AbortSignal),
  );
  fireEvent.click(button('Zentrale Nord'));
  expect(await screen.findByRole('textbox')).toHaveValue('Hauptfrage');
  expect(screen.queryByText('Antwort')).toBeNull();
});
it('locks repeated submission and preserves request identity on interruption', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<ChatApi['send']>>>();
  const send = vi
    .fn<ChatApi['send']>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce([]);
  await start(send);
  edit('Anfrage');
  const field = screen.getByRole('textbox');
  fireEvent.click(button('Senden'));
  fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Warten beenden'));
  expect(send.mock.calls[0][3].aborted).toBe(true);
  fireEvent.click(button('Erneut versuchen'));
  expect(send.mock.calls[1][2]).toBe(send.mock.calls[0][2]);
  await act(async () =>
    pending.resolve([{ id: 'stale', text: 'Veraltet', role: 'assistant' }]),
  );
  expect(screen.queryByText('Veraltet')).toBeNull();
  expect(field).toHaveValue('');
});
it('keeps the input after failure and rotates the key after editing', async () => {
  const send = vi
    .fn<ChatApi['send']>()
    .mockRejectedValueOnce(new Error('internal'))
    .mockResolvedValueOnce([]);
  await start(send);
  edit('Anfrage');
  fireEvent.click(button('Senden'));
  await screen.findByRole('alert');
  expect(screen.queryByText('internal')).toBeNull();
  expect(screen.getByRole('textbox')).toHaveValue('Anfrage');
  edit('Anders');
  fireEvent.click(button('Senden'));
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
  expect(send.mock.calls[1][2]).not.toBe(send.mock.calls[0][2]);
});
