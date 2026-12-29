import { renderWithApp } from '@nocobase/app-testing/client';
import type { ConfiguredAccess } from '@nocobase/app-plugin-authorization/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { RowActions } from '../../client/components/row-actions.js';
import { useUserAccess } from '../../client/pages/settings/accounts/use-user-access.js';

const auth = vi.hoisted(() => ({
  can: true,
  checking: false,
  error: null as Error | null,
  viewer: 'viewer' as string | undefined,
  revision: 1,
  gate: vi.fn(),
  client: { inspectConfigured: vi.fn() },
}));
vi.mock('@nocobase/app-plugin-authorization/client', async (load) => ({
  ...(await load<object>()),
  useAuthorizationClient: () => auth.client,
  useAuthorizationRevision: () => auth.revision,
  useCan: (permission: unknown, options: { enabled: boolean }) => {
    auth.gate(permission, options);
    return {
      can: options.enabled && auth.can,
      isPending: auth.checking,
      error: auth.error,
    };
  },
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useLiveSessionUserId: () => auth.viewer,
}));

const records = [
  { id: 'target+a', name: 'Synthetische Person' },
  { id: 'target-b', name: 'Synthetische Person' },
];
const received: ConfiguredAccess = {
  unrestricted: false,
  types: ['settings'],
  resources: [{ type: 'page', id: 'home' }],
  sets: [
    {
      key: 'direct',
      title: 'Rolle A',
      sources: [
        { type: 'user', id: records[0].id },
        { type: 'team', id: 'team-a' },
        { type: 'group', id: 'group-a' },
      ],
    },
    { key: 'via-audience', sources: [{ type: 'authenticated', id: '*' }] },
    { key: 'member', sources: [] },
  ],
};
beforeEach(() => {
  auth.can = true;
  auth.checking = false;
  auth.error = null;
  auth.viewer = 'viewer';
  auth.revision = 1;
  auth.gate.mockClear();
  auth.client.inspectConfigured.mockReset().mockResolvedValue(received);
});

function Rows({ locale }: { locale: string }) {
  const access = useUserAccess(records, locale, () =>
    document.getElementById('filter'),
  );
  return (
    <main style={{ width: 320 }}>
      <button id='filter' type='button'>
        Filter
      </button>
      {records.map((person, index) => (
        <RowActions
          key={person.id}
          label={`Row ${index + 1}`}
          actions={[
            access.open && {
              key: 'inspect',
              label: access.label,
              onClick: () => access.open?.(person.id),
            },
            { key: 'other', label: 'Other action', onClick: vi.fn() },
          ]}
        />
      ))}
      {access.dialog}
    </main>
  );
}

async function setup(locale = 'de-DE', entry = 'Zuweisungen ansehen') {
  const user = userEvent.setup();
  const surface = () => <Rows locale={locale} />;
  const app = await renderWithApp(surface(), {
    locale,
    strictTranslations: false,
  });
  const clickRow = async (position: number) =>
    user.click(screen.getByRole('button', { name: `Row ${position}` }));
  const open = async (position: number) => {
    await clickRow(position);
    await user.click(await screen.findByRole('menuitem', { name: entry }));
    return within(await screen.findByRole('dialog'));
  };
  return { user, open, clickRow, refresh: () => app.rerender(surface()) };
}

it('opens one scoped configured-access read, names the recipient and shows each assignment source and its limits', async () => {
  const { open, user } = await setup();
  expect(auth.gate).toHaveBeenCalledWith('unrestricted', { enabled: true });
  expect(auth.client.inspectConfigured).not.toHaveBeenCalled();
  const dialog = await open(1);
  expect(await dialog.findByText('Rolle A')).toBeVisible();
  expect(auth.client.inspectConfigured).toHaveBeenCalledExactlyOnceWith({
    type: 'user',
    id: 'target+a',
  });
  expect(dialog.getByText('Empfänger').parentElement).toHaveTextContent(
    'Synthetische Person · target+a',
  );
  for (const text of [
    'Direkt zugewiesen',
    'Über Team · team-a',
    'Geerbt über · group · group-a',
    'Alle angemeldeten Nutzer',
    'Systemstandard',
    'settings',
    'page · home',
  ])
    expect(dialog.getByText(text, { exact: true })).toBeVisible();
  expect(
    dialog.getByText(/Regeln für Aktion, Datensatz, Feld und Arbeitskontext/u),
  ).toBeVisible();
  expect(
    dialog.getByRole('link', { name: 'Einzelnen Zugriff prüfen' }),
  ).toHaveAttribute('href', '/settings/permission-check?user=target%2Ba');

  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Row 1' })).toHaveFocus();
});

