import { apiClientToken } from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { renderWithApp } from '@nocobase/app-testing/client';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { RecordDrawerContext } from '../../client/components/crm/record-drawer.js';
import { TodayRecent } from '../../client/components/crm/today-recent.js';
import { announceDataChange } from '../../client/hooks/use-data-changes.js';

const env = vi.hoisted(() => ({
  request: vi.fn(),
  grant: true,
  checking: false,
  revision: 'access-1',
  user: 'user-1' as string | undefined,
  listeners: new Set<() => void>(),
}));
vi.mock('@nocobase/app-client', async (load) => {
  const actual = await load<typeof import('@nocobase/app-client')>();
  return {
    ...actual,
    useService: (token: unknown) => {
      if (token === apiClientToken) return { request: env.request };
      if (token === authenticationClientToken) {
        return {
          useSession: {
            subscribe: (listener: () => void) => {
              env.listeners.add(listener);
              return () => env.listeners.delete(listener);
            },
            get: () => ({
              data: env.user ? { user: { id: env.user } } : null,
            }),
          },
        };
      }
      return actual.useService(token as never);
    },
  };
});
vi.mock('@nocobase/app-plugin-authorization/client', async (load) => ({
  ...(await load<object>()),
  useCan: ({ resource }: { resource: { id: string } }) => ({
    can: resource.id === 'home' && env.grant,
    isPending: env.checking,
  }),
}));

const path = 'workspace/recentEdits';
const records = [
  { entity: 'contacts', id: 'person-1', name: 'Synthetische Person' },
  { entity: 'tasks', id: 'task-1', name: 'A'.repeat(220) },
  { entity: 'companies', id: 'company-1', name: 'Synthetische Firma' },
  { entity: 'opportunities', id: 'deal-1', name: 'Synthetische Chance' },
  { entity: 'leads', id: 'lead-1', name: 'Synthetischer Lead' },
];

beforeEach(() => {
  env.grant = true;
  env.checking = false;
  env.revision = 'access-1';
  env.user = 'user-1';
  env.request.mockReset();
  respondWith(records);
});

function reply(requestPath: string, value: unknown) {
  if (requestPath === 'workspace/accessRevision') return { data: env.revision };
  if (requestPath === path) return { data: value };
  throw new Error(`Unexpected request to ${requestPath}`);
}

function respondWith(value: unknown) {
  env.request.mockImplementation(async ({ path: requestPath }) =>
    reply(requestPath, value),
  );
}

async function setup(locale = 'de-DE') {
  const open = vi.fn();
  let queryClient!: QueryClient;
  function Wrapper() {
    queryClient = useQueryClient();
    return (
      <RecordDrawerContext.Provider
        value={{ open, close: vi.fn(), inDrawer: false }}
      >
        <main style={{ width: 320 }}>
          <TodayRecent />
        </main>
      </RecordDrawerContext.Provider>
    );
  }
  const app = await renderWithApp(<Wrapper />, { locale });
  return { app, open, queryClient, refresh: () => app.rerender(<Wrapper />) };
}

it('links the five native record types in response order and opens the first by keyboard', async () => {
  respondWith([
    { entity: 'mail', id: 'private-mail', name: 'Post' },
    { entity: 'contacts', id: '../mail', name: 'Fremder Pfad' },
    ...records,
    { entity: 'tasks', id: 'task-2', name: 'Sechster Eintrag' },
  ]);
  const user = userEvent.setup();
  const { open } = await setup();
  const group = await screen.findByRole('navigation', {
    name: 'Zuletzt bearbeitet',
  });
  const links = within(group).getAllByRole('link');
  expect(links.map((link) => link.getAttribute('href'))).toEqual(
    records.map(({ entity, id }) => `/${entity}/${id}`),
  );
  expect(links[1]).toHaveAccessibleName(`${records[1].name}, Aufgabe`);
  expect(group).not.toHaveTextContent(/Post|Fremder Pfad|Sechster Eintrag/u);
  await user.tab();
  expect(links[0]).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(open).toHaveBeenCalledExactlyOnceWith('contacts', 'person-1');
  expect(env.request).toHaveBeenCalledWith(
    expect.objectContaining({
      path,
      method: 'GET',
      signal: expect.any(AbortSignal),
    }),
  );
});

