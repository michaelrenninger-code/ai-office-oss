import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  RecordDrawerContext,
  type RecordDrawerApi,
} from '../../client/components/crm/record-drawer.js';
import { RelatedRecordActions } from '../../client/components/crm/related-record-actions.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from '../../client/components/ui/sheet.js';

const mailboxAccess = vi.hoisted(() => ({ can: true, loading: false }));
const handles = vi.hoisted(() => ({
  open: undefined as RecordDrawerApi['open'] | undefined,
  close: undefined as RecordDrawerApi['close'] | undefined,
}));

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<typeof import('../../client/components/crm/api.js')>()),
  useCrmText: () => ({ text: (key: string) => key, language: 'en-US' }),
}));

vi.mock('../../client/components/crm/mail.js', () => ({
  useMailWorkspaceAccess: () => mailboxAccess,
}));

vi.mock('../../client/pages/crm-detail.js', () => ({
  RecordDrawer: ({
    target,
    initialTab,
    open,
    onTabChange,
    back,
    close,
  }: {
    target: string;
    initialTab?: string;
    open: RecordDrawerApi['open'];
    onTabChange: NonNullable<RecordDrawerApi['onTabChange']>;
    back?: { label: string; onClick: () => void };
    close: () => void;
  }) => {
    handles.open = open;
    handles.close = close;
    return (
      <Sheet open onOpenChange={(next) => !next && close()}>
        <SheetContent className='crm-record-drawer' showCloseButton={false}>
          <SheetTitle>CRM card</SheetTitle>
          <section aria-label={target} key={target}>
            {back && (
              <button type='button' onClick={back.onClick}>
                {back.label}
              </button>
            )}
            <output aria-label='Selected CRM tab'>{initialTab}</output>
            <div role='tablist' aria-label='CRM record tabs'>
              {(target.startsWith('companies/')
                ? ['tasks', 'mail', 'attachments']
                : ['attachments']
              ).map((tab) => (
                <button
                  key={tab}
                  type='button'
                  role='tab'
                  aria-selected={initialTab === tab}
                  onClick={() => onTabChange(tab)}
                >
                  Tab {tab}
                </button>
              ))}
            </div>
            {target.startsWith('companies/') && initialTab === 'tasks' && (
              <a
                href='/tasks/task-1'
                onClick={(event) => {
                  event.preventDefault();
                  open('tasks', 'task-1');
                }}
              >
                Follow-up task
              </a>
            )}
            {target.startsWith('tasks/') && (
              <>
                <a
                  href='/companies/company-1'
                  onClick={(event) => {
                    event.preventDefault();
                    open('companies', 'company-1');
                  }}
                >
                  Original company
                </a>
                <button
                  type='button'
                  onClick={() => open('tasks', 'task-1', 'attachments')}
                >
                  Open current task attachments
                </button>
              </>
            )}
            <button type='button' onClick={close}>
              Close CRM card
            </button>
          </section>
        </SheetContent>
      </Sheet>
    );
  },
}));

function route(
  path: string,
  children?: AppClientRegisteredRoute[],
): AppClientRegisteredRoute {
  return {
    id: path,
    name: path,
    path,
    packageName: 'related-records-test',
    auth: 'required',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
    ...(children && { children }),
  };
}

const mailRoute = route('/mail');
const companyMail = route('/companies/:id/mail');
const companyAttachments = route('/companies/:id/attachments');
const companyTasks = route('/companies/:id/tasks');
const companyRoute = route('/companies/:id', [
  companyMail,
  companyAttachments,
  companyTasks,
]);
const taskRoute = route('/tasks/:id', [route('/tasks/:id/attachments')]);
const routes = [
  mailRoute,
  companyRoute,
  taskRoute,
  ...(['leads', 'opportunities'] as const).map((entity) =>
    route('/' + entity + '/:id', [
      route('/' + entity + '/:id/mail'),
      route('/' + entity + '/:id/attachments'),
    ]),
  ),
];

const taskLocation = '/tasks/task-1?view=mine#details';
const postLocation =
  '/mail?account=synthetic&open=tasks%2Ftask-1#selected-message';

