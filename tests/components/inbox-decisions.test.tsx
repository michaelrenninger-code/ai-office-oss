import notificationInApp from '@nocobase/app-plugin-notification-in-app/client';
import { renderWithApp } from '@nocobase/app-testing/client';
import {
  act,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferValue } from './helpers/transfer-select.js';
import { useEffect, useState, type ReactElement } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import metadataJson from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
import deDE from '../../client/locales/de-DE.js';
import { crmZh } from '../../client/locales/crm/index.js';
import {
  definitions,
  defaultSettings,
} from '../../server/providers/crm/schema.js';

// The AI's suggestions waiting on the reader are a category of the inbox's
// To do view: listed there, counted on To do, chosen into the address and
// decided in the detail pane; the old Waiting on me address leads there.

const state = vi.hoisted(() => ({
  api: vi.fn(),
  decisions: {} as unknown,
  plans: [] as unknown[],
  can: true,
  wide: true,
  // Whether there is a model to ask (the workspace's `assistant`).
  assistant: true,
  request: vi.fn(),
  accessScope: 'rep:one' as string | undefined,
  recordAccess: true,
  decisionsDenied: false,
  recordReads: [] as string[],
  withNotice: false,
  companyNotice: false,
}));

vi.mock('@nocobase/app-plugin-authentication/client', () => ({
  useAuthentication: () => ({
    session: { user: { id: 'rep' } },
    isPending: false,
  }),
}));
vi.mock(
  '@nocobase/app-plugin-authorization/client',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@nocobase/app-plugin-authorization/client')
    >()),
    useCan: (check: { resource: { id: string } }) => ({
      can: check.resource.id === 'crm-record' ? state.recordAccess : state.can,
      isPending: false,
    }),
  }),
);
vi.mock('../../client/components/crm/lead-evaluation.js', () => ({
  VerdictBadge: () => null,
  VerdictPanel: ({ entry }: { entry: { id: string } }) => (
    <p>panel {entry.id}</p>
  ),
}));
// The detail pane is the record's left column opened at the AI's card; here
// it names the card it was opened at.
vi.mock('../../client/pages/crm-detail.js', () => ({
  RecordPane: ({ focus }: { focus: string }) => <p>panel {focus}</p>,
}));
vi.mock('../../client/components/crm/approval-review.js', () => ({
  ReviewPanel: ({ entry }: { entry: { id: string } }) => (
    <p>review {entry.id}</p>
  ),
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => {
  const { useQuery } = await import('@tanstack/react-query');
  const actual =
    await importOriginal<typeof import('../../client/components/crm/api.js')>();
  const metadata = {
    userId: 'rep',
    get assistant() {
      return state.assistant;
    },
    settings: { ...defaultSettings, timeZone: 'Asia/Shanghai' },
    definitions,
    users: [{ id: 'rep', name: '赵敏', roles: [], disabled: false }],
    permissions: { leads: { update: { fields: '*', all: false } } },
  };
  return {
    ...actual,
    useCrmApi: () => state.api,
    useRefresh: () => () => Promise.resolve(),
    useCrmAccessRevision: () => ({
      user: 'rep',
      stamp: state.accessScope
        ? { revision: state.accessScope, scope: state.accessScope }
        : undefined,
      error: null,
    }),
    useCrmScopeKey: () => [
      'crm',
      'rep',
      'zh-CN',
      state.accessScope ?? 'unverified',
    ],
    useCrmQuery: (path: string, enabled: boolean) =>
      useQuery({
        queryKey: ['record', state.accessScope, path],
        queryFn: async () => (await state.api(path)).data,
        enabled: enabled && Boolean(state.accessScope),
        retry: false,
      }),
    useMetadata: () => ({ data: metadata }),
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

const { default: InboxPage } = await import('../../client/pages/inbox.js');
const { default: DecisionsRedirect } =
  await import('../../client/pages/crm-decisions.js');

function Where(): ReactElement {
  const location = useLocation();
  return (
    <output data-testid='where'>{location.pathname + location.search}</output>
  );
}

function refreshPage() {
  window.dispatchEvent(new Event('test-refresh-inbox'));
}

function FixtureInbox() {
  const [, update] = useState(0);
  useEffect(() => {
    const refresh = () => update((previous) => previous + 1);
    window.addEventListener('test-refresh-inbox', refresh);
    return () => window.removeEventListener('test-refresh-inbox', refresh);
  }, []);
  return (
    <>
      <InboxPage />
      <Where />
    </>
  );
}

function FixtureRecord() {
  const navigate = useNavigate();
  return (
    <>
      <Where />
      <button type='button' onClick={() => void navigate(-1)}>
        Return to inbox
      </button>
    </>
  );
}

const entry = (id: string, name: string, status = 'pending') => ({
  id,
  recordId: `lead-${id}`,
  entity: 'leads',
  status,
  createdAt: '2026-10-03T05:00:00.000Z',
  lead: {
    id: `lead-${id}`,
    name,
    company: null,
    ownerId: 'rep',
    status: 'working',
  },
  ai: { result: { recommendation: 'follow', summary: `${name} 的建议` } },
});

beforeEach(async () => {
  state.can = true;
  state.wide = true;
  state.assistant = true;
  state.api.mockReset();
  state.decisions = {
    data: [entry('e1', '周晓'), entry('e2', '林悦', 'accepted')],
    meta: { page: 1, pageSize: 100, total: 2, pending: 1 },
  };
  state.accessScope = 'rep:one';
  state.recordAccess = true;
  state.decisionsDenied = false;
  state.recordReads = [];
  state.withNotice = false;
  state.companyNotice = false;
  state.api.mockImplementation(async (path: string) => {
    if (path.startsWith('plans'))
      return { data: state.plans, meta: { total: state.plans.length } };
    if (path.startsWith('decisions')) {
      if (state.decisionsDenied) throw new Error('Access refused');
      return state.decisions;
    }
    const [entity, id] = path.split('/');
    if (entity && id) {
      state.recordReads.push(path);
      return { data: { record: { id } } };
    }
    return { data: {} };
  });
  state.plans = [];
  window.matchMedia = ((query: string) => ({
    matches: state.wide,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

const inboxMessage = {
  id: 'm1',
  deliveryId: 'd1',
  notificationId: 'n1',
  title: 'Synthetic CRM mention',
  body: 'Sample lead',
  readAt: '2026-10-03T08:03:00.000Z',
  createdAt: '2026-10-03T08:00:00.000Z',
};
const crmNotice = {
  notificationId: 'n1',
  source: 'crm',
  kind: 'info',
  type: 'mentioned',
  subject: { type: 'leads', id: 'lead-e1', label: null },
  data: {
    entity: 'leads',
    recordId: 'lead-e1',
    comment: { id: 'reply-1', thread: 'thread-1' },
  },
  count: 1,
  resolvedAt: null,
  outcome: null,
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  });

// The in-app notification plugin's inbox page in a started application
// (since template 2.0.0-beta.7): its own items none, what the CRM knows of
// them nothing, and the suggestions waiting as the decisions API counts them.
async function renderAt(path: string, locale = 'en-US'): Promise<void> {
  await renderWithApp(
    <Routes>
      <Route path='/inbox' element={<FixtureInbox />} />
      <Route path='/leads/:id/history' element={<FixtureRecord />} />
      <Route path='/crm/decisions' element={<DecisionsRedirect />} />
    </Routes>,
    {
      plugins: [notificationInApp({ inboxRoute: false, headerButton: false })],
      route: path,
      locale,
      namespace: metadataJson.name,
      namespaces: {
        [metadataJson.name]: {
          'en-US': async () => ({ default: enUS }),
          'de-DE': async () => ({ default: deDE }),
        },
      },
      strictTranslations: false,
      fetch: (request) => {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/unreadCount'))
          return json({ data: { count: 0 } });
        if (url.pathname.endsWith('/notificationInApp/messages'))
          return json({
            data: state.withNotice ? [inboxMessage] : [],
            meta: {},
          });
        if (url.pathname.endsWith('/notices')) {
          const notice = state.companyNotice
            ? {
                ...crmNotice,
                subject: { type: 'companies', id: 'company-1', label: null },
                data: {
                  ...crmNotice.data,
                  entity: 'companies',
                  recordId: 'company-1',
                },
              }
            : crmNotice;
          return json({ data: state.withNotice ? [notice] : [] });
        }
        if (url.pathname.endsWith('/decisions'))
          return json(state.can ? state.decisions : { error: {} });
        return json({ data: {} });
      },
    },
  );
}

describe("The inbox's AI suggestions", () => {
  it('opens on its view and opens the first beside the list', async () => {
    await renderAt('/inbox?view=todo');
    expect(await screen.findByText('panel e1')).toBeTruthy();
    // The CRM's tab over the list, named as the plugin's view (the CRM's
    // locale overrides), open, first, with the one waiting counted.
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'AI suggestions1',
      'Notifications',
    ]);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    // The handled ones under those waiting, without asking; no type filter
    // to pick, no mine/team switch, no keyboard hints.
    expect(await screen.findByText('林悦')).toBeTruthy();
    // Each says its kind by its menu icon, named on hover and to screen
    // readers, not by a tag.
    const kind = screen.getAllByTitle('线索')[0]!;
    expect(kind.querySelector('svg')).toBeTruthy();
    expect(kind.textContent).toBe('线索');
    expect(kind.querySelector('.sr-only')).toBeTruthy();
    expect(screen.queryByText('查看已处理的建议')).toBeNull();
    expect(screen.queryByRole('button', { name: '团队' })).toBeNull();
    expect(screen.getByTestId('where').textContent).toContain('decision=e1');
  });

  it('filters and sorts loaded suggestions while preserving the open decision', async () => {
    const user = userEvent.setup();
    await renderAt('/inbox?view=todo&kind=crm-decisions');
    expect(await screen.findByText('panel e1')).toBeVisible();
    const sort = await screen.findByRole('combobox', {
      name: '排序',
      exact: true,
    });
    const filter = screen.getByRole('combobox', { name: '类型', exact: true });
    await chooseTransferValue(user, sort, 'oldest');
    expect(sort).toHaveAttribute('data-value', 'oldest');
    await chooseTransferValue(user, filter, 'opportunities');
    expect(filter).toHaveAttribute('data-value', 'opportunities');
    expect(screen.getByText('当前打开的建议不在筛选范围内。')).toBeVisible();
    expect(screen.getByTestId('where').textContent).toContain('decision=e1');
    await chooseTransferValue(user, filter, 'all');
    expect(screen.queryByText('当前打开的建议不在筛选范围内。')).toBeNull();
    expect(screen.getByText('panel e1')).toBeVisible();
  });

  it('opens a handled one from the list and puts the pick in the address', async () => {
    await renderAt('/inbox?view=todo');
    await userEvent.click(await screen.findByText('林悦'));
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toContain('decision=e2'),
    );
    expect(screen.getByText('panel e2')).toBeTruthy();
  });

  // The two tabs stand for the plugin's views: Notifications is All, named
  // in the address, with nothing picked; AI suggestions is To do.
  it('switches between its tabs by the address', async () => {
    await renderAt('/inbox?view=todo');
    expect(await screen.findByText('panel e1')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /Notifications/u }));
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe('/inbox?view=all'),
    );
    expect(screen.getByRole('tab', { name: /Notifications/u })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(screen.getByRole('tab', { name: /AI suggestions/u }));
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toContain('view=todo'),
    );
  });

  it('opens on the AI suggestions without a view', async () => {
    await renderAt('/inbox');
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toContain('view=todo'),
    );
    expect(
      screen.getByRole('tab', { name: /AI suggestions/u }),
    ).toHaveAttribute('aria-selected', 'true');
  });

  it('stays on a notification an address picks', async () => {
    await renderAt('/inbox?item=n1');
    expect(
      await screen.findByRole('tab', { name: /Notifications/u }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('where').textContent).toBe('/inbox?item=n1');
  });

  it('opens nothing by itself on a narrow screen', async () => {
    state.wide = false;
    await renderAt('/inbox?view=todo');
    expect(await screen.findByText('周晓')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/inbox?view=todo');
  });

  it('restores the selected decision and its filters from the record page, then focuses the row on a narrow screen', async () => {
    state.wide = false;
    const user = userEvent.setup();
    const path = '/inbox?view=todo&decisionType=leads&decisionOrder=oldest';
    await renderAt(path);
    await user.click(await screen.findByText('周晓'));
    expect(await screen.findByText('panel e1')).toBeVisible();
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveFocus();
    const fullPage = screen.getByLabelText('整页打开');
    expect(fullPage).toHaveAttribute('href', '/leads/lead-e1/history?focus=e1');
    await user.click(fullPage);
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/leads/lead-e1/history?focus=e1',
    );
    await user.click(screen.getByRole('button', { name: 'Return to inbox' }));
    expect(await screen.findByText('panel e1')).toBeVisible();
    expect(screen.getByTestId('where')).toHaveTextContent(
      path + '&decision=e1',
    );
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() =>
      expect(screen.getByText('周晓').closest('button')).toHaveFocus(),
    );
  });

  it('leaves the old version unresolved when the same record has a newer suggestion', async () => {
    state.wide = false;
    state.decisions = {
      data: [
        {
          ...entry('e2', '新建议'),
          recordId: 'lead-e1',
          lead: entry('e1', '新建议').lead,
        },
      ],
      meta: { total: 1, pending: 1 },
    };
    await renderAt('/inbox?view=todo&decision=e1');
    expect(await screen.findByRole('status', { name: '' })).toBeVisible();
    expect(screen.queryByText('panel e2')).toBeNull();
    expect(screen.queryByLabelText('整页打开')).toBeNull();
    expect(state.recordReads).toEqual([]);
  });

  it('retires the pane and old list while access is being rechecked and after denial', async () => {
    await renderAt('/inbox?view=todo&decision=e1');
    expect(await screen.findByText('panel e1')).toBeVisible();
    act(() => {
      state.accessScope = undefined;
      refreshPage();
    });
    expect(screen.queryByText('panel e1')).toBeNull();
    expect(screen.queryByText('周晓')).toBeNull();
    act(() => {
      state.accessScope = 'rep:two';
      state.decisionsDenied = true;
      state.recordAccess = false;
      refreshPage();
    });
    await waitFor(() =>
      expect(
        state.api.mock.calls.filter(([path]) =>
          String(path).startsWith('decisions'),
        ).length,
      ).toBeGreaterThan(1),
    );
    expect(screen.queryByText('panel e1')).toBeNull();
    expect(screen.queryByLabelText('整页打开')).toBeNull();
    expect(state.recordReads).toEqual(['leads/lead-e1']);
  });

  it('opens the precise reply from a notification and returns keyboard focus to the notification', async () => {
    state.wide = false;
    state.withNotice = true;
    const user = userEvent.setup();
    await renderAt('/inbox?view=all');
    expect(await screen.findByText('panel reply-1')).toBeVisible();
    const card = await screen.findByRole('button', {
      name: /^Synthetic CRM mention/,
    });
    await user.click(card);
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(
        '/inbox?view=all&item=m1',
      ),
    );
    expect(await screen.findByText('panel reply-1')).toBeVisible();
    const link = screen.getByLabelText('整页打开');
    expect(link).toHaveAttribute(
      'href',
      '/leads/lead-e1/history?focus=reply-1',
    );
    await user.click(link);
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/leads/lead-e1/history?focus=reply-1',
    );
    await user.click(screen.getByRole('button', { name: 'Return to inbox' }));
    expect(await screen.findByText('panel reply-1')).toBeVisible();
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/inbox?view=all&item=m1',
    );
    await user.click(screen.getByRole('button', { name: 'Back to the list' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Synthetic CRM mention/ }),
      ).toHaveFocus(),
    );
  });

  it('links a company reply to the CRM history rather than the acquisition chronology', async () => {
    state.withNotice = true;
    state.companyNotice = true;
    await renderAt('/inbox?view=all&item=m1');
    expect(await screen.findByText('panel reply-1')).toBeVisible();
    expect(screen.getByLabelText('整页打开')).toHaveAttribute(
      'href',
      '/companies/company-1/crmHistory?focus=reply-1',
    );
  });

  it('keeps focus on the way back when a notification id is unavailable', async () => {
    state.wide = false;
    state.withNotice = true;
    const user = userEvent.setup();
    await renderAt('/inbox?view=all&item=stale', 'de-DE');
    const back = await screen.findByRole('button', {
      name: 'Zurück',
    });
    expect(back).toHaveFocus();
    expect(await screen.findByText('Keine Ergebnisse')).toBeVisible();
    expect(screen.queryByText('panel reply-1')).toBeNull();
    expect(screen.queryByLabelText('整页打开')).toBeNull();
    await user.click(back);
    expect(screen.getByTestId('where')).toHaveTextContent('/inbox?view=all');
  });

  it('clears a withdrawn decision grant and leaves notifications available', async () => {
    await renderAt('/inbox?view=todo&decision=e1&decisionOrder=oldest');
    expect(await screen.findByText('panel e1')).toBeVisible();
    act(() => {
      state.can = false;
      refreshPage();
    });
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/inbox?view=all'),
    );
    expect(screen.queryByText('panel e1')).toBeNull();
    expect(screen.queryByText('周晓')).toBeNull();
  });

  // An approval's review handled says what became of it, as a lead's does:
  // here the applicant withdrew the approval, which voided the review.
  it("says an approval's review was withdrawn", async () => {
    state.decisions = {
      data: [
        entry('e1', '周晓'),
        {
          id: 'r1',
          recordId: 'ap-1',
          entity: 'approvals',
          status: 'superseded',
          createdAt: '2026-10-03T05:00:00.000Z',
          approval: {
            id: 'ap-1',
            name: '源码交付条款',
            topic: 'contractTerms',
            status: 'withdrawn',
            ownerId: 'rep',
            opportunityId: 'opp-1',
            opportunity: '老板电器',
          },
          ai: {
            approvalOutcome: 'withdrawn',
            retiredById: 'rep',
            retiredAt: '2026-10-03T06:00:00.000Z',
            result: { recommendation: 'conditional', summary: '改为源码托管' },
          },
        },
      ],
      meta: { page: 1, pageSize: 100, total: 2, pending: 1 },
    };
    await renderAt('/inbox?view=todo&kind=crm-decisions');
    const item = (await screen.findByText('源码交付条款')).closest('button')!;
    expect(item.textContent).toContain('已撤回');
    expect(within(item).getByText(/建议有条件批准/u)).toBeTruthy();
  });

  it('shows what the AI suggested without a model to ask, as an external demo does', async () => {
    state.assistant = false;
    await renderAt('/inbox?view=todo');
    expect(await screen.findByText('panel e1')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /AI suggestions/u }),
    ).toHaveAttribute('aria-current', 'true');
    expect(await screen.findByText('林悦')).toBeTruthy();
  });

  it('is notifications alone without the page grant', async () => {
    state.can = false;
    await renderAt('/inbox?view=todo');
    expect(
      await screen.findByRole('button', {
        name: /Mark notifications as read/u,
      }),
    ).toBeTruthy();
    expect(screen.queryByText('周晓')).toBeNull();
    // Notifications alone, so no tabs.
    expect(screen.queryByRole('tab')).toBeNull();
    // The suggestions are never asked for.
    expect(state.api.mock.calls).toEqual([]);
  });

  it('opens on the notifications without the page grant', async () => {
    state.can = false;
    await renderAt('/inbox');
    expect(
      await screen.findByRole('button', {
        name: /Mark notifications as read/u,
      }),
    ).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/inbox');
  });

  it("opens Waiting on me's old address in the inbox", async () => {
    await renderAt('/crm/decisions?entry=e2');
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe(
        '/inbox?view=todo&kind=crm-decisions&decision=e2',
      ),
    );
    expect(await screen.findByText('panel e2')).toBeTruthy();
  });

  it("groups the notifications as the plugin does, today's then the earlier ones, after the suggestions", async () => {
    const { useCrmInboxRegistry } =
      await import('../../client/components/crm/inbox-decisions.js');
    const { result } = renderHook(() => useCrmInboxRegistry());
    expect(result.current.registry.categories.map((c) => c.id)).toEqual([
      'crm-decisions',
      'today',
      'info',
    ]);
  });
});

