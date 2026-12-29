import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FlowMappingRow } from '../../client/pages/settings/office-mapping-flow.js';
import { mappingOptions } from '../../client/pages/settings/office-mapping-options.js';
import { openTransferSelect } from './helpers/transfer-select.js';

const longField = 'DokumentFreigabedatumMitLangemHistorischemNamen'.repeat(4);
const longTable = 'ProjektpruefungMitSehrLangemTabellennamen'.repeat(4);
const field = {
  id: 'release',
  name: longField,
  type: 'Datum',
  read: true,
  write: true,
};
const table = {
  id: 'projects',
  name: longTable,
  kind: 'Eigene Tabelle',
  fields: [field],
};
const original = { source: '', table: longTable, field: '' };

it('links review findings to the mapping control and preserves the draft when the option becomes unavailable', async () => {
  const update = vi.fn();
  const user = userEvent.setup();
  const example = (read: boolean) => (
    <FlowMappingRow
      row={original}
      index={0}
      disabled={false}
      waiting={false}
      menu={mappingOptions(
        [],
        [{ ...table, fields: [{ ...field, read }] }],
        false,
      )}
      tables={[]}
      copy={(_, english) => english}
      update={update}
      issues={{ field: 'Choose a writable field.' }}
    />
  );
  const view = render(example(true));
  const group = screen.getByRole('group', { name: 'Mapping 1' });
  const target = () =>
    within(group).getByRole('combobox', { name: 'Target column' });
  expect(target()).toHaveAccessibleDescription(
    'Target column · Choose a writable field.',
  );
  expect(target()).toHaveAttribute('aria-invalid', 'true');
  await openTransferSelect(user, target());
  const option = await screen.findByRole('option', { name: longField });
  await user.keyboard('{Escape}');
  expect(target()).toHaveFocus();
  expect(option).not.toBeVisible();
  expect(update).not.toHaveBeenCalled();

  view.rerender(example(false));
  expect(target()).toBeDisabled();
  expect(original).toEqual({ source: '', table: longTable, field: '' });
});
