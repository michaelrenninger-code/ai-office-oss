import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  definitions,
  defaultSettings,
} from '../../server/providers/crm/schema.js';
import { crmZh } from '../../client/locales/crm/index.js';
import type { CrmRecord } from '../../client/components/crm/api.js';

// The task list reads as a to-do list: open tasks by when they are due,
// then what is done or cancelled, folded at first, each ticked or set aside
// in place.

const state = vi.hoisted(() => ({
  api: vi.fn(),
  leadRead: true,
  taskFields: '*' as '*' | string[],
  revision: 'original',
}));

vi.mock('../../client/components/crm/api.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../client/components/crm/api.js')>();
  const metadata = {
    userId: 'rep',
    settings: { ...defaultSettings, timeZone: 'Asia/Shanghai' },
    definitions,
    users: [
      {
        id: 'rep',
        name: '赵敏',
        roles: ['sales-representative'],
        disabled: false,
        canApprove: false,
      },
    ],
  };
  return {
    ...actual,
    useCrmApi: () => state.api,
    useRefresh: () => () => Promise.resolve(),
    useCrmScopeKey: () => ['crm', 'rep', 'zh-CN', state.revision],
    useMetadata: () => ({
      data: {
        ...metadata,
        permissions: {
          tasks: { update: { fields: state.taskFields, all: false } },
          leads: { read: state.leadRead },
          companies: { read: true },
        },
      },
    }),
    useCrmText: () => ({
      text: (key: string): string => {
        const value = key
          .split('.')
          .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)?.[part],
            crmZh,
          );
        return typeof value === 'string' ? value : key;
      },
      language: 'zh-CN',
    }),
  };
});

const { TaskCards, TaskList } = await import('../../client/components/crm/task-list.js');

function Page({
  status,
  filtered = false,
  onClear = () => undefined,
}: {
  status: string;
  filtered?: boolean;
  onClear?: () => void;
}): ReactElement {
  const params = new URLSearchParams({ search: '' });
  return (
    <TaskList
      params={params}
      status={status}
      filtered={filtered}
      onClear={onClear}
    />
  );
}

const task = (
  id: string,
  name: string,
  status: string,
  ownerId = 'rep',
): CrmRecord => ({
  id,
  name,
  status,
  ownerId,
  createdById: ownerId,
  createdAt: '2027-01-20T13:00:00Z',
  updatedAt: '2027-01-20T13:00:00Z',
  // Untimed, so the open ones sit in a group shown at first.
  dueAt: null,
  leadId: 'lead-1',
  internalParticipants: [],
});

const page = (data: Record<string, unknown>[]) => ({
  data,
  meta: {
    total: data.length,
    page: 1,
    pageSize: 50,
    titles: { 'lead-1': '罗雨萱 / 新域零售' },
    names: {},
  },
});

function renderList(
  status = '',
  filters: { filtered?: boolean; onClear?: () => void } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Page status={status} {...filters} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return () => view.rerender(tree());
}

beforeEach(() => {
  localStorage.clear();
  state.leadRead = true;
  state.taskFields = '*';
  state.revision = 'original';
  state.api.mockReset();
  state.api.mockImplementation((path: string) =>
    Promise.resolve(
      path.includes('excludeStatus=open')
        ? page([
            task('done-1', '已完成的任务', 'completed'),
            task('off-1', '已取消的任务', 'cancelled'),
          ])
        : path.startsWith('tasks?')
          ? page([
              task('open-1', '我的待办', 'open'),
              task('open-2', '别人的待办', 'open', 'other'),
            ])
          : { data: {} },
    ),
  );
});

afterEach(cleanup);

