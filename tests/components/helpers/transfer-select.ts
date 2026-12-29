import { screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;

export async function openTransferSelect(user: User, trigger: HTMLElement) {
  await user.click(trigger);
  return transferOptions(trigger);
}

export async function transferOptions(trigger: HTMLElement) {
  return waitFor(() => {
    const id = trigger.getAttribute('aria-controls');
    const list = screen
      .queryAllByRole('listbox')
      .find((item) => item.id === id);
    if (!list) throw Error('The active select list is unavailable');
    return within(list);
  });
}

export async function chooseTransferOption(
  user: User,
  trigger: HTMLElement,
  name: string | RegExp,
) {
  const options = await openTransferSelect(user, trigger);
  await user.click(options.getByRole('option', { name }));
}

export async function chooseTransferValue(
  user: User,
  trigger: HTMLElement,
  value: string,
) {
  const options = await openTransferSelect(user, trigger);
  const option = options
    .getAllByRole('option')
    .find((item) => item.dataset.value === value);
  if (!option) throw Error(`No option with value "${value}"`);
  await user.click(option);
}