function CurrentLocation() {
  const { pathname, search, hash } = useLocation();
  return (
    <output aria-label='Current location'>{pathname + search + hash}</output>
  );
}

type Props = React.ComponentProps<typeof RelatedRecordActions>;
const company: Props = { entity: 'companies', id: 'company-1', name: 'ABC' };

function OpenArchive({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent>
        <SheetTitle>Archive</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}

function show(
  parent: Props = company,
  options: {
    location?: string;
    drawer?: RecordDrawerApi;
    insideArchive?: boolean;
  } = {},
) {
  const actions = <RelatedRecordActions {...parent} />;
  const view = (
    denied: readonly AppClientRegisteredRoute[] = [],
    loading = false,
  ) => (
    <MemoryRouter initialEntries={[options.location ?? taskLocation]}>
      <RouteTreeProvider
        access={{ denied: new Set(denied.map(routeKey)), loading }}
        routes={routes}
      >
        <CurrentLocation />
        <RecordDrawerContext.Provider value={options.drawer}>
          {options.insideArchive ? (
            <OpenArchive>{actions}</OpenArchive>
          ) : (
            actions
          )}
        </RecordDrawerContext.Provider>
      </RouteTreeProvider>
    </MemoryRouter>
  );
  const rendered = render(view());
  return (denied?: readonly AppClientRegisteredRoute[], loading?: boolean) =>
    rendered.rerender(view(denied, loading));
}

beforeEach(() => {
  mailboxAccess.can = true;
  mailboxAccess.loading = false;
});

it('opens the exact archive company overview and returns focus to the same action', async () => {
  const user = userEvent.setup();
  show({ ...company, fromArchive: true }, { insideArchive: true });
  const opener = screen.getByRole('button', { name: company.name });
  await user.click(opener);
  const original = await screen.findByRole('region', {
    name: 'companies/company-1',
  });
  expect(
    within(original).getByLabelText('Selected CRM tab'),
  ).toBeEmptyDOMElement();
  expect(screen.getByLabelText('Current location')).toHaveTextContent(
    taskLocation,
  );
  await user.click(
    within(original).getByRole('button', { name: 'Close CRM card' }),
  );
  await waitFor(() => expect(opener).toHaveFocus());
});

it.each([
  company,
  { entity: 'leads', id: 'lead-3', name: 'Enquiry' },
  { entity: 'opportunities', id: 'deal-2', name: 'Proposal' },
] satisfies Props[])(
  'opens the exact $entity/$id in the requested tab and returns without navigation',
  async (parent) => {
    const user = userEvent.setup();
    show(parent);
    for (const [label, tab] of [
      ['mail.tab', 'mail'],
      ['fields.attachments', 'attachments'],
    ]) {
      await user.click(
        screen.getByRole('button', { name: label + ' · ' + parent.name }),
      );
      const card = await screen.findByRole('region', {
        name: parent.entity + '/' + parent.id,
      });
      expect(within(card).getByLabelText('Selected CRM tab')).toHaveTextContent(
        tab,
      );
      expect(screen.getByLabelText('Current location')).toHaveTextContent(
        taskLocation,
      );
      await user.click(
        within(card).getByRole('button', { name: 'Close CRM card' }),
      );
      expect(card).not.toBeInTheDocument();
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: label + ' · ' + parent.name }),
        ).toHaveFocus(),
      );
      expect(screen.getByLabelText('Current location')).toHaveTextContent(
        taskLocation,
      );
    }
  },
);

it.each([
  { ...company, id: 'company-1/mail' },
  { ...company, id: '..' },
  { ...company, name: '' },
])('does not offer actions for an unusable parent $id [$name]', (parent) => {
  show(parent);
  expect(screen.queryAllByRole('button')).toEqual([]);
});