describe('the task list', () => {
  // A failed read is said so, with a retry, never drawn as an empty list
  // (components/crm/list-feedback.tsx).
  it('says a failed read failed and reads again on Retry', async () => {
    let fail = true;
    state.api.mockImplementation((path: string) =>
      fail
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(
            path.startsWith('tasks?')
              ? page([task('open-1', '我的待办', 'open')])
              : { data: {} },
          ),
    );
    renderList();
    expect(await screen.findByText('Unable to load list')).toBeTruthy();
    expect(screen.queryByText('No data yet')).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('我的待办')).toBeTruthy();
  });

  it('tells nothing yet from no results, and clears the filters', async () => {
    state.api.mockImplementation(() => Promise.resolve(page([])));
    renderList();
    expect(await screen.findByText(crmZh.emptyDescription)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    cleanup();
    const onClear = vi.fn();
    renderList('', { filtered: true, onClear });
    expect(await screen.findByText('No results')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Clear filters' }),
    );
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('lists what is to do, then what is closed folded away', async () => {
    renderList();
    expect(await screen.findByText('我的待办')).toBeTruthy();
    const closedGroup = screen.getByRole('button', { name: /已结束/ });
    expect(closedGroup.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('已完成的任务')).toBeNull();
    // Open tasks soonest first; what is done latest first.
    const paths = state.api.mock.calls.map(([path]) => String(path));
    expect(
      paths.some(
        (p) => p.includes('status=open') && p.includes('orderBy=dueAt'),
      ),
    ).toBe(true);
    expect(
      paths.some(
        (p) =>
          p.includes('excludeStatus=open') && p.includes('orderBy=-updatedAt'),
      ),
    ).toBe(true);
    await userEvent.click(closedGroup);
    expect(await screen.findByText('已完成的任务')).toBeTruthy();
    expect(screen.getByText('我的待办')).toBeTruthy();
    // Completed is ticked; cancelled has no box to tick.
    expect(
      screen
        .getByRole('checkbox', { name: '重新打开' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(screen.getAllByRole('checkbox', { name: '重新打开' })).toHaveLength(
      1,
    );
  });

  it('shows the tasks due later at first, only the closed ones folded', async () => {
    state.api.mockImplementation((path: string) =>
      Promise.resolve(
        path.includes('excludeStatus=open')
          ? page([task('done-1', '已完成的任务', 'completed')])
          : path.startsWith('tasks?')
            ? page([
                {
                  ...task('later-1', '下个月的待办', 'open'),
                  dueAt: '2099-01-05T01:00:00.000Z',
                },
              ])
            : { data: {} },
      ),
    );
    renderList();
    expect(await screen.findByText('下个月的待办')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: /以后/ })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(
      screen
        .getByRole('button', { name: /已结束/ })
        .getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('completes a task through its outcome dialog and opens it again', async () => {
    renderList();
    await screen.findByText('我的待办');
    const boxes = screen.getAllByRole('checkbox', { name: '标记为已完成' });
    // Someone else's task is not the reader's to tick.
    expect(boxes[1].hasAttribute('data-disabled')).toBe(true);
    // Ticking asks what came of it, as the task page's Complete does.
    await userEvent.click(boxes[0]);
    const dialog = await screen.findByRole('dialog');
    expect(state.api).not.toHaveBeenCalledWith(
      'tasks/open-1',
      'PATCH',
      expect.anything(),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: '完成' }));
    expect(state.api).toHaveBeenCalledWith(
      'tasks/open-1/recordOutcome',
      'POST',
      expect.objectContaining({ outcome: '' }),
    );
    await userEvent.click(screen.getByRole('button', { name: /已结束/ }));
    await userEvent.click(
      await screen.findByRole('checkbox', { name: '重新打开' }),
    );
    expect(state.api).toHaveBeenCalledWith('tasks/done-1', 'PATCH', {
      status: 'open',
    });
  });

  it('closes the outcome on a grant change and keeps only permitted related records', async () => {
    const user = userEvent.setup();
    state.api.mockResolvedValue({
      ...page([{ ...task('open-1', 'Meine Aufgabe', 'open'), companyId: 'company-1' }]),
      meta: {
        total: 1, page: 1, pageSize: 50,
        titles: { 'lead-1': 'Lead Alpha', 'company-1': 'Firma Beta' },
        names: {},
      },
    });
    const rerender = renderList('open');
    const lead = await screen.findByRole('link', { name: 'Lead Alpha' });
    expect(lead.getAttribute('href')).toBe('/leads/lead-1');
    await user.click(screen.getByRole('checkbox', { name: '标记为已完成' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();

    state.leadRead = false;
    state.taskFields = ['dueAt'];
    state.revision = 'changed';
    rerender();
    const company = await screen.findByRole('link', { name: 'Firma Beta' });
    expect(company.getAttribute('href')).toBe('/companies/company-1');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Lead Alpha' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: '标记为已完成' }).hasAttribute('data-disabled')).toBe(true);
    expect(state.api.mock.calls.every(([, method]) => method === 'GET')).toBe(true);
  });

  it('links to the other permitted original on a record tab and returns focus after cancelling', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <TaskCards
          rows={[{ ...task('open-1', 'Meine Aufgabe', 'open'), companyId: 'company-1' }]}
          titles={{ 'lead-1': 'Lead Alpha', 'company-1': 'Firma Beta' }}
          recordId='lead-1'
          hasMore={false}
          loading={false}
          onLoad={vi.fn()}
        />
      </MemoryRouter>,
    );
    const company = screen.getByRole('link', { name: 'Firma Beta' });
    expect(company.getAttribute('href')).toBe('/companies/company-1');
    expect(screen.queryByRole('link', { name: 'Lead Alpha' })).toBeNull();
    const checkbox = screen.getByRole('checkbox', { name: '标记为已完成' });
    checkbox.focus();
    await user.keyboard(' ');
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(checkbox));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists one status alone when the filters pick it', async () => {
    renderList('completed');
    await screen.findByText('我的待办');
    expect(screen.queryByRole('tab')).toBeNull();
    const paths = state.api.mock.calls.map(([path]) => String(path));
    expect(paths.every((p) => !p.includes('excludeStatus'))).toBe(true);
    expect(paths.some((p) => p.includes('status=completed'))).toBe(true);
  });
});
