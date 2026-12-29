import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import {
  RecordDrawerContext,
  useDetailTab,
  useRecordDrawer,
  type RecordDrawerApi,
} from '../../client/components/crm/record-drawer.js';
import {
  MailRecordDrawer,
  MailRecordLink,
} from '../../client/pages/crm-mail/mail-record-link.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<typeof import('../../client/components/crm/api.js')>()),
  useCrmText: () => ({ language: 'en-US' }),
}));

function RecordContents() {
  const drawer = useRecordDrawer();
  const [tab, select] = useDetailTab();
  return (
    <>
      <output aria-label='Current CRM tab'>{tab}</output>
      <button onClick={() => select('tasks')}>Show tasks</button>
      <button onClick={() => drawer?.open('tasks', 'task-1')}>Open task</button>
      <button onClick={() => drawer?.open('companies', 'company-1', 'mail')}>
        Open company mail
      </button>
    </>
  );
}

vi.mock('../../client/pages/crm-detail.js', () => ({
  RecordDrawer: ({
    target,
    initialTab,
    onTabChange,
    open,
    close,
    back,
  }: {
    target: string;
    initialTab?: string;
    onTabChange?: (tab: string) => void;
    open: RecordDrawerApi['open'];
    close: RecordDrawerApi['close'];
    back?: { label: string; onClick: () => void };
  }) => (
    <RecordDrawerContext.Provider
      value={{ inDrawer: true, initialTab, onTabChange, open, close }}
    >
      <section aria-label={target}>
        {back && <button onClick={back.onClick}>{back.label}</button>}
        <button onClick={close}>Close CRM drawer</button>
        <RecordContents />
      </section>
    </RecordDrawerContext.Provider>
  ),
}));

function registered(
  path: string,
  children?: AppClientRegisteredRoute[],
): AppClientRegisteredRoute {
  return {
    id: path,
    name: path,
    path,
    packageName: 'test',
    auth: 'required',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
    ...(children && { children }),
  };
}

const taskRoute = registered('/tasks/:id', [registered('/tasks/:id/:tab')]);
const companyRoute = registered('/companies/:id', [
  registered('/companies/:id/:tab'),
]);
const routes = [
  registered('/mail'),
  taskRoute,
  companyRoute,
  registered('/contacts/:id', [registered('/contacts/:id/:tab')]),
];
const workspace = '/mail?account=synthetic&search=quote#selected-mail';

function Workspace() {
  const [source, setSource] = useState('selected-mail');
  const [denied, setDenied] = useState<ReadonlySet<string>>(new Set());
  return (
    <RouteTreeProvider routes={routes} access={{ denied, loading: false }}>
      <div>Installed mailbox</div>
      <button onClick={() => setDenied(new Set([routeKey(taskRoute)]))}>
        Revoke task
      </button>
      <button onClick={() => setDenied(new Set([routeKey(companyRoute)]))}>
        Revoke company
      </button>
      <button onClick={() => setDenied(new Set())}>Restore grants</button>
      <button
        onClick={() =>
          setDenied(new Set([routeKey(taskRoute), routeKey(companyRoute)]))
        }
      >
        Revoke record routes
      </button>
      <button onClick={() => setSource('other-message')}>Change message</button>
      <button onClick={() => setSource('other-folder')}>Change folder</button>
      <button onClick={() => setSource('other-account')}>Change account</button>
      <button onClick={() => setSource('')}>Remove account</button>
      {source && (
        <article key={source} aria-label={source}>
          <MailRecordLink
            entity='companies'
            id='company-1'
            event='synthetic-event'
          >
            Company history
          </MailRecordLink>
        </article>
      )}
      <MailRecordLink
        entity='companies'
        id='company-1'
        event='synthetic-event'
        tab='tasks'
      >
        Company tasks
      </MailRecordLink>
      <MailRecordLink
        entity='companies'
        id='company-1'
        event='synthetic-event'
        tab='attachments'
      >
        Company attachments
      </MailRecordLink>
      <MailRecordLink entity='contacts' id='contact-1' tab='attachments'>
        Contact attachments
      </MailRecordLink>
      <MailRecordLink entity='contacts' id='contact-1' tab='tasks'>
        Contact tasks
      </MailRecordLink>
      <MailRecordDrawer />
    </RouteTreeProvider>
  );
}

