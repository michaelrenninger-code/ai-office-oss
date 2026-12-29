import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TodayActions } from '../../client/components/crm/today-actions.js';
import { announceDataChange } from '../../client/hooks/use-data-changes.js';

const env = vi.hoisted(() => ({
  api: vi.fn(),
  checks: vi.fn(),
  accessCheck: vi.fn(),
  decide: true,
  assign: true,
  pending: false,
  authError: null as Error | null,
  scope: 'grants-1' as string | undefined,
  user: 'user-1' as string | undefined,
  language: 'de-DE',
}));
vi.mock(
  '@nocobase/app-plugin-authorization/client',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@nocobase/app-plugin-authorization/client')
    >()),
    useCan: ({ resource }: { resource: { id: string } }) => {
      env.checks(resource.id);
      return {
        can:
          resource.id === 'crm-decisions'
            ? env.decide
            : resource.id === 'home' && env.assign,
        isPending: env.pending,
        error: env.authError,
      };
    },
  }),
);
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: env.language }),
  useCrmApi: () => env.api,
  useCrmAccessRevision: (enabled: boolean) => {
    env.accessCheck(enabled);
    return {
      user: env.user,
      stamp: enabled && env.scope ? { scope: env.scope } : undefined,
    };
  },
}));

beforeEach(() => {
  env.api.mockReset().mockImplementation(async (path: string) => {
    if (path === 'decisions/count') return { data: { count: 3 } };
    if (path === 'workspace/profileDesk')
      return { data: { complete: true, count: 8 } };
    throw Error(`Unexpected request to ${path}`);
  });
  env.checks.mockClear();
  env.accessCheck.mockClear();
  env.decide = true;
  env.assign = true;
  env.pending = false;
  env.authError = null;
  env.scope = 'grants-1';
  env.user = 'user-1';
  env.language = 'de-DE';
});
function surface() {
  return (
    <main style={{ width: 320 }}>
      <TodayActions />
    </main>
  );
}

it('shows only the current native groups, with decisions first and destination filters matching their counts', async () => {
  await renderWithApp(surface());
  const bar = within(
    await screen.findByRole('navigation', {
      name: 'Offene Schritte für heute',
    }),
  );
  await bar.findByRole('link', { name: 'Noch zuordnen 8' });
  const links = bar.getAllByRole('link');
  expect(links).toHaveLength(2);
  expect(links[0]).toHaveAccessibleName('Entscheidungen 3');
  expect(links[0]).toHaveAttribute('href', '/inbox?view=todo');
  expect(links[1]).toHaveAttribute('href', '/noch-zuordnen');
  expect(env.checks).toHaveBeenCalledWith('crm-decisions');
  expect(env.checks).toHaveBeenCalledWith('home');
  expect(env.api).toHaveBeenCalledWith(
    'decisions/count',
    'GET',
    undefined,
    undefined,
    expect.any(AbortSignal),
  );
  expect(env.api).toHaveBeenCalledWith(
    'workspace/profileDesk',
    'POST',
    { action: 'list', filter: 'open', countOnly: true },
    undefined,
    expect.any(AbortSignal),
  );
});

it.each([
  [false, true, 'workspace/profileDesk', 'Noch zuordnen 8'],
  [true, false, 'decisions/count', 'Entscheidungen 3'],
])(
  'does not request the group without its page grant (%s, %s)',
  async (decide, assign, endpoint, label) => {
    env.decide = decide;
    env.assign = assign;
    await renderWithApp(surface());
    expect(await screen.findByRole('link', { name: label })).toBeVisible();
    expect(env.api.mock.calls.map(([path]) => path)).toEqual([endpoint]);
  },
);

