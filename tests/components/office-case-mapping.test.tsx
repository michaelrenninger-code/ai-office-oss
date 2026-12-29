import { chooseTransferValue } from './helpers/transfer-select.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { TableDraft } from '../../client/pages/settings/office-table-draft.js';
import type {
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
it('P05 prepares the mapping from a native owner-only date, preserves the column and requires an explicit structure check', async () => {
  const user = userEvent.setup();
  const table: Table = {
    id: 'area',
    name: 'Antrag',
    restricted: 'Eigentümer',
    kind: 'Eigene Tabelle',
    fields: [
      {
        id: 'date',
        name: 'Antwort',
        type: 'Datum',
        read: true,
        write: false,
        options: {
          visible: ['Leitung'],
          recordValue: '2027-04-04',
          fieldEN: 'response',
          legacy: false,
          choices: '',
          mandatory: false,
          currency: '',
          initial: '',
          relation: '',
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
  probe.mockResolvedValueOnce({
    data: {
      caseFiles: [{ id: 'copy-1', name: 'Memo.pdf', version: 'a'.repeat(64) }],
    },
  });
  await user.click(
    screen.getByRole('button', { name: 'Choose a profile copy' }),
  );
  const select = await screen.findByRole('combobox', {
    name: 'Choose a profile copy',
  });
  await chooseTransferValue(user, select, 'copy-1');
  expect(
    screen.getByDisplayValue('archive:copy-1').hasAttribute('readonly'),
  ).toBe(true);
  expect(
    screen.getByDisplayValue('a'.repeat(64)).hasAttribute('readonly'),
  ).toBe(true);
  await chooseTransferValue(user, select, '');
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
  expect(fields[0]).toEqual(table.fields[0]);
  expect(fields).toContainEqual(
    expect.objectContaining({
      write: false,
      options: expect.objectContaining({
        fieldEN: 'case.deadlineField',
        recordValue: 'date',
      }),
    }),
  );
});
