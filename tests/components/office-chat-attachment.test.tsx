import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OfficeChat, { type ChatApi } from '../../client/office-chat/index.js';

afterEach(cleanup);
const button = (name: string) => screen.getByRole('button', { name });
async function start(kind: 'specialist' | 'general', allowed?: boolean) {
  const chats = [
    {
      kind,
      id: 'a',
      profile: 'Eins',
      name: 'Gespräch',
      textAttachment: allowed,
    },
  ];
  const list = vi.fn<ChatApi['list']>().mockResolvedValue(chats);
  const send = vi
    .fn<ChatApi['send']>()
    .mockResolvedValue([
      { id: 'b', role: 'user', text: 'Frage', attachmentName: 'A.txt' },
    ]);
  const api = { list, history: async () => [], send };
  const { container } = render(
    <OfficeChat language='de' logout={() => {}} api={api} />,
  );
  fireEvent.change(await screen.findByRole('textbox'), {
    target: { value: 'Frage' },
  });
  const input = container.querySelector('input[type="file"]');
  function choose(
    name = 'A.txt',
    raw: Uint8Array = new TextEncoder().encode('<a>Beispiel</a>'),
  ) {
    const file = new File([raw.slice().buffer], name, { type: 'text/plain' });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => raw.buffer,
    });
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: { files: [file] },
    });
  }
  return { list, send, input, choose };
}
it.each(['general', 'specialist'] as const)(
  'requires separate confirmation on %s and permits removal',
  async (kind) => {
    const { choose, send } = await start(kind, true);
    choose();
    await screen.findByText('<a>Beispiel</a>');
    expect(screen.queryByRole('link')).toBeNull();
    expect(button('Senden')).toBeDisabled();
    fireEvent.click(button('Text entfernen'));
    expect(screen.queryByText('A.txt')).toBeNull();
    choose();
    await screen.findByText('A.txt');
    fireEvent.click(button('Text beifügen'));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(button('Senden'));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0][4]).toEqual({
      name: 'A.txt',
      text: '<a>Beispiel</a>',
      confirmed: true,
    });
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
    expect(screen.queryByText('<a>Beispiel</a>')).toBeNull();
    expect(screen.getByText('A.txt')).toBeVisible();
  },
);
it('fails closed without file permission or if it is revoked after confirmation', async () => {
  expect((await start('general')).input).toBeNull();
  cleanup();
  const { list, send, choose } = await start('specialist', true);
  choose();
  fireEvent.click(await screen.findByRole('button', { name: 'Text beifügen' }));
  list.mockResolvedValue([
    { kind: 'specialist', id: 'a', profile: 'Eins', name: 'Gespräch' },
  ]);
  fireEvent.click(button('Senden'));
  await screen.findByRole('alert');
  expect(screen.queryByText('A.txt')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
it.each([
  ['A.pdf', [65]],
  ['A:Z.txt', [65]],
  ['A.txt', [255]],
  ['A.txt', [66, 0]],
  ['A.txt', new Array<number>(8193).fill(65)],
] as const)('discards invalid text %s', async (name, bytes) => {
  const { choose, send } = await start('general', true);
  choose(name, new Uint8Array(bytes));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Text beifügen' })).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
