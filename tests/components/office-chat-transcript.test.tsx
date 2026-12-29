import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Transcript } from '../../client/office-chat/transcript.js';
import { officeChatText } from '../../client/locales/office-chat.js';

afterEach(cleanup);
const t = officeChatText('de');
const current = {
  id: '1',
  kind: 'general',
  name: 'Zentrale',
  profile: 'Eins',
} as const;

it('renders navigation and HTML as inert text and separates paragraphs', () => {
  const text =
    '[Öffnen](/settings)\n\n<iframe src="/settings"></iframe>\n\nhttps://example.invalid/';
  render(
    <Transcript
      t={t}
      current={current}
      messages={[{ id: 'a', text, role: 'assistant' }]}
    />,
  );
  const log = screen.getByRole('log');
  expect(
    log.querySelector('a,iframe,img,button,object,script,form'),
  ).toBeNull();
  expect(
    within(log).getByText('<iframe src="/settings"></iframe>'),
  ).toBeVisible();
  expect(within(log).getByText(t('links'))).toBeVisible();
  expect(log.querySelectorAll('article p')).toHaveLength(3);
});

it.each(['general', 'specialist'] as const)(
  'shows a contextual start and preserves the full long reply in %s',
  (kind) => {
    const chat = { ...current, kind };
    const page = render(<Transcript t={t} current={chat} messages={[]} />);
    expect(
      screen.getByText(t(kind === 'general' ? 'welcome' : 'specialist')),
    ).toBeVisible();
    const text = 'x'.repeat(15995) + ' Ende';
    page.rerender(
      <Transcript
        t={t}
        current={chat}
        messages={[{ id: 'b', text, role: 'assistant' }]}
      />,
    );
    expect(screen.getByRole('article')).toHaveTextContent(text);
    expect(screen.queryByText(t('question'))).toBeNull();
  },
);
