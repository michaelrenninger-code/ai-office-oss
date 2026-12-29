import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { BusinessRecords } from '../../client/pages/settings/office-business-records.js';

const recordId = 'c0dd87e8-2104-43c0-9ba7-1cb7ba71f636';
const longName = 'GeschäftsdatensatzMitAusführlicherSynthetischerBezeichnung';
const longValue = 'ProjektbeschreibungMitSehrLangemEinzelwert'.repeat(8);
const table = {
  id: 'table',
  name: 'Projects',
  canWrite: false,
  fields: [{ id: 'field', name: 'Notes', type: 'Text', writable: false }],
};
vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useEvidenceQuery: (request: string) => ({
    data: {
      profileId: 'profile',
      tables: [table],
      schemaRevision: 1,
      ...(request.includes('tableId=') && {
        table,
        count: 1,
        rows: [
          {
            id: recordId,
            name: longName,
            revision: 1,
            values: { field: longValue },
          },
        ],
      }),
    },
    accessScope: 'synthetic-access',
  }),
}));

it('returns from a technical identifier to the record and then to the original row action', async () => {
  const user = userEvent.setup();
  await renderWithApp(
    <BusinessRecords
      profileId='profile'
      locale='en-US'
      tableId={table.id}
      selectTable={vi.fn()}
      recordLink={() => '?record=open'}
      accessGeneration={{ current: 0 }}
      renderReport={() => null}
    />,
    {
      locale: 'en-US',
      application: { namespace: 'crm', resources: enUS },
      fetch: answerApi(() => new Response(null, { status: 404 })),
    },
  );

  const [opener] = await screen.findAllByRole('button', {
    name: 'Actions for ' + longName,
  });
  await user.click(opener);
  await user.click(await screen.findByRole('menuitem', { name: 'View' }));
  const detail = await screen.findByRole('region', { name: longName });
  const heading = within(detail).getByRole('heading', { name: longName });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(within(detail).getByText(longValue)).toBeVisible();
  expect(within(detail).queryByText(recordId)).toBeNull();

  const technical = within(detail).getByRole('button', { name: /record ID/i });
  await user.click(technical);
  expect(within(detail).getByText(recordId)).toBeVisible();
  await user.keyboard('{Escape}');
  expect(technical).toHaveFocus();
  expect(technical).toHaveAttribute('aria-expanded', 'false');

  await user.keyboard('{Escape}');
  expect(detail).not.toBeInTheDocument();
  const [returned] = screen.getAllByRole('button', {
    name: 'Actions for ' + longName,
  });
  expect(returned).toHaveFocus();
});
