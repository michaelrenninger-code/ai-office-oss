import { openTransferSelect } from './helpers/transfer-select.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import {
  DataTypes,
  TablePanel,
} from '../../client/pages/settings/office-profile.js';
import {
  useOfficeProfile,
  type Capacity,
  type Table,
} from '../../client/pages/settings/use-office-profile.js';

const profileId = 'synthetic-capacity-profile';
const tableId = '9c37a328-b478-49c0-b82f-cbeb0493c506';
const table: Table = {
  id: tableId,
  name: 'Material',
  kind: 'Eigene Tabelle',
  fields: [
    {
      id: 'existing',
      name: 'Materialnummer',
      type: 'Text',
      read: true,
      write: true,
    },
    {
      id: 'protected',
      name: 'Geschützt',
      type: 'Text',
      read: true,
      write: false,
      protected: true,
    },
    {
      id: 'hidden',
      name: 'Vertraulich',
      type: 'Text',
      read: false,
      write: false,
    },
  ],
};

function capacity(notice: Capacity['tables']['notice']): Capacity {
  const [occupied, reserved] =
    notice === 'critical' ? [112, 2] : notice === 'warning' ? [93, 3] : [94, 1];
  return {
    measuredAt: '2027-01-12T10:00:00.000Z',
    tables: { occupied: 10, reserved: 2, free: 68, limit: 80, notice: 'none' },
    fields: [
      {
        id: tableId,
        occupied,
        reserved,
        free: 120 - occupied - reserved,
        limit: 120,
        notice,
      },
    ],
  };
}

async function setup({
  value,
  fields = false,
  conflict = false,
  stock = false,
}: {
  value?: Capacity;
  fields?: boolean;
  conflict?: boolean;
  stock?: boolean;
}) {
  function Fixture({ items }: { items?: Table[] }) {
    const profile = useOfficeProfile(profileId);
    if (!profile.data) return null;
    if (stock)
      return (
        <DataTypes
          back='/settings'
          available={[]}
          profile={
            items
              ? {
                  ...profile,
                  tables: items,
                  permitted: items.map((item) => ({
                    ...item,
                    fields: item.fields.filter((f) => f.read),
                  })),
                }
              : profile
          }
        />
      );
    return (
      <TablePanel
        profile={profile}
        fields={fields}
        preset={fields ? table.name : undefined}
        presetTableId={fields ? table.id : undefined}
      >
        Synthetische Tabellen
      </TablePanel>
    );
  }
  const request = vi.fn(({ method, path }: ApiCall) => {
    if (path === 'systemSettings/officeProfile' && method === 'POST')
      return Response.json({ error: { code: 'CONFLICT' } }, { status: 409 });
    if (path === 'systemSettings/officeProfile/probe' && conflict)
      return Response.json({ error: { code: 'CONFLICT' } }, { status: 409 });
    if (path === 'systemSettings/officeProfile')
      return {
        data: {
          profileId,
          revision: 1,
          role: 'Eigentümer',
          canReadTables: true,
          model: { tables: [table], receipts: [] },
          ...(value && { capacity: value }),
        },
      };
    if (path === 'systemSettings/officeFlows') return { data: [] };
    return new Response(null, { status: 404 });
  });
  const actor = { id: 'capacity-ui-fixture', name: 'Synthetische Testperson' };
  const user = userEvent.setup();
  const app = await renderWithApp(<Fixture />, {
    locale: 'de-DE',
    strictTranslations: false,
    fetch: answerApi(request),
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: actor } }),
          subscribe: () => () => undefined,
        },
        getSession: async () => ({ data: { user: actor } }),
      });
    },
  });
  if (stock) await screen.findByRole('heading', { name: table.name });
  else await screen.findByRole('button', { name: /Material.*Eigene Tabelle/u });
  return {
    user,
    request,
    refresh: (items: Table[]) => app.rerender(<Fixture items={items} />),
  };
}

it.each([
  {
    notice: 'none',
    summary: '95 von 120 Feldern · noch 25 frei',
    percentage: undefined,
  },
  {
    notice: 'warning',
    summary: '96 von 120 Feldern · noch 24 frei',
    percentage: 80,
  },
  {
    notice: 'critical',
    summary: '114 von 120 Feldern · noch 6 frei',
    percentage: 95,
  },
] as const)(
  'shows server capacity and the $notice threshold in the data area',
  async ({ notice, summary, percentage }) => {
    const { user, request } = await setup({ value: capacity(notice) });
    const overview = within(
      screen.getByRole('region', { name: 'Kapazität im Datenbereich' }),
    );
    expect(
      overview.getByText('12 von 80 Tabellen · noch 68 frei'),
    ).toBeVisible();
    expect(overview.getByText('10 belegt · 2 reserviert')).toBeVisible();
    expect(overview.getByText(summary)).toBeVisible();
    expect(
      overview.getByText(/Gemessen am/u).querySelector('time'),
    ).toHaveAttribute('datetime', '2027-01-12T10:00:00.000Z');
    if (percentage)
      expect(
        overview.getByText(new RegExp(`Mindestens ${percentage} Prozent`, 'u')),
      ).toBeVisible();
    else expect(overview.queryByText(/Mindestens/u)).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Kapazität beim Erweitern' }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Erweitern' }));
    const extension = screen.queryByRole('region', {
      name: 'Kapazität beim Erweitern',
    });
    if (notice === 'critical')
      expect(within(extension!).getByText(summary)).toBeVisible();
    else expect(extension).toBeNull();
    expect(request.mock.calls.every(([call]) => call.method === 'GET')).toBe(
      true,
    );
  },
);