// A plan an agent proposed is a category of To do beside the suggestions,
// for the reader who has any; its card is decided in the detail pane.
const plan = (status = 'pending') => ({
  id: 'p1',
  title: '新增展会线索周晓',
  summary: null,
  status,
  revision: 1,
  proposerUserId: 'rep',
  agentId: 'a1',
  agentName: 'AI',
  runId: 'r1',
  conversationId: 'c1',
  deciderUserId: status === 'pending' ? null : 'rep',
  decidedAt: status === 'pending' ? null : '2026-10-03T06:00:00.000Z',
  failure: null,
  expiresAt: '2099-01-01T00:00:00.000Z',
  createdAt: '2026-10-03T05:00:00.000Z',
  steps: [
    {
      id: 's1',
      position: 1,
      op: 'record.update',
      ref: null,
      params: {},
      check: {
        entity: 'leads',
        id: 'lead-1',
        name: '周晓',
        changes: [{ field: 'name', from: '周小', to: '周晓' }],
      },
      status: 'pending',
      result: null,
    },
  ],
  titles: {},
});

// The changes agents suggest in conversations are decided in their
// conversation and on the records they change, never in the inbox.
describe('The inbox and the changes suggested in conversations', () => {
  it('lists none of them, waiting or not', async () => {
    state.plans = [plan(), { ...plan('executed'), id: 'p2' }];
    await renderAt('/inbox?view=todo');
    expect(await screen.findByText('panel e1')).toBeTruthy();
    expect(screen.queryByText('新增展会线索周晓')).toBeNull();
    // Nor are they asked for.
    expect(
      state.api.mock.calls.filter(([path]) => String(path).startsWith('plans')),
    ).toEqual([]);
  });
});