it('omits contradictory identities and counts an identical repeated record once', async () => {
  respondWith([
    ...records,
    { ...records[0], name: 'Widersprüchliche Person' },
    records[1],
    { entity: 'contacts', id: 'person-2', name: 'Weitere Person' },
  ]);
  await setup();
  const group = await screen.findByRole('navigation', {
    name: 'Zuletzt bearbeitet',
  });
  expect(within(group).getAllByRole('link')).toHaveLength(5);
  expect(
    within(group).queryByRole('link', {
      name: /Synthetische Person|Widersprüchliche Person/u,
    }),
  ).toBeNull();
  expect(
    within(group).getByRole('link', { name: 'Weitere Person, Person' }),
  ).toBeVisible();
});

it.each([
  ['en-US', 'Recently edited', 'Contact'],
  ['zh-CN', '最近编辑', '联系人'],
])(
  'localizes navigation and record type in %s',
  async (locale, title, type) => {
    await setup(locale);
    const group = await screen.findByRole('navigation', { name: title });
    expect(
      within(group).getByRole('link', { name: `Synthetische Person, ${type}` }),
    ).toBeVisible();
  },
);

it('does not request even access confirmation before the Home page grant is verified', async () => {
  env.checking = true;
  const { refresh } = await setup();
  expect(env.request).not.toHaveBeenCalled();
  env.checking = false;
  env.grant = false;
  await act(async () => refresh());
  expect(env.request).not.toHaveBeenCalled();
  expect(screen.queryByRole('navigation')).toBeNull();
});

it.each([
  { data: [] },
  { data: null },
  { data: [{ entity: 'private', id: 'private-1', name: 'Privat' }] },
])('hides absent or unusable evidence', async ({ data }) => {
  respondWith(data);
  await setup();
  await waitFor(() =>
    expect(env.request).toHaveBeenCalledWith(expect.objectContaining({ path })),
  );
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('removes previously visible records when the Home grant is revoked', async () => {
  const { refresh } = await setup();
  await screen.findByRole('navigation');
  env.request.mockClear();
  env.grant = false;
  await act(async () => refresh());
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(env.request).not.toHaveBeenCalled();
});

it('refreshes after a native record changes and hides the group on read failure', async () => {
  const { queryClient } = await setup();
  await screen.findByRole('link', { name: 'Synthetische Person, Person' });
  env.request.mockImplementation(async ({ path: requestPath }) => {
    if (requestPath === path) throw new Error('test access denied');
    return reply(requestPath, []);
  });
  await act(async () => announceDataChange({ scopes: ['contacts/person-1'] }));
  await waitFor(() => {
    expect(
      queryClient.getQueryCache().find({
        queryKey: ['crm', 'user-1', 'de-DE', path],
        exact: false,
      })?.state.status,
    ).toBe('error');
  });
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('discards the prior user and awaits fresh reads on session and grant revisions', async () => {
  const { queryClient } = await setup();
  const group = await screen.findByRole('navigation');
  expect(group).toHaveTextContent('Synthetische Person');
  let finish!: (value: { data: unknown }) => void;
  const late = new Promise<{ data: unknown }>((resolve) => {
    finish = resolve;
  });
  const priorUserRead = vi.fn(() => late);
  env.request.mockImplementation(async ({ path: requestPath }) =>
    requestPath === path && env.user === 'user-1'
      ? priorUserRead()
      : reply(requestPath, [{ ...records[0], name: 'Aktueller Kontakt' }]),
  );
  env.revision = 'access-2';
  await act(async () => {
    void queryClient.invalidateQueries({
      queryKey: ['crm', 'user-1', 'accessRevision'],
    });
  });
  await waitFor(() => {
    expect(priorUserRead).toHaveBeenCalledOnce();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  await act(async () => {
    env.user = 'user-2';
    for (const listener of env.listeners) listener();
  });
  expect(
    await screen.findByRole('link', { name: 'Aktueller Kontakt, Person' }),
  ).toBeVisible();
  await act(async () => {
    finish({ data: records });
    await late;
  });
  expect(screen.queryByText('Synthetische Person')).toBeNull();

  await act(async () => {
    env.user = undefined;
    for (const listener of env.listeners) listener();
  });
  expect(screen.queryByRole('navigation')).toBeNull();
});