it('gates tab permissions independently and closes withdrawn views without reopening on restore', async () => {
  const user = userEvent.setup();
  const updateAccess = show();
  const mail = { name: 'mail.tab · ABC' };
  const attachments = { name: 'fields.attachments · ABC' };
  await user.click(screen.getByRole('button', mail));
  const reader = await screen.findByRole('region', {
    name: 'companies/company-1',
  });
  mailboxAccess.can = false;
  updateAccess();
  expect(reader).not.toBeInTheDocument();
  expect(screen.queryByRole('button', mail)).toBeNull();
  expect(screen.getByRole('button', attachments)).toBeVisible();

  mailboxAccess.can = true;
  updateAccess([mailRoute]);
  expect(screen.queryByRole('button', mail)).toBeNull();
  updateAccess([companyMail]);
  expect(screen.queryByRole('button', mail)).toBeNull();
  await user.click(screen.getByRole('button', attachments));
  expect(await screen.findByLabelText('Selected CRM tab')).toHaveTextContent(
    'attachments',
  );
  updateAccess([companyAttachments]);
  expect(screen.queryByLabelText('Selected CRM tab')).toBeNull();
  expect(screen.queryByRole('button', attachments)).toBeNull();
  expect(screen.getByRole('button', mail)).toBeVisible();

  updateAccess([companyRoute]);
  expect(screen.queryAllByRole('button')).toEqual([]);
  updateAccess([], true);
  expect(screen.queryAllByRole('button')).toEqual([]);
  updateAccess();
  expect(screen.getByRole('button', mail)).toBeVisible();
  expect(screen.queryByLabelText('Selected CRM tab')).toBeNull();
});

it('delegates an authorized Mail action to the existing Post drawer', async () => {
  const user = userEvent.setup();
  const drawer = {
    inDrawer: true,
    open: vi.fn(),
    close: vi.fn(),
    onTabChange: vi.fn(),
  };
  const updateAccess = show(company, { location: postLocation, drawer });
  await user.click(screen.getByRole('button', { name: 'mail.tab · ABC' }));
  expect(drawer.open).toHaveBeenCalledExactlyOnceWith(
    'companies',
    company.id,
    'mail',
  );
  expect(drawer.close).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Selected CRM tab')).toBeNull();
  expect(screen.getByLabelText('Current location')).toHaveTextContent(
    postLocation,
  );
  updateAccess([companyMail]);
  expect(screen.queryByRole('button', { name: 'mail.tab · ABC' })).toBeNull();
  expect(drawer.open).toHaveBeenCalledTimes(1);
});

it('opens company attachments from an archive and checks each tab separately', async () => {
  const user = userEvent.setup();
  const updateAccess = show(
    { ...company, fromArchive: true },
    { location: postLocation },
  );
  const files = { name: 'fields.attachments · ABC' };
  const attachmentAction = screen.getByRole('button', files);
  expect(attachmentAction).toHaveAttribute('aria-haspopup', 'dialog');
  attachmentAction.focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByLabelText('Selected CRM tab')).toHaveTextContent(
    'attachments',
  );
  expect(screen.getByLabelText('Current location')).toHaveTextContent(
    postLocation,
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(attachmentAction).toHaveFocus());
  updateAccess([companyAttachments]);
  expect(screen.queryByRole('button', files)).toBeNull();
  expect(screen.getByRole('button', { name: 'mail.tab · ABC' })).toBeVisible();
  const tasks = { name: 'entities.tasks · ABC' };
  await user.click(screen.getByRole('button', tasks));
  const card = await screen.findByRole('region', {
    name: 'companies/company-1',
  });
  expect(within(card).getByLabelText('Selected CRM tab')).toHaveTextContent(
    'tasks',
  );
  updateAccess([companyTasks]);
  expect(card).not.toBeInTheDocument();
  expect(screen.queryByRole('button', tasks)).toBeNull();
  expect(screen.getByRole('button', { name: 'mail.tab · ABC' })).toBeVisible();
});

