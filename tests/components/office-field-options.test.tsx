import userEvent from '@testing-library/user-event';
import { chooseTransferValue } from './helpers/transfer-select.js';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { Options } from '../../client/pages/settings/office-table-draft.js';
import type { FieldOptions } from '../../client/pages/settings/use-office-profile.js';

vi.mock('../../client/pages/settings/office-b-editor.js', () => ({
  useOfficeDialogText: () => (german: string) => german,
}));

const options: FieldOptions = {
  fieldEN: '',
  choices: '',
  currency: '',
  relation: '',
  mandatory: false,
  initial: '',
  recordValue: '',
  visible: ['Leitung'],
  legacy: false,
};
const field = { id: 'field', name: 'Feld', read: true, write: true };

it('T02 edits and reorders a selected option while preserving its UUID', () => {
  const azure = '08c2d793-41ac-4388-aa2c-4c49402228cb';
  const amber = 'c96a1344-7f78-454d-ae23-8c43c156a9d8';
  const initial: FieldOptions = {
    ...options,
    choices: 'Blau, Gelb',
    recordValue: 'Blau',
    selection: {
      version: 1,
      items: [
        { id: azure, label: 'Blau' },
        { id: amber, label: 'Gelb' },
      ],
      initialIds: [],
      recordIds: [azure],
    },
  };
  const onChange = vi.fn();
  function Editor() {
    const [value, setValue] = useState(initial);
    return (
      <Options
        field={{ ...field, type: 'Auswahlliste', options: value }}
        change={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Editor />);
  fireEvent.change(screen.getByLabelText('Optionsname 1'), {
    target: { value: 'Azur' },
  });
  expect(screen.getByLabelText('Datensatzwert')).toHaveAttribute(
    'data-value',
    azure,
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'Nach oben' })[1]);
  expect(onChange.mock.lastCall?.[0]).toMatchObject({
    choices: 'Gelb, Azur',
    recordValue: 'Azur',
    selection: {
      items: [
        { id: amber, label: 'Gelb' },
        { id: azure, label: 'Azur' },
      ],
      recordIds: [azure],
    },
  });
});

it('T02 sends the relationship target UUID and mirrors only its current label', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <Options
      field={{ ...field, type: 'Beziehung', options }}
      change={onChange}
      relationTargets={[{ id: 'allowed-table', name: 'Fachziel' }]}
    />,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Zieltabelle' }),
    'allowed-table',
  );
  expect(onChange).toHaveBeenCalledWith({
    ...options,
    relationTableId: 'allowed-table',
    relation: 'Fachziel',
  });
});