function show(initial = workspace) {
  const router = createMemoryRouter(
    [{ path: '/mail', element: <Workspace /> }],
    { initialEntries: [initial] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

it('keeps ordinary history and opens supported Tasks and Attachments shortcuts', async () => {
  const user = userEvent.setup();
  const router = show();
  expect(screen.queryByRole('link', { name: 'Contact tasks' })).toBeNull();
  const companyHistory = screen.getByRole('link', { name: 'Company history' });
  expect(companyHistory).toHaveAttribute(
    'href',
    '/mail?account=synthetic&search=quote&open=companies%2Fcompany-1&event=synthetic-event#selected-mail',
  );
  await user.click(companyHistory);
  expect(await screen.findByLabelText('Current CRM tab')).toHaveTextContent(
    'history',
  );
  await user.click(screen.getByRole('button', { name: 'Close CRM drawer' }));
  expect(router.state.location).toMatchObject({
    search: '?account=synthetic&search=quote',
    hash: '#selected-mail',
  });
  for (const [label, expected] of [
    ['Company tasks', 'tasks'],
    ['Company attachments', 'attachments'],
    ['Contact attachments', 'attachments'],
  ]) {
    await user.click(screen.getByRole('link', { name: label }));
    expect(await screen.findByLabelText('Current CRM tab')).toHaveTextContent(
      expected,
    );
    await user.click(screen.getByRole('button', { name: 'Close CRM drawer' }));
  }
  expect(screen.getByText('Installed mailbox')).toBeVisible();
});

it('restores nested Mail, Tasks, and event context and closes back to mailbox filters', async () => {
  const user = userEvent.setup();
  const router = show();
  await user.click(screen.getByRole('link', { name: 'Company history' }));
  await user.click(await screen.findByRole('button', { name: 'Show tasks' }));
  await user.click(screen.getByRole('button', { name: 'Open task' }));
  expect(
    await screen.findByRole('region', { name: 'tasks/task-1' }),
  ).toBeVisible();
  expect(
    new URLSearchParams(router.state.location.search).get('event'),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Open company mail' }));
  expect(await screen.findByLabelText('Current CRM tab')).toHaveTextContent(
    'mail',
  );
  await user.click(screen.getByRole('button', { name: 'Back to record' }));
  expect(
    await screen.findByRole('region', { name: 'tasks/task-1' }),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Back to company' }));
  expect(await screen.findByLabelText('Current CRM tab')).toHaveTextContent(
    'tasks',
  );
  expect(new URLSearchParams(router.state.location.search).get('event')).toBe(
    'synthetic-event',
  );
  await user.click(screen.getByRole('button', { name: 'Open task' }));
  await user.click(screen.getByRole('button', { name: 'Close CRM drawer' }));
  expect(screen.queryByLabelText('Current CRM tab')).toBeNull();
  expect(router.state.location).toMatchObject({
    search: '?account=synthetic&search=quote',
    hash: '#selected-mail',
  });
});

it('supports browser Back and removes a drawer when the route grant is revoked', async () => {
  const user = userEvent.setup();
  const router = show();
  await user.click(screen.getByRole('link', { name: 'Company tasks' }));
  await user.click(await screen.findByRole('button', { name: 'Open task' }));
  await act(() => router.navigate(-1));
  expect(await screen.findByLabelText('Current CRM tab')).toHaveTextContent(
    'tasks',
  );
  expect(new URLSearchParams(router.state.location.search).get('event')).toBe(
    'synthetic-event',
  );
  await act(() => router.navigate(1));
  expect(
    await screen.findByRole('region', { name: 'tasks/task-1' }),
  ).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Revoke record routes' }),
  );
  await waitFor(() =>
    expect(router.state.location.search).toBe(
      '?account=synthetic&search=quote',
    ),
  );
  expect(router.state.location.hash).toBe('#selected-mail');
  expect(screen.queryByLabelText('Current CRM tab')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Company tasks' })).toBeNull();
});

it('returns from a revoked child to the authorized company tab and source event', async () => {
  const user = userEvent.setup();
  const router = show();
  await user.click(screen.getByText('Company tasks'));
  await user.click(await screen.findByText('Open task'));
  await user.click(screen.getByText('Revoke task'));
  expect(
    await screen.findByRole('region', { name: 'companies/company-1' }),
  ).toBeVisible();
  expect(screen.getByLabelText('Current CRM tab')).toHaveTextContent('tasks');
  expect(new URLSearchParams(router.state.location.search).get('event')).toBe(
    'synthetic-event',
  );
  expect(router.state.location.hash).toBe('#selected-mail');
  await user.click(screen.getByText('Restore grants'));
  expect(screen.queryByRole('region', { name: 'tasks/task-1' })).toBeNull();
});
it('removes withdrawn parents from the current mail step even after a new grant', async () => {
  const user = userEvent.setup();
  const router = show();
  await user.click(screen.getByText('Company tasks'));
  await user.click(await screen.findByText('Open task'));
  await user.click(screen.getByText('Revoke company'));
  await waitFor(() =>
    expect(router.state.location.state).not.toHaveProperty('mailRecordTrail'),
  );
  await user.click(screen.getByText('Restore grants'));
  expect(screen.queryByText('Back to company')).toBeNull();
  expect(screen.getByRole('region', { name: 'tasks/task-1' })).toBeVisible();
});
it('collapses a repeated task without dropping the distinct source tab', async () => {
  const user = userEvent.setup();
  show();
  await user.click(screen.getByText('Company tasks'));
  await user.click(await screen.findByText('Open task'));
  await user.click(screen.getByText('Open company mail'));
  await user.click(screen.getByText('Open task'));
  await user.click(screen.getByText('Back to company'));
  expect(screen.getByLabelText('Current CRM tab')).toHaveTextContent('tasks');
  expect(screen.queryByText('Back to record')).toBeNull();
});
it.each([
  'open=tasks/task-1&open=companies/company-1',
  'open=&open=tasks/task-1',
  'open=tasks/task-1&openTab=history&openTab=attachments',
])('rejects ambiguous targets and preserves mail filters %s', async (query) => {
  const router = show('/mail?account=synthetic&' + query + '#selected-mail');
  await waitFor(() =>
    expect(router.state.location.search).toBe('?account=synthetic'),
  );
  expect(router.state.location.hash).toBe('#selected-mail');
  expect(screen.queryByLabelText('Current CRM tab')).toBeNull();
});

it('returns keyboard focus to the exact Post link after closing a nested CRM view', async () => {
  const user = userEvent.setup();
  show();
  const source = screen.getByRole('link', { name: 'Company history' });
  source.focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByText('Open task'));
  await user.click(screen.getByText('Close CRM drawer'));
  await waitFor(() => expect(source).toHaveFocus());
});

it.each([
  'Change message',
  'Change folder',
  'Change account',
  'Remove account',
])(
  'discards the open CRM trail when Post changes source via %s',
  async (change) => {
    const user = userEvent.setup();
    const router = show();
    await user.click(screen.getByText('Company history'));
    await user.click(await screen.findByText('Open task'));
    const switcher = screen.getByRole('button', { name: change });
    await user.click(switcher);
    await waitFor(() =>
      expect(screen.queryByText('Close CRM drawer')).toBeNull(),
    );
    expect(switcher).toHaveFocus();
    expect(router.state.location).toMatchObject({
      search: '?account=synthetic&search=quote',
      hash: '#selected-mail',
    });
    await act(() => router.navigate(-1));
    await waitFor(() =>
      expect(
        new URLSearchParams(router.state.location.search).has('open'),
      ).toBe(false),
    );
    expect(screen.queryByText('Close CRM drawer')).toBeNull();
  },
);