it('returns focus to the archive when withdrawal removes all company actions', async () => {
  const user = userEvent.setup();
  const archive = document.createElement('button');
  archive.textContent = 'Archive trigger';
  document.body.append(archive);
  try {
    const updateAccess = show({
      ...company,
      fromArchive: true,
      returnFocus: () => archive.focus(),
    });
    const label = { name: 'fields.attachments · ABC' };
    await user.click(screen.getByRole('button', label));
    const card = await screen.findByRole('region', {
      name: 'companies/company-1',
    });
    updateAccess([companyRoute]);
    expect(card).not.toBeInTheDocument();
    expect(screen.queryByRole('button', label)).toBeNull();
    await waitFor(() => expect(archive).toHaveFocus());
    updateAccess();
    expect(screen.getByRole('button', label)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    archive.remove();
  }
});

it('returns from a task to the original company tab and focuses the triggering link', async () => {
  const user = userEvent.setup();
  show(
    { ...company, fromArchive: true },
    { location: postLocation, insideArchive: true },
  );
  const tasks = { name: 'entities.tasks · ABC' };
  await user.click(screen.getByRole('button', tasks));
  await user.click(await screen.findByRole('link', { name: 'Follow-up task' }));
  const task = await screen.findByRole('region', { name: 'tasks/task-1' });
  await user.click(within(task).getByRole('tab', { name: 'Tab attachments' }));
  expect(within(task).getByLabelText('Selected CRM tab')).toHaveTextContent(
    'attachments',
  );
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  await user.click(
    within(task).getByRole('button', { name: 'Back to company' }),
  );
  const link = await screen.findByRole('link', { name: 'Follow-up task' });
  await waitFor(() => expect(link).toHaveFocus());
  expect(screen.getByLabelText('Selected CRM tab')).toHaveTextContent('tasks');
  await user.click(link);
  expect(
    await screen.findByRole('region', { name: 'tasks/task-1' }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  expect(await screen.findByRole('dialog', { name: 'Archive' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'CRM card' })).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', tasks)).toHaveFocus());
  expect(screen.getByLabelText('Current location')).toHaveTextContent(
    postLocation,
  );
});

it('does not duplicate a record when opening the current task or returning via its company link', async () => {
  const user = userEvent.setup();
  show({ ...company, fromArchive: true });
  await user.click(
    screen.getByRole('button', { name: 'entities.tasks · ABC' }),
  );
  await user.click(await screen.findByRole('link', { name: 'Follow-up task' }));
  const staleTaskOpen = handles.open;
  const staleTaskClose = handles.close;
  await user.click(
    await screen.findByRole('button', {
      name: 'Open current task attachments',
    }),
  );
  expect(screen.getByLabelText('Selected CRM tab')).toHaveTextContent(
    'attachments',
  );
  expect(screen.getByRole('button', { name: 'Back to company' })).toBeVisible();
  await user.click(screen.getByRole('link', { name: 'Original company' }));
  expect(
    await screen.findByRole('region', { name: 'companies/company-1' }),
  ).toBeVisible();
  expect(screen.getByLabelText('Selected CRM tab')).toHaveTextContent('tasks');
  expect(screen.queryByRole('button', { name: /Back to/u })).toBeNull();
  act(() => {
    staleTaskOpen?.('companies', 'obsolete-company', 'mail');
    staleTaskClose?.();
  });
  expect(
    screen.queryByRole('region', { name: 'companies/obsolete-company' }),
  ).toBeNull();
  expect(
    screen.getByRole('region', { name: 'companies/company-1' }),
  ).toBeVisible();
});

it('drops a revoked nested reader, preserves the authorized company and never reopens stale entries', async () => {
  const user = userEvent.setup();
  const updateAccess = show({ ...company, fromArchive: true });
  const tasks = { name: 'entities.tasks · ABC' };
  const mail = { name: 'mail.tab · ABC' };
  await user.click(screen.getByRole('button', tasks));
  await user.click(await screen.findByRole('link', { name: 'Follow-up task' }));
  const task = await screen.findByRole('region', { name: 'tasks/task-1' });

  updateAccess([taskRoute]);
  expect(task).not.toBeInTheDocument();
  expect(screen.getByLabelText('Selected CRM tab')).toHaveTextContent('tasks');
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Tab tasks' })).toHaveFocus(),
  );
  updateAccess();
  expect(task).not.toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Follow-up task' }));
  expect(
    await screen.findByRole('region', { name: 'tasks/task-1' }),
  ).toBeVisible();

  updateAccess([companyTasks]);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('button', tasks)).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', mail)).toHaveFocus());
  updateAccess();
  expect(screen.getByRole('button', tasks)).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
});