it('waits for authorization, with no count read or badge on denied or failed grants', async () => {
  env.pending = true;
  const app = await renderWithApp(surface());
  expect(env.accessCheck).toHaveBeenLastCalledWith(false);
  expect(env.api).not.toHaveBeenCalled();
  env.pending = false;
  env.authError = Error('test grant not verified');
  await act(async () => app.rerender(surface()));
  expect(env.api).not.toHaveBeenCalled();
  expect(screen.queryByRole('navigation')).toBeNull();
  env.authError = null;
  env.decide = false;
  env.assign = false;
  await act(async () => app.rerender(surface()));
  expect(env.api).not.toHaveBeenCalled();
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('suppresses empty or unverified totals, including incomplete and malformed responses', async () => {
  env.api.mockImplementation(async (path: string) =>
    path === 'decisions/count'
      ? { data: { count: 0 } }
      : { data: { complete: false } },
  );
  await renderWithApp(surface());
  await waitFor(() => expect(env.api).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('navigation')).toBeNull();
  env.api.mockImplementation(async (path: string) =>
    path === 'decisions/count'
      ? { data: { count: '9' } }
      : { data: { complete: true, count: 1.2 } },
  );
  await act(async () =>
    announceDataChange({
      scopes: ['decisions', 'workspace/profileDesk/mails'],
    }),
  );
  await waitFor(() => expect(env.api).toHaveBeenCalledTimes(4));
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('retracts any previous count when its fresh read fails and leaves the other group available', async () => {
  await renderWithApp(surface());
  await screen.findByRole('link', { name: 'Noch zuordnen 8' });
  env.api.mockRejectedValueOnce(Error('test queue unavailable'));
  await act(async () =>
    announceDataChange({ scopes: ['workspace/profileDesk/mails'] }),
  );
  await waitFor(() => expect(env.api).toHaveBeenCalledTimes(3));
  await waitFor(() =>
    expect(screen.queryByRole('link', { name: 'Noch zuordnen 8' })).toBeNull(),
  );
  expect(screen.getByRole('link', { name: 'Entscheidungen 3' })).toBeVisible();
  expect(env.api.mock.lastCall?.[0]).toBe('workspace/profileDesk');
});

it('drops an in-flight reply after permission loss and hides previous totals when the user changes', async () => {
  const oldMail = Promise.withResolvers<{
    data: { complete: boolean; count: number };
  }>();
  env.api.mockImplementation(async (path: string) =>
    path === 'decisions/count' ? { data: { count: 3 } } : oldMail.promise,
  );
  const app = await renderWithApp(surface());
  await screen.findByRole('link', { name: 'Entscheidungen 3' });
  const mailSignal = env.api.mock.calls.find(
    ([path]) => path === 'workspace/profileDesk',
  )?.[4] as AbortSignal;
  expect(mailSignal.aborted).toBe(false);
  env.assign = false;
  await act(async () => app.rerender(surface()));
  await waitFor(() => expect(mailSignal.aborted).toBe(true));
  await act(async () =>
    oldMail.resolve({ data: { complete: true, count: 91 } }),
  );
  expect(screen.queryByRole('link', { name: 'Noch zuordnen 91' })).toBeNull();
  const newDecisions = Promise.withResolvers<{ data: { count: number } }>();
  env.api.mockImplementation(() => newDecisions.promise);
  env.user = 'user-2';
  env.scope = 'grants-2';
  await act(async () => app.rerender(surface()));
  expect(screen.queryByRole('link', { name: 'Entscheidungen 3' })).toBeNull();
  await act(async () => newDecisions.resolve({ data: { count: 2 } }));
  expect(
    await screen.findByRole('link', { name: 'Entscheidungen 2' }),
  ).toBeVisible();
  env.scope = undefined;
  await act(async () => app.rerender(surface()));
  expect(screen.queryByRole('navigation')).toBeNull();
});

it.each([
  ['en-US', 'Open actions for today', 'Decisions 3', 'To assign 8'],
  ['zh-CN', '今日待办事项', '待决事项 3', '待分配 8'],
])(
  'localizes a single compact group in %s without filling the place of an empty group',
  async (language, navigation, decision, mailbox) => {
    env.language = language;
    env.api.mockImplementation(async (path: string) =>
      path === 'decisions/count'
        ? { data: { count: 3 } }
        : { data: { complete: true, count: 0 } },
    );
    await renderWithApp(surface(), { locale: language });
    const bar = within(
      await screen.findByRole('navigation', { name: navigation }),
    );
    expect(bar.getByRole('link', { name: decision })).toBeVisible();
    expect(bar.queryByRole('link', { name: mailbox })).toBeNull();
    expect(bar.getAllByRole('listitem')).toHaveLength(1);
  },
);
