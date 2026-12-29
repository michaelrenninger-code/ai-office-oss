import { useState } from 'react';
import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { expect, it } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { Options } from '../../client/pages/settings/office-table-draft.js';
import { MeasuredTable } from '../../client/pages/settings/office-measurement.js';
import type {
  Column,
  FieldOptions,
} from '../../client/pages/settings/use-office-profile.js';

const stored: FieldOptions = {
  fieldEN: 'mass',
  choices: '',
  mandatory: false,
  initial: '',
  relation: '',
  legacy: false,
  visible: ['Leitung'],
  currency: '',
  recordValue: '1000',
  measure: { version: 1, original: 'kg', display: 'kg', precision: 0 },
};
const first: Column = {
  id: 'a',
  name: 'Delivery A',
  type: 'Dezimalzahl',
  read: true,
  write: false,
  options: stored,
};

function Editor() {
  const [options, setOptions] = useState(stored);
  return (
    <Options field={{ ...first, options }} change={setOptions} originalLocked />
  );
}
it('T04 edits the actual display options without changing the original, then filters unrounded amounts and totals selected rows', async () => {
  const user = userEvent.setup();
  await renderWithApp(
    <>
      <Editor />
      <MeasuredTable
        columns={[
          {
            ...first,
            options: {
              ...stored,
              measure: { ...stored.measure!, display: 't' },
            },
          },
          {
            ...first,
            id: 'b',
            name: 'Delivery B',
            options: { ...stored, recordValue: '999.99' },
          },
          { ...first, id: 'hidden', name: 'Secret', read: false },
        ]}
      />
    </>,
    { locale: 'en-US', application: { namespace: 'crm', resources: enUS } },
  );
  const original = screen.getByRole('combobox', { name: 'Original unit' });
  expect(original.hasAttribute('disabled')).toBe(true);
  const display = screen.getByRole('combobox', { name: 'Display unit' });
  const options = await openTransferSelect(user, display);
  expect(options.queryByRole('option', { name: 'm' })).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferValue(user, display, 't');
  expect(screen.getByText('Preview · 1000 kg → 1 t')).toBeTruthy();
  expect(
    (screen.getByLabelText('Datensatzwert') as HTMLInputElement).value,
  ).toBe('1000');
  await user.click(screen.getByRole('button', { name: /Compare quantities/ }));
  expect(screen.queryByText(/Secret/)).toBeNull();
  await user.click(screen.getByRole('checkbox', { name: /Delivery A/ }));
  await user.click(screen.getByRole('checkbox', { name: /Delivery B/ }));
  expect(
    screen.getByText(/Selected total \(2\) · 2 t · Rounded display/),
  ).toBeTruthy();
  const minimum = screen.getByRole('textbox', { name: /Minimum/ });
  await user.type(minimum, '1');
  expect(screen.queryByText(/Delivery B · 999/)).toBeNull();
  expect(screen.getByText(/Selected total \(1\) · 1 t/)).toBeTruthy();
  await user.type(minimum, 'x');
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByText(/Selected total/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Clear filter' }));
  expect(screen.getByText(/Delivery B · 999/)).toBeTruthy();
});

it('T04 keeps a typed minimum in the input unit while the same field changes display', async () => {
  function BoundEditor() {
    const [options, setOptions] = useState(stored);
    return (
      <>
        <Options
          field={{ ...first, options }}
          change={setOptions}
          originalLocked
        />
        <MeasuredTable
          columns={[
            { ...first, options },
            {
              ...first,
              id: 'b',
              name: 'Delivery B',
              options: { ...stored, recordValue: '999.99' },
            },
          ]}
        />
      </>
    );
  }
  const user = userEvent.setup();
  await renderWithApp(<BoundEditor />, {
    locale: 'en-US',
    application: { namespace: 'crm', resources: enUS },
  });
  await user.click(screen.getByRole('button', { name: /Compare quantities/ }));
  await user.type(screen.getByRole('textbox', { name: /Minimum.*kg/ }), '1000');
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Display unit' }),
    't',
  );
  expect(screen.getByRole('textbox', { name: /Minimum.*kg/ })).toHaveValue(
    '1000',
  );
  expect(screen.getByRole('checkbox', { name: /Delivery A/ })).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: /Delivery B/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Clear filter' }));
  expect(screen.getByRole('textbox', { name: /Minimum.*t/ })).toHaveValue('');
  expect(screen.getByRole('checkbox', { name: /Delivery B/ })).toBeVisible();
});
