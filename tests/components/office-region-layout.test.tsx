import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ChoiceList } from '../../client/components/office/choice-list.js';
import { PageContainer } from '../../client/components/page-container.js';
import { PageHeader } from '../../client/components/page-header.js';
import { Button } from '../../client/components/ui/button.js';

it('keeps heading, action and list navigation separate even when labels are long', async () => {
  const user = userEvent.setup();
  render(
    <PageContainer>
      <PageHeader
        title={'Zugeordnete Unterlagen '.repeat(5)}
        actions={<Button>Bearbeiten</Button>}
      />
      <ChoiceList aria-label='Vorgänge' tabIndex={0}>
        <Button role='option' hidden>
          Ausgeblendet
        </Button>
        <Button role='option'>Erster Vorgang</Button>
        <Button role='option' disabled>
          Gesperrt
        </Button>
        <Button role='option'>Letzter Vorgang</Button>
      </ChoiceList>
    </PageContainer>,
  );
  expect(
    screen.getByRole('heading').closest('[data-office-region=heading]'),
  ).toBeTruthy();
  expect(
    screen
      .getByRole('button', { name: 'Bearbeiten' })
      .closest('[data-office-region=actions]'),
  ).toBeTruthy();
  const list = screen.getByRole('listbox');
  list.focus();
  await user.keyboard('{ArrowDown}');
  expect(screen.getByText('Erster Vorgang')).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(screen.getByText('Letzter Vorgang')).toHaveFocus();
  await user.keyboard('{Home}');
  expect(screen.getByText('Erster Vorgang')).toHaveFocus();
  list.focus();
  await user.keyboard('{ArrowUp}');
  expect(screen.getByText('Letzter Vorgang')).toHaveFocus();
});

it('leaves text navigation and nested lists to their own controls', async () => {
  const user = userEvent.setup();
  render(
    <ChoiceList aria-label='Bereiche'>
      <input aria-label='Filtern' defaultValue='Test' />
      <Button role='option'>Außen</Button>
      <ChoiceList aria-label='Unterbereiche'>
        <Button role='option'>Innen</Button>
        <Button role='option'>Weitere</Button>
      </ChoiceList>
    </ChoiceList>,
  );
  const filter = screen.getByRole('textbox') as HTMLInputElement;
  await user.click(filter);
  await user.keyboard('{Home}');
  expect(filter).toHaveFocus();
  expect(filter.selectionStart).toBe(0);
  screen.getByText('Innen').focus();
  await user.keyboard('{ArrowUp}');
  expect(screen.getByText('Weitere')).toHaveFocus();
});
