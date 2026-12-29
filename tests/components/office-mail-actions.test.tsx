import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  MailProposal,
  Tools,
} from '../../client/pages/settings/office-mail-actions.js';
import { previewConfig } from '../../client/pages/settings/office-preview-config.js';
import { chooseTransferOption } from './helpers/transfer-select.js';

it('revises the mail proposal when changing the original format and keeps the selected format ID', async () => {
  const user = userEvent.setup();
  const hold = vi.fn();
  const save = vi.fn();
  render(
    <MailProposal
      action={{ index: 1, event: false }}
      letter={{
        id: 'synthetic-mail',
        address: 'synthetic@example.test',
        subject: 'Bestellung',
        sent: false,
      }}
      sample={previewConfig({
        num: 'K-17',
        code: 'PO 4719',
        pattern: '{Kundennummer}.{Endung}',
      })}
      results={[]}
      hold={hold}
      later={vi.fn()}
      partial={vi.fn()}
      restart={vi.fn()}
      save={save}
      close={vi.fn()}
    />,
  );
  const picker = screen.getByRole('combobox', { name: 'Original' });
  const previous = screen.getByRole('button', { name: /übernehmen/u });
  const revision = previous.getAttribute('data-v');
  await chooseTransferOption(user, picker, 'Geschützt');
  expect(picker).toHaveTextContent('Geschützt');
  expect(hold).toHaveBeenLastCalledWith(expect.objectContaining({ format: 3 }));
  expect(screen.getByRole('alert')).toHaveTextContent('Beleg gesperrt');
  expect(previous).not.toBeInTheDocument();

  await chooseTransferOption(user, picker, 'Scan');
  expect(hold).toHaveBeenLastCalledWith(expect.objectContaining({ format: 2 }));
  expect(
    screen.getByRole('button', { name: /übernehmen/u }),
  ).not.toHaveAttribute('data-v', revision);
  expect(save).not.toHaveBeenCalled();
});

it('executes a prepared preview once and withdraws it when the source changes', async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  const hold = vi.fn();
  const props = {
    action: { index: 5, event: false },
    letter: {
      id: 'M-82',
      address: 'north@example.test',
      subject: 'North order',
      sent: false,
    },
    sample: previewConfig({
      num: 'K-17',
      code: 'PO 4719',
      pattern: '{Kundennummer}.{Endung}',
    }),
    results: [],
    hold,
    later: vi.fn(),
    partial: vi.fn(),
    restart: vi.fn(),
    save,
    close: vi.fn(),
  };
  const { rerender } = render(<MailProposal {...props} />);
  await user.dblClick(screen.getByRole('button', { name: /übernehmen/u }));
  expect(save).toHaveBeenCalledTimes(1);
  const old = hold.mock.lastCall?.[0];
  rerender(
    <MailProposal
      {...props}
      letter={{ ...props.letter, id: 'M-83', address: 'south@example.test' }}
      stored={old}
    />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Stand geändert');
  expect(screen.queryByText(/north@example.test/u)).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /übernehmen/u }),
  ).not.toBeInTheDocument();
  expect(hold).toHaveBeenLastCalledWith(undefined);

  rerender(
    <MailProposal {...props} sample={{ ...props.sample, write: '0' }} />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Quelle nicht freigegeben',
  );
  expect(screen.queryByText(/north@example.test/u)).not.toBeInTheDocument();
  expect(save).toHaveBeenCalledTimes(1);
});

it('returns from a multi-message prompt to the action and clears the old selection', async () => {
  const user = userEvent.setup();
  const start = vi.fn();
  const isolate = vi.fn();
  const props = {
    config: previewConfig({}),
    text: '',
    sent: false,
    start,
    isolate,
  };
  const { rerender } = render(<Tools {...props} ids={['M-82', 'M-83']} />);
  const action = screen.getByRole('button', { name: 'Anhänge ablegen' });
  await user.click(action);
  expect(screen.getByRole('button', { name: 'M-82' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(action).toHaveFocus();
  expect(
    screen.queryByRole('button', { name: 'M-82' }),
  ).not.toBeInTheDocument();

  await user.click(action);
  rerender(<Tools {...props} ids={['M-83', 'M-84']} />);
  expect(
    screen.queryByRole('button', { name: 'M-82' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'M-84' }),
  ).not.toBeInTheDocument();
  expect(start).not.toHaveBeenCalled();
  expect(isolate).not.toHaveBeenCalled();
});

it('returns from a message choice to the extra action and then to More', async () => {
  const user = userEvent.setup();
  const start = vi.fn();
  const isolate = vi.fn();
  const heldIds = ['M-82', 'M-83'];
  const config = previewConfig(
    {},
    {
      'a1.batch': '1',
      'a2.batch': '1',
      'a3.batch': '1',
      'a5.batch': '1',
    },
  );
  const { rerender } = render(
    <Tools
      config={config}
      ids={heldIds}
      text=''
      sent={false}
      start={start}
      isolate={isolate}
    />,
  );
  const more = screen.getByRole('button', { name: 'Mehr' });
  await user.click(more);
  const action = screen.getByRole('button', { name: 'Weiterleiten' });
  expect(action).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: 'M-82' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(action).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(more).toHaveFocus();
  expect(more).toHaveAttribute('aria-expanded', 'false');

  await user.click(more);
  await user.click(screen.getByRole('button', { name: 'Weiterleiten' }));
  rerender(
    <Tools
      config={config}
      ids={['M-83', 'M-84']}
      text=''
      sent={false}
      start={start}
      isolate={isolate}
    />,
  );
  rerender(
    <Tools
      config={config}
      ids={heldIds}
      text=''
      sent={false}
      start={start}
      isolate={isolate}
    />,
  );
  expect(screen.queryByRole('button', { name: 'M-82' })).toBeNull();
  expect(start).not.toHaveBeenCalled();
  expect(isolate).not.toHaveBeenCalled();
});

it('closes the language chooser before cancelling the reply preview', async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const save = vi.fn();
  render(
    <MailProposal
      action={{ index: 5, event: false }}
      letter={{
        id: 'm',
        subject: 'Synthetische Antwort',
        address: 'archive@example.test',
        sent: false,
      }}
      sample={previewConfig({
        num: 'K-17',
        code: 'PO 4719',
        pattern: '{Kundennummer}.{Endung}',
      })}
      results={[]}
      hold={vi.fn()}
      later={vi.fn()}
      partial={vi.fn()}
      restart={vi.fn()}
      save={save}
      close={close}
    />,
  );
  const language = screen.getByRole('combobox', { name: 'Sprache' });
  await user.click(language);
  expect(await screen.findByRole('listbox')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(language).toHaveFocus();
  expect(close).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  expect(close).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});
