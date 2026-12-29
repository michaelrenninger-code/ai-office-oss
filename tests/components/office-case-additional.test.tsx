import { openTransferSelect } from './helpers/transfer-select.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { TableDraft } from '../../client/pages/settings/office-table-draft.js';
import type {
  Column,
  Table,
  useOfficeProfile,
} from '../../client/pages/settings/use-office-profile.js';

const probe = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
  useCrmApi: () => probe,
}));
vi.mock('../../client/components/office/office-date.js', () => ({
  OfficeDate: (props: {
    'aria-label': string;
    value: string;
    onChange: (s: string) => void;
  }) => (
    <input
      aria-label={props['aria-label']}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
    />
  ),
}));

it('P05 reopens the table with only the unused deadline and preserves the previous binding', async () => {
  const user = userEvent.setup();
  const next = 'db838000-0000-4000-8000-000000000002';
  const first = 'db838000-0000-4000-8000-000000000001';
  const options: NonNullable<Column['options']> = {
    visible: ['Leitung'],
    recordValue: '2027-04-04',
    fieldEN: 'response',
    legacy: false,
    choices: '',
    mandatory: false,
    currency: '',
    initial: '',
    relation: '',
  };
  const table: Table = {
    id: 'area',
    name: 'Antrag',
    restricted: 'Eigentümer',
    kind: 'Eigene Tabelle',
    fields: [
      {
        id: first,
        name: 'Antwort',
        type: 'Datum',
        read: true,
        write: false,
        options,
      },
      {
        id: next,
        name: 'Erinnerung',
        type: 'Datum',
        read: true,
        write: false,
        options: { ...options, fieldEN: 'notice' },
      },
      {
        id: 'ref',
        name: 'Fristfeld',
        type: 'Text',
        read: true,
        write: false,
        options: {
          ...options,
          fieldEN: 'case.deadlineField',
          recordValue: first,
        },
      },
    ],
  };
  const save = vi.fn().mockResolvedValue(true);
  const profile = {
    data: {
      profileId: 'profile',
      role: 'Eigentümer',
      canReadTables: true,
      revision: 6,
    },
    save,
    tables: [table],
    busy: false,
  } as unknown as ReturnType<typeof useOfficeProfile>;
  const close = vi.fn();
  probe.mockResolvedValue({ data: { revision: 6, fields: 16 } });
  await renderWithApp(
    <TableDraft
      current={table}
      preset={table.name}
      profile={profile}
      close={close}
    />,
    { namespace: 'crm', namespaces: { crm: enUS } },
  );
  await user.click(
    screen.getByRole('button', { name: 'Link a deadline to a case' }),
  );

  const deadlines = await openTransferSelect(
    user,
    screen.getByRole('combobox', { name: 'Deadline field' }),
  );
  expect(deadlines.getByRole('option', { name: /Erinnerung/ })).toBeTruthy();
  expect(deadlines.queryByRole('option', { name: /Antwort/ })).toBeNull();
  await user.keyboard('{Escape}');
  const values = {
    Case: 'R-4',
    Purpose: 'Review',
    'Document ID': 'A-1',
    Location: 'Page 4',
    Version: '2',
    'Evidence date': '2025-03-01',
    'Access expires on': '2099-01-01',
  };
  for (const [key, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(key), { target: { value } });
  }
  await user.click(screen.getByRole('button', { name: 'Prepare case fields' }));
  expect(screen.getByText('R-4')).toBeTruthy();
  const confirm = screen.getByRole('button', { name: 'Übernehmen' });
  expect(confirm.hasAttribute('disabled')).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Edit mapping' }));
  expect(screen.getByDisplayValue('R-4')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Prepare case fields' }));
  await user.click(screen.getByRole('button', { name: 'Struktur prüfen' }));
  expect(save).not.toHaveBeenCalled();
  await user.click(confirm);
  expect(close).toHaveBeenCalledTimes(1);
  const fields = save.mock.calls[0][0].tables[0].fields;

  expect(fields.slice(0, table.fields.length)).toEqual(table.fields);
  expect(fields).toContainEqual(
    expect.objectContaining({
      options: expect.objectContaining({
        fieldEN: 'case.' + next + '.deadlineField',
        recordValue: next,
      }),
    }),
  );
});