it('omits capacity entirely when the authorized response omits it', async () => {
  const { user } = await setup({});
  expect(
    screen.queryByRole('region', { name: 'Kapazität im Datenbereich' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Erweitern' }));
  expect(
    screen.queryByRole('region', { name: 'Kapazität beim Erweitern' }),
  ).toBeNull();
  expect(screen.queryByText(/reserviert|noch .* frei/u)).toBeNull();
});

it('offers the field with the same name before any conflicting write', async () => {
  const { user, request } = await setup({});
  await user.click(screen.getByRole('button', { name: 'Erweitern' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Feldname' }),
    'Materialnummer',
  );
  expect(
    screen.getByRole('combobox', { name: 'Vorhandenes Feld' }),
  ).toHaveAttribute('data-value', 'existing');
  expect(screen.getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Vorhandenes Feld öffnen' }),
  );
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Feld bearbeiten' }),
  );
  await user.click(dialog.getByRole('button', { name: 'Schließen' }));
  expect(screen.getByRole('textbox', { name: 'Feldname' })).toHaveValue(
    'Materialnummer',
  );
  expect(request.mock.calls.every(([call]) => call.method === 'GET')).toBe(
    true,
  );
});

it('keeps the count out of the working area while showing a critical extension notice', async () => {
  await setup({ value: capacity('critical'), fields: true });
  expect(
    screen.queryByRole('region', { name: 'Kapazität im Datenbereich' }),
  ).toBeNull();
  const extension = within(
    screen.getByRole('region', { name: 'Kapazität beim Erweitern' }),
  );
  expect(
    extension.getByText('114 von 120 Feldern · noch 6 frei'),
  ).toBeVisible();
});

it.each(['Struktur prüfen', 'Übernehmen'])(
  'retains the input after a conflict on %s and opens the existing field',
  async (action) => {
    const { user, request } = await setup({
      value: capacity('critical'),
      conflict: true,
    });
    await user.click(screen.getByRole('button', { name: 'Erweitern' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Feldname' }),
      'Mein Entwurf',
    );
    await user.click(screen.getByRole('button', { name: action }));
    const existing = await screen.findByRole('combobox', {
      name: 'Vorhandenes Feld',
    });
    const choices = await openTransferSelect(user, existing);
    expect(choices.queryByRole('option', { name: 'Geschützt' })).toBeNull();
    expect(choices.queryByRole('option', { name: 'Vertraulich' })).toBeNull();
    await user.click(
      choices.getByRole('option', { name: 'Materialnummer', exact: true }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Vorhandenes Feld öffnen' }),
    );
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Feld bearbeiten' }),
    );
    expect(dialog.getByDisplayValue('Materialnummer')).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Schließen' }));
    expect(screen.getByRole('textbox', { name: 'Feldname' })).toHaveValue(
      'Mein Entwurf',
    );
    expect(
      request.mock.calls.filter(([call]) => call.method === 'POST'),
    ).toHaveLength(1);
  },
);

it('follows the selected table ID through renaming and drops a removed table even when its old name is reused', async () => {
  const { user, refresh } = await setup({ stock: true });
  const card = screen
    .getByRole('heading', { name: table.name })
    .closest('section')!;
  await user.click(
    within(card).getByRole('button', { name: 'Feld hinzufügen' }),
  );
  const picker = () =>
    screen.getByRole('combobox', { name: 'Tabelle', exact: true });
  expect(picker()).toHaveAttribute('data-value', tableId);
  const reused = { ...table, id: crypto.randomUUID(), fields: [] };
  refresh([reused, { ...table, name: 'Inventar' }]);
  expect(picker()).toHaveAttribute('data-value', tableId);
  expect(picker()).toHaveTextContent('Inventar');
  expect(
    screen.getByRole('button', { name: /Materialnummer · Bearbeiten/ }),
  ).toBeVisible();
  refresh([reused]);
  expect(screen.queryByRole('combobox', { name: 'Tabelle' })).toBeNull();
  expect(screen.queryByText(/Materialnummer/)).toBeNull();
  expect(screen.getByRole('heading', { name: 'Material' })).toBeVisible();
});
