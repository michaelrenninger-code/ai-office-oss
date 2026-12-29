import userEvent from '@testing-library/user-event';
import { chooseTransferValue } from './helpers/transfer-select.js';
import { render, screen, fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ComponentProps, ReactNode } from 'react';
import { TableEdit } from '../../client/pages/settings/office-table-edit.js';
const query = vi.hoisted(() => vi.fn());
vi.mock('#components/crm/api', () => ({
  useCrmText: () => ({ text: (key: string) => key }),
  useCrmQuery: query,
}));
vi.mock('../../client/pages/settings/office-recipe-sources.js', () => ({
  Panel: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
}));
vi.mock('../../client/pages/settings/office-table-draft.js', () => ({
  Options: ({ change }: { change: (value: object) => void }) => (
    <button onClick={() => change({ initial: '4', recordValue: '1' })}>
      Change options
    </button>
  ),
}));
function openField(active: boolean, legacy = false, profileId = 'p') {
  const field = {
    id: 'a',
    name: 'Menge',
    type: 'Ganzzahl',
    read: true,
    write: true,
    options: { initial: '0', recordValue: '1' },
  };
  const table = {
    id: 't',
    name: 'Lager',
    fields: [field],
    kind: 'Eigene Tabelle',
  };
  const binding = legacy ? undefined : { table: 't', field: 'a' };
  query.mockReturnValue({
    data: [
      {
        flowId: 'v',
        revision: 2,
        active,
        definition: {
          name: 'Bestand',
          profileId,
          mapping: [{ source: 'x', table: 'Lager', field: 'Menge', binding }],
        },
      },
    ],
  });
  const save = vi.fn().mockResolvedValue(true);
  const profile = {
    tables: [table],
    data: { profileId: 'p', revision: 4, model: {} },
    save,
  } as unknown as ComponentProps<typeof TableEdit>['profile'];
  render(
    <TableEdit profile={profile} table={table} field={field} close={vi.fn()} />,
  );
  const saveButton = screen.getByRole('button', {
    name: 'Speichern',
  }) as HTMLButtonElement;
  const user = userEvent.setup();
  const setType = (value: string) =>
    chooseTransferValue(user, screen.getByRole('combobox'), value);
  return { save, saveButton, setType };
}
it('permits an ID-bound rename but flags the active version before incompatible edits', async () => {
  const { saveButton, setType, save } = openField(true);
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Anzahl' },
  });
  expect(saveButton.disabled).toBe(false);
  await setType('Dezimalzahl');
  expect(saveButton.disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('Bestand · r2');
  fireEvent.click(saveButton);
  expect(save).not.toHaveBeenCalled();
  await setType('Ganzzahl');
  expect(saveButton.disabled).toBe(false);
  fireEvent.click(screen.getByText('Change options'));
  expect(saveButton.disabled).toBe(true);
});
it('keeps active name-only mappings attached to the original label', () => {
  expect(openField(true, true).saveButton.disabled).toBe(true);
});
it('keeps inactive references informational and separates value edits from conversions', async () => {
  const { saveButton, setType } = openField(false);
  await setType('Dezimalzahl');
  expect(saveButton.disabled).toBe(false);
  fireEvent.click(screen.getByText('Change options'));
  expect(saveButton.disabled).toBe(true);
  await setType('Ganzzahl');
  expect(saveButton.disabled).toBe(false);
});
it('ignores a matching field ID on a different profile', async () => {
  const { saveButton, setType } = openField(true, false, 'other');
  await setType('Dezimalzahl');
  expect(saveButton.disabled).toBe(false);
});
