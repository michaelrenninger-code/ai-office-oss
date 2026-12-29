import {
  cleanup,
  render,
  screen,
  fireEvent,
  within,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OfficeChat, { type ChatApi } from '../../client/office-chat/index.js';
import { randomUUID } from 'node:crypto';

afterEach(cleanup);
const button = (name: string) => screen.getByRole('button', { name });
const question = () =>
  screen.findByRole('textbox', { name: 'Nachricht schreiben' });
const search = () => screen.getByRole('textbox', { name: 'Gespräche suchen' });
const change = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
function start() {
  const chats = [
    {
      id: 'a',
      kind: 'general',
      name: 'Zentrale',
      profile: 'Eins',
      textAttachment: true,
    },
    {
      id: 'b',
      kind: 'general',
      name: 'Zentrale',
      profile: 'Zwei',
      textAttachment: true,
    },
    ...Array.from({ length: 40 }, (_, i) => ({
      id: String(i),
      kind: 'specialist' as const,
      name: 'Planung',
      profile: 'Werk ' + (i + 1),
      textAttachment: true,
    })),
    ...['Nord', 'Süd'].map((projectName) => ({
      id: projectName,
      kind: 'specialist' as const,
      name: 'Vertrieb',
      profile: 'Eins',
      projectId: randomUUID(),
      projectName,
      textAttachment: false,
    })),
    {
      id: 'c',
      kind: 'specialist',
      name: 'Zentrale',
      profile: 'Eins',
      textAttachment: true,
    },
  ] as const;
  const list = vi.fn<ChatApi['list']>().mockResolvedValue([...chats]);
  const history = vi
    .fn<ChatApi['history']>()
    .mockImplementation(async (id) => [
      { id: '1', text: 'Antwort ' + id, role: 'assistant' },
    ]);
  const send = vi.fn<ChatApi['send']>();
  render(
    <OfficeChat
      language='de'
      logout={() => {}}
      api={{ list, history, send }}
    />,
  );
  return { list, history, chats, send };
}
it('keeps distinct same-name chats across filtering, no match and keyboard return', async () => {
  const { history } = start();
  change(await question(), 'Erste Frage');
  change(search(), 'Werk 40');
  expect(button('Planung Werk 40')).toBeVisible();
  fireEvent.click(button('Planung Werk 40'));
  expect(await question()).toHaveValue('');
  expect(screen.getByText('Antwort 39')).toBeVisible();
  change(search(), 'kein-treffer');
  expect(screen.getByRole('status')).toHaveTextContent(
    'Kein passendes Gespräch',
  );
  fireEvent.keyDown(await question(), { key: 'Escape' });
  expect(search()).toHaveFocus();
  fireEvent.keyDown(search(), { key: 'Escape' });
  expect(search()).toHaveValue('');
  fireEvent.click(button('Zentrale Zwei'));
  change(await question(), 'Zweite Frage');
  fireEvent.click(button('Zentrale Fachchat 2 · Eins'));
  expect(await question()).toHaveValue('');
  expect(within(screen.getByRole('log')).getByText('Antwort c')).toBeVisible();
  fireEvent.click(button('Zentrale Hauptchat 1 · Eins'));
  expect(await question()).toHaveValue('Erste Frage');
  expect(history.mock.calls.map(([id]) => id)).toEqual([
    'a',
    '39',
    'b',
    'c',
    'a',
  ]);
});
it('revalidates the same chat on return and discards a withdrawn text attachment before redisplay', async () => {
  const { list, chats, send } = start();
  change(await question(), 'Meine Frage');
  const file = new File(['Text'], 'A.txt', { type: 'text/plain' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => new TextEncoder().encode('Text').buffer,
  });
  fireEvent.change(document.querySelector('input[type=file]')!, {
    target: { files: [file] },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Text beifügen' }));
  fireEvent.keyDown(await question(), { key: 'Escape' });
  list.mockResolvedValue(
    chats.map((item) => ({ ...item, textAttachment: false })),
  );
  fireEvent.click(button('Zentrale Hauptchat 1 · Eins'));
  await waitFor(() => expect(screen.getByRole('alert')).toBeVisible());
  expect(screen.queryByText('A.txt')).toBeNull();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(button('Erneut versuchen'));
  expect(await question()).toHaveValue('');
  expect(document.querySelector('input[type=file]')).toBeNull();
});

it('shows project names and restores the draft and transcript of the selected project', async () => {
  const { history, list, chats } = start();
  await question();
  fireEvent.click(button('Vertrieb Eins · Nord'));
  change(await question(), 'Frage für Nord');
  expect(screen.getByText('Antwort Nord')).toBeVisible();
  fireEvent.click(button('Vertrieb Eins · Süd'));
  expect(await question()).toHaveValue('');
  expect(screen.getByText('Antwort Süd')).toBeVisible();
  fireEvent.click(button('Vertrieb Eins · Nord'));
  expect(await question()).toHaveValue('Frage für Nord');
  expect(screen.getByText('Antwort Nord')).toBeVisible();
  expect(history.mock.calls.map(([id]) => id)).toEqual([
    'a',
    'Nord',
    'Süd',
    'Nord',
  ]);
  list.mockResolvedValue(
    chats.map((chat) =>
      chat.id === 'Nord' ? { ...chat, projectName: 'Norden' } : chat,
    ),
  );
  fireEvent.keyDown(await question(), { key: 'Escape' });
  fireEvent.click(button('Vertrieb Eins · Nord'));
  expect(
    await screen.findByRole('button', { name: 'Vertrieb Eins · Norden' }),
  ).toBeVisible();
  expect(await question()).toHaveValue('Frage für Nord');
});