it('offers no inspection during a pending, denied or failed unrestricted check', async () => {
  auth.checking = true;
  const { clickRow, refresh, user } = await setup();
  await clickRow(1);
  expect(
    screen.queryByRole('menuitem', { name: 'Zuweisungen ansehen' }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  auth.checking = false;
  auth.can = false;
  refresh();
  await clickRow(1);
  expect(
    screen.queryByRole('menuitem', { name: 'Zuweisungen ansehen' }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  auth.can = true;
  auth.error = Error('check failed');
  refresh();
  await clickRow(2);
  expect(
    screen.queryByRole('menuitem', { name: 'Zuweisungen ansehen' }),
  ).toBeNull();
  expect(auth.client.inspectConfigured).not.toHaveBeenCalled();
});

it('discards late results for another recipient and removes displayed assignments on grant or session changes', async () => {
  const first = Promise.withResolvers<ConfiguredAccess>();
  const newest = Promise.withResolvers<ConfiguredAccess>();
  auth.client.inspectConfigured
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({
      ...received,
      sets: [{ key: 'current-role', sources: [] }],
    })
    .mockReturnValueOnce(newest.promise);
  const { user, open, refresh } = await setup();
  const initial = await open(1);
  expect(initial.getByRole('status')).toBeVisible();
  await user.keyboard('{Escape}');
  const replacement = await open(2);
  expect(await replacement.findByText('current-role')).toBeVisible();
  expect(replacement.getByText('Empfänger').parentElement).toHaveTextContent(
    'target-b',
  );
  await act(async () => first.resolve(received));
  expect(replacement.queryByText('Rolle A')).toBeNull();

  auth.revision++;
  auth.checking = true;
  await act(async () => refresh());
  expect(screen.queryByText('current-role')).toBeNull();
  auth.checking = false;
  await act(async () => refresh());
  expect(screen.getByRole('status')).toHaveTextContent(
    'Zuweisungen werden geladen.',
  );
  auth.viewer = 'different-viewer';
  auth.revision++;
  await act(async () => refresh());
  await act(async () => newest.resolve(received));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Rolle A')).toBeNull();
});

it('reports a failed read without assignment data and retries only the selected account', async () => {
  auth.client.inspectConfigured
    .mockRejectedValueOnce(Error('test internal server response'))
    .mockResolvedValueOnce({
      unrestricted: false,
      resources: [],
      types: [],
      sets: [],
    });
  const { open, user } = await setup();
  const result = await open(2);
  expect(await result.findByRole('alert')).toHaveTextContent(
    'Die Zuweisungen sind derzeit nicht verfügbar.',
  );
  expect(
    result.queryByText(/test internal server response|Rolle A/u),
  ).toBeNull();
  await user.click(result.getByRole('button', { name: 'Erneut laden' }));
  expect(await result.findByText('Keine wirksamen Zuweisungen.')).toBeVisible();
  expect(
    result.getByText('Keine Ressourcen in den Zuweisungen ausgewiesen.'),
  ).toBeVisible();
  expect(auth.client.inspectConfigured.mock.calls).toEqual([
    [{ type: 'user', id: 'target-b' }],
    [{ type: 'user', id: 'target-b' }],
  ]);
});

it.each([
  ['en-US', 'View assignments', 'Effective assignments', 'Via team'],
  ['zh-CN', '查看权限分配', '生效的权限分配', '通过团队继承'],
])(
  'localizes the read-only inspector in %s',
  async (locale, entry, title, source) => {
    const { open } = await setup(locale, entry);
    const dialog = await open(1);
    expect(screen.getByRole('dialog', { name: title })).toBeVisible();
    expect(await dialog.findByText(`${source} · team-a`)).toBeVisible();
  },
);

it('closes the inspected recipient on confirmed revocation and requires a new selection after access returns', async () => {
  const { open, refresh } = await setup();
  const dialog = await open(1);
  expect(await dialog.findByText('Rolle A')).toBeVisible();
  auth.can = false;
  auth.revision++;
  await act(async () => refresh());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Rolle A')).toBeNull();

  auth.can = true;
  auth.revision++;
  await act(async () => refresh());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(auth.client.inspectConfigured).toHaveBeenCalledTimes(1);
});
