import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import { ClockPicker } from '../../client/pages/settings/office-calendar.js';

it('lets the keyboard browse either clock wheel without committing a new time', async () => {
  const change = vi.fn();
  await renderWithApp(<ClockPicker value='12:15' change={change} cell />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
  });
  const user = userEvent.setup();
  await user.click(
    screen.getByRole('button', { name: 'Stunde und Minute auswählen' }),
  );
  const hours = within(screen.getByRole('group', { name: 'Stunde' }));
  const minutes = within(screen.getByRole('group', { name: 'Minute' }));
  expect(
    hours.getAllByRole('button').filter((button) => button.tabIndex === 0),
  ).toEqual([hours.getByRole('button', { name: '12' })]);
  hours.getByRole('button', { name: '12' }).focus();
  await user.keyboard('{ArrowDown}{End}');
  expect(hours.getByRole('button', { name: '23' })).toHaveFocus();
  expect(hours.getByRole('button', { name: '12' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(change).not.toHaveBeenCalled();
  await user.tab();
  expect(minutes.getByRole('button', { name: '15' })).toHaveFocus();
  await user.keyboard('{Home}{ArrowDown}{Enter}');
  expect(change).toHaveBeenCalledExactlyOnceWith('12:01');
});
