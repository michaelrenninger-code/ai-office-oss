import { renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import { CalendarPicker } from '../../client/pages/settings/office-calendar.js';

const options = {
  locale: 'de-DE',
  application: { namespace: 'crm', resources: deDE },
};

it('moves focus across months with arrow keys and commits the date separately', async () => {
  const clearProbe = vi.fn();
  function Picker() {
    const [value, setValue] = useState('2026-10-31T12:15');
    return (
      <CalendarPicker
        value={value}
        change={setValue}
        clock
        clearProbe={clearProbe}
      />
    );
  }
  await renderWithApp(<Picker />, options);
  const user = userEvent.setup();
  const selected = within(
    screen.getByRole('group', { name: 'Oktober 2026' }),
  ).getByRole('button', { name: /31\. Oktober 2026/ });
  selected.focus();
  await user.keyboard('{ArrowRight}');
  const next = within(
    screen.getByRole('group', { name: 'November 2026' }),
  ).getByRole('button', { name: /, 1\. November 2026$/ });
  expect(document.activeElement).toBe(next);
  expect(next.getAttribute('aria-pressed')).toBe('false');
  expect(clearProbe).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  expect(next.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText('Uhrzeit · 24 Stunden')).toHaveProperty(
    'value',
    '12:15',
  );
  expect(clearProbe).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText('Uhrzeit · 24 Stunden'), {
    target: { value: '' },
  });
  expect(screen.getByLabelText('Uhrzeit · 24 Stunden')).toHaveProperty(
    'value',
    '',
  );
  expect(screen.getByRole('alert')).toHaveTextContent(/Ortszeit fehlt/);
});

it('returns from a browsed month to the newly selected date and keeps the year input focused', async () => {
  const clearProbe = vi.fn();
  const change = vi.fn();
  const view = await renderWithApp(
    <CalendarPicker
      value='2026-10-12'
      change={change}
      clearProbe={clearProbe}
    />,
    options,
  );
  const user = userEvent.setup();
  const year = screen.getByRole('spinbutton', { name: 'Jahr' });
  year.focus();
  await user.clear(year);
  await user.keyboard('2028{Enter}');
  expect(screen.getByRole('group', { name: 'Oktober 2028' })).toBeTruthy();
  expect(document.activeElement).toBe(year);
  expect(change).not.toHaveBeenCalled();

  view.rerender(
    <CalendarPicker
      value='2027-03-04'
      change={change}
      clearProbe={clearProbe}
    />,
  );
  const selected = within(
    screen.getByRole('group', { name: 'März 2027' }),
  ).getByRole('button', { name: /, 4\. März 2027$/ });
  expect(selected.getAttribute('aria-pressed')).toBe('true');
  expect(selected.tabIndex).toBe(0);
  expect(year).toHaveProperty('value', '2027');
});
