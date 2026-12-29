import {
  focusManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferValue,
  openTransferSelect,
  transferOptions,
} from './helpers/transfer-select.js';
import type { ReactNode } from 'react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '../../client/components/ui/sidebar.js';
import { crmEn } from '../../client/locales/crm/index.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

// The global search: ⌘K, keyword results grouped by kind, going to a record
// or its list, and asking the AI, which opens its panel on the question.

const state = vi.hoisted(() => ({
  assistant: true,
  // A read-only demo site (Demo Mode).
  demoSite: false,
  requests: [] as string[],
  reportsAccess: true,
  settingsAccess: false,
  formulaRequests: [] as AbortSignal[],
  refetchFormula: undefined as (() => Promise<never>) | undefined,
  delayAnswer: undefined as (() => Promise<string>) | undefined,
}));

const profileId = 'c1b98430-4ea6-474a-8d0d-cd8091f37f58';
const otherProfileId = '7358581e-015b-4bb9-84bb-d19808247cf3';
const tableId = 'table-1';
const fieldId = 'field-1';

vi.mock('@nocobase/app-plugin-demo-mode/client', () => ({
  useDemoMode: () => state.demoSite,
}));

vi.mock('@nocobase/app-plugin-authorization/client', async (load) => ({
  ...(await load<object>()),
  useCan: () => ({ can: state.reportsAccess, isPending: false }),
}));

function english(key: string, options: Record<string, unknown> = {}): string {
  let value: unknown = crmEn;
  for (const part of key.split('.'))
    value = (value as Record<string, unknown> | undefined)?.[part];
  const textValue = typeof value === 'string' ? value : key;
  return textValue.replace(/\{\{(\w+)\}\}/gu, (_, name: string) =>
    String(options[name] ?? ''),
  );
}

const lead = {
  id: 'l1',
  name: 'Zhou Wei',
  company: 'Orbit Kitchen',
  status: 'new',
};
const company = { id: 'a1', name: 'Orbit Group', industry: 'retail' };

vi.mock('../../client/components/crm/api.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../client/components/crm/api.js')>();
  return {
    ...actual,
    useMetadata: () => ({
      data: {
        assistant: state.assistant,
        definitions: {
          leads: { fields: [{ key: 'status', type: 'select' }] },
          companies: { fields: [{ key: 'industry', type: 'select' }] },
        },
        settings: { timeZone: 'Asia/Shanghai' },
      },
    }),
    useCrmText: () => ({ text: english, language: 'en-US' }),
    useCrmScopeKey: () => ['crm', 'u1', 'en-US'],
    useEvidenceQuery: (
      path: string,
      enabled = true,
      formulaProfileId?: string,
    ) => {
      const query = useQuery({
        queryKey: ['evidence', path, formulaProfileId],
        enabled,
        gcTime: 0,
        refetchOnWindowFocus: 'always',
        queryFn: ({ signal }) => {
          state.requests.push(path);
          if (path === 'workspace')
            return { settingsAccess: state.settingsAccess };
          if (path === 'systemSettings/officeDirectory')
            return [
              { profileId, name: 'Workshop' },
              { profileId: otherProfileId, name: 'Field service' },
              { profileId: 'old', name: 'Archived', inactive: true },
            ];
          if (path.includes('/businessRecords?'))
            return {
              profileId: formulaProfileId,
              schemaRevision: 12,
              tables: [{ id: tableId, name: 'Shipments' }],
            };
          state.formulaRequests.push(signal);
          if (state.refetchFormula) return state.refetchFormula();
          const params = new URLSearchParams(path.split('?')[1]);
          if (params.get('profileId') !== formulaProfileId)
            throw new Error('Missing profile evidence scope');
          if (
            ['recordSearch', 'allRecordSearch'].includes(
              params.get('view') ?? '',
            )
          )
            return {
              profileId: formulaProfileId,
              revision: 12,
              count: 8,
              rows: ['A', 'B'].map((recordId) => ({
                recordId,
                recordName: 'Shipment ' + recordId,
                fieldId,
                tableId,
                fieldName: 'Quantity',
                tableName: 'Shipments',
                result: { ok: true, value: '3', unit: 'piece' },
              })),
            };
          if (params.get('search') === 'hold') return new Promise(() => {});
          return {
            profileId: params.get('profileId'),
            count: 6,
            rows: [
              {
                tableId,
                fieldId,
                tableName: 'Inventory',
                fieldName: 'Order quantity',
                result: {
                  ok: true,
                  value: '2.50',
                  unit: 'piece',
                  rounded: true,
                },
              },
            ],
          };
        },
      });
      return {
        ...query,
        accessScope: enabled ? (formulaProfileId ?? 'verified') : undefined,
        data: enabled ? query.data : undefined,
      };
    },
    useCrmApi:
      () =>
      (path: string): Promise<unknown> => {
        state.requests.push(path);
        if (path === 'search?q=delayed') return new Promise(() => {});
        if (path === 'search?q=empty') return Promise.resolve({ data: [] });
        if (path.startsWith('search?'))
          return Promise.resolve({
            data: [
              {
                entity: 'leads',
                total: 7,
                rows: [lead],
                titles: {},
                names: {},
              },
              {
                entity: 'companies',
                total: 1,
                rows: [company],
                titles: {},
                names: {},
              },
            ],
          });
        return Promise.resolve({ data: [], total: 0 });
      },
  };
});
vi.mock(
  '../../client/components/crm/agent-chat/ask.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../client/components/crm/agent-chat/ask.js')
      >();
    return {
      ...actual,
      useSearchAnswer: () => {
        const answer = actual.useSearchAnswer();
        return state.delayAnswer
          ? { ...answer, start: state.delayAnswer }
          : answer;
      },
    };
  },
);

// The assistant on the Agents plugin (tests/setup/agent-chat-fake).
vi.mock('@nocobase/app-plugin-agents/client/chat', async (importOriginal) =>
  (await import('../setup/agent-chat-fake.js')).fakeChatModule(
    await importOriginal(),
  ),
);
const { chatFake } = await import('../setup/agent-chat-fake.js');

const { GlobalSearchProvider } =
  await import('../../client/components/crm/global-search.js');
const { GlobalSearchDialog, SearchHeaderButton, SearchNavButton } =
  await import('../../client/components/crm/search-dialog.js');

function Where() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid='where'>{location.pathname + location.search}</output>
      <button onClick={() => void navigate(-1)}>Browser back</button>
    </>
  );
}

function renderSearch(extra?: ReactNode, open = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/tasks']}>
        <SidebarProvider defaultOpen={open}>
          <GlobalSearchProvider>
            <SearchHeaderButton />
            <SearchNavButton />
            <GlobalSearchDialog />
            {extra}
            <Routes>
              <Route path='*' element={<Where />} />
            </Routes>
          </GlobalSearchProvider>
        </SidebarProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const pressShortcut = () =>
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }),
    );
  });

describe('the global search', () => {
  beforeEach(() => {
    state.assistant = true;
    state.reportsAccess = true;
    state.requests = [];
    state.settingsAccess = false;
    state.formulaRequests = [];
    state.refetchFormula = undefined;
    state.delayAnswer = undefined;
    chatFake.reset();
    chatFake.messages = [
      {
        id: 'm1',
        role: 'assistant',
        metadata: {
          conversationId: 'c1',
          createdAt: '2026-10-12T08:00:00.000Z',
          revision: 1,
        },
        parts: [
          { type: 'text', text: 'Orbit has two open leads.', state: 'done' },
        ],
      },
    ];
    // cmdk measures its list and scrolls the selection into view.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });
  afterEach(() => {
    focusManager.setFocused(undefined);
    vi.unstubAllGlobals();
  });

  it('opens with the shortcut, lists matches by kind, and goes to a record', async () => {
    const user = userEvent.setup();
    renderSearch();
    pressShortcut();
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('combobox', {
      name: english('globalSearch.placeholder'),
    });
    await user.type(input, 'orbit');
    expect(
      await within(dialog).findByText(`${english('entities.leads')} · 7`),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(`${english('entities.companies')} · 1`),
    ).toBeTruthy();
    expect(state.requests).toContain('search?q=orbit');
    expect(state.requests).not.toContain('systemSettings/officeDirectory');
    // The typed word in bold, in the name and on the detail line.
    expect(
      within(dialog)
        .getAllByText('Orbit')
        .every((node) => node.tagName === 'STRONG'),
    ).toBe(true);
    // The first result is selected; Enter opens it.
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('where').textContent).toBe('/leads/l1');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not open a stale record while the updated search is pending', async () => {
    const user = userEvent.setup();
    state.assistant = false;
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    const input = dialog.getByRole('combobox');
    await user.type(input, 'orbit');
    await dialog.findByText(`${english('entities.leads')} · 7`);

    await user.clear(input);
    await user.type(input, 'delayed');
    await waitFor(() => expect(state.requests).toContain('search?q=delayed'));
    expect(dialog.queryAllByRole('option')).toHaveLength(0);
    expect(dialog.getByText(english('globalSearch.searching'))).toHaveAttribute(
      'role',
      'status',
    );
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent('/tasks');
    expect(input).toHaveFocus();
  });

  it('returns to the source route and restores the search text on reopening', async () => {
    const user = userEvent.setup();
    renderSearch();
    const trigger = screen.getByRole('button', {
      name: english('globalSearch.label'),
    });
    trigger.focus();
    await user.keyboard('{Enter}');
    const input = within(await screen.findByRole('dialog')).getByRole(
      'combobox',
    );
    expect(input).toHaveFocus();
    await user.type(input, 'orbit');
    await screen.findByText(`${english('entities.leads')} · 7`);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.keyboard('{Enter}');
    const results = within(await screen.findByRole('dialog'));
    expect(results.getByRole('combobox')).toHaveValue('orbit');
    await results.findByText(`${english('entities.leads')} · 7`);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/leads?search=orbit',
    );
    await user.click(screen.getByRole('button', { name: 'Browser back' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/tasks');
    pressShortcut();
    expect(await screen.findByRole('combobox')).toHaveValue('orbit');
  });

  it('distinguishes rows of the same field and opens a record or the whole filtered report', async () => {
    const user = userEvent.setup();
    state.settingsAccess = true;
    renderSearch();
    for (const all of [false, true]) {
      pressShortcut();
      const dialog = within(await screen.findByRole('dialog'));
      const input = dialog.getByRole('combobox', {
        name: english('globalSearch.placeholder'),
      });
      if (!all) await user.type(input, 'orbit');
      await chooseTransferValue(
        user,
        await dialog.findByRole('combobox', { name: 'Profile for formulas' }),
        profileId,
      );
      await chooseTransferValue(
        user,
        await dialog.findByRole('combobox', { name: 'Business table' }),
        tableId,
      );
      await dialog.findByText('Shipment A');
      expect(dialog.queryByText('Order quantity')).toBeNull();
      expect(state.requests).toContain(
        `systemSettings/officeProfile/formulaResults?profileId=${profileId}&search=orbit&view=recordSearch&tableId=${tableId}`,
      );
      await user.click(
        dialog.getByText(all ? 'All 8 in Formula matches' : 'Shipment B'),
      );
      const href = screen.getByTestId('where');
      expect(href).toHaveTextContent(`formulaBusinessTable=${tableId}`);
      expect(href).toHaveTextContent('formulaView=records');
      expect(href).toHaveTextContent(
        all ? 'formulaSearch=orbit' : 'formulaRecord=B',
      );
    }
  });

  it('keeps combined report scope through individual hits and full result links', async () => {
    const user = userEvent.setup();
    state.settingsAccess = true;
    renderSearch();
    for (const all of [false, true]) {
      pressShortcut();
      const dialog = within(await screen.findByRole('dialog'));
      const input = dialog.getByRole('combobox', {
        name: english('globalSearch.placeholder'),
      });
      if (!all) await user.type(input, 'orbit');
      await chooseTransferValue(
        user,
        await dialog.findByRole('combobox', { name: 'Profile for formulas' }),
        profileId,
      );
      await chooseTransferValue(
        user,
        await dialog.findByRole('combobox', { name: 'Business table' }),
        'all',
      );
      await dialog.findByText('Shipment A');
      expect(dialog.queryByText('Order quantity')).toBeNull();
      expect(state.requests).toContain(
        `systemSettings/officeProfile/formulaResults?profileId=${profileId}&search=orbit&view=allRecordSearch`,
      );
      await user.click(
        dialog.getByText(all ? 'All 8 in Formula matches' : 'Shipment B'),
      );
      const href = screen.getByTestId('where');
      if (all) expect(href).not.toHaveTextContent('formulaBusinessTable=');
      else expect(href).toHaveTextContent(`formulaBusinessTable=${tableId}`);
      expect(href).toHaveTextContent('formulaView=allRecords');
      expect(href).toHaveTextContent(
        all ? 'formulaSearch=orbit' : 'formulaRecord=B',
      );
    }
  });

  it('searches an explicitly selected active profile and opens its report', async () => {
    const user = userEvent.setup();
    state.settingsAccess = true;
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    const input = dialog.getByRole('combobox', {
      name: english('globalSearch.placeholder'),
    });
    const profile = await dialog.findByRole('combobox', {
      name: 'Profile for formulas',
    });
    const profiles = await openTransferSelect(user, profile);
    expect(profiles.queryByRole('option', { name: 'Archived' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(profile).toHaveFocus();
    await user.type(input, 'orbit');
    await dialog.findByText(`${english('entities.leads')} · 7`);
    expect(state.formulaRequests).toHaveLength(0);

    profile.focus();
    await user.keyboard('{Enter}');
    const profileOptions = await transferOptions(profile);
    await user.keyboard('{Home}{ArrowDown}');
    expect(
      profileOptions.getByRole('option', { name: 'Workshop' }),
    ).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(profile).toHaveFocus();
    expect(await dialog.findByText('Order quantity')).toBeTruthy();
    expect(dialog.getByText('≈ 2.5 Pieces')).toBeTruthy();
    expect(state.requests).toContain(
      `systemSettings/officeProfile/formulaResults?profileId=${profileId}&search=orbit&view=search`,
    );
    expect(dialog.getByText(`${english('entities.leads')} · 7`)).toBeTruthy();

    await user.click(dialog.getByText('Order quantity'));
    expect(screen.getByTestId('where')).toHaveTextContent(
      `/reports?scope=mine&section=reports.formulas&formulaProfile=${profileId}&formulaTable=${tableId}&formulaField=${fieldId}`,
    );

    pressShortcut();
    const reopened = within(await screen.findByRole('dialog'));
    expect(reopened.queryByText('Order quantity')).toBeNull();
    await chooseTransferValue(
      user,
      await reopened.findByRole('combobox', { name: 'Profile for formulas' }),
      profileId,
    );
    await user.click(await reopened.findByText('All 6 in Formula matches'));
    expect(screen.getByTestId('where')).toHaveTextContent(
      `/reports?scope=mine&section=reports.formulas&formulaProfile=${profileId}&formulaSearch=orbit`,
    );
  });

  it('keeps the profile selector unavailable without Reports page access', async () => {
    const user = userEvent.setup();
    state.settingsAccess = true;
    state.reportsAccess = false;
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByRole('combobox'), 'orbit');
    await dialog.findByText(`${english('entities.leads')} · 7`);
    expect(
      dialog.queryByRole('combobox', { name: 'Profile for formulas' }),
    ).toBeNull();
    expect(state.requests).not.toContain('systemSettings/officeDirectory');
    expect(state.formulaRequests).toHaveLength(0);
  });

  it('hides an old result on input change and cancels its pending profile read', async () => {
    const user = userEvent.setup();
    state.settingsAccess = true;
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    const input = dialog.getByRole('combobox', {
      name: english('globalSearch.placeholder'),
    });
    const profile = await dialog.findByRole('combobox', {
      name: 'Profile for formulas',
    });
    await chooseTransferValue(user, profile, profileId);
    await user.type(input, 'orbit');
    await dialog.findByText('Order quantity');

    await user.clear(input);
    expect(dialog.queryByText('Order quantity')).toBeNull();
    await user.type(input, 'hold');
    await waitFor(() => expect(state.formulaRequests).toHaveLength(2));
    const pending = state.formulaRequests[1];
    expect(pending.aborted).toBe(false);
    await chooseTransferValue(user, profile, otherProfileId);
    expect(pending.aborted).toBe(true);
    expect(dialog.queryByText('Order quantity')).toBeNull();
    await waitFor(() => expect(state.formulaRequests).toHaveLength(3));
    pressShortcut();
    expect(state.formulaRequests[2].aborted).toBe(true);
  });

  it('hides a formula while rechecking focus and after a refused read', async () => {
    const user = userEvent.setup();
    state.settingsAccess = true;
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    const input = dialog.getByRole('combobox', {
      name: english('globalSearch.placeholder'),
    });
    const profile = await dialog.findByRole('combobox', {
      name: 'Profile for formulas',
    });
    await chooseTransferValue(user, profile, profileId);
    await user.type(input, 'orbit');
    await dialog.findByText('Order quantity');

    let refuse: (() => void) | undefined;
    state.refetchFormula = () =>
      new Promise((_, reject) => {
        refuse = () => reject(new Error('Forbidden'));
      });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await dialog.findByText('Loading report…');
    expect(dialog.queryByText('Order quantity')).toBeNull();
    act(() => refuse?.());
    await dialog.findByText('The report could not be loaded.');
    expect(dialog.queryByText('Order quantity')).toBeNull();
  });

  it('clears only the selected profile on an access-withdrawal signal', async () => {
    const user = userEvent.setup();
    state.settingsAccess = true;
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    const input = dialog.getByRole('combobox', {
      name: english('globalSearch.placeholder'),
    });
    const profile = await dialog.findByRole('combobox', {
      name: 'Profile for formulas',
    });
    await chooseTransferValue(user, profile, profileId);
    await user.type(input, 'orbit');
    await dialog.findByText('Order quantity');

    act(() => withdrawTrialAccess(otherProfileId));
    expect(dialog.getByText('Order quantity')).toBeTruthy();
    act(() => withdrawTrialAccess(profileId));
    expect(dialog.queryByText('Order quantity')).toBeNull();
    expect(
      await dialog.findByRole('combobox', { name: 'Profile for formulas' }),
    ).toHaveAttribute('data-value', '');
    expect(state.formulaRequests).toHaveLength(1);
  });

  it('sits beside the brand, and in the collapsed sidebar under the overview', () => {
    const label = new RegExp(english('globalSearch.label'));
    const { unmount } = renderSearch();
    // Expanded: the icon button alone.
    expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    expect(screen.queryByText(english('globalSearch.label'))).toBeNull();
    unmount();
    // Collapsed: the menu's item, which shows its label.
    renderSearch(undefined, false);
    expect(screen.getByText(english('globalSearch.label'))).toBeTruthy();
  });

  it("opens a kind's whole list with the search, and asks the AI from the last row", async () => {
    const user = userEvent.setup();
    renderSearch();
    await user.click(
      screen.getByRole('button', {
        name: new RegExp(english('globalSearch.label')),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('combobox'), 'orbit');
    await user.click(
      await within(dialog).findByText(
        english('globalSearch.showAllIn', {
          list: english('entities.leads'),
          count: 7,
        }),
      ),
    );
    expect(screen.getByTestId('where').textContent).toBe('/leads?search=orbit');
    pressShortcut();
    const again = await screen.findByRole('dialog');
    await user.click(
      await within(again).findByText(
        english('globalSearch.askAbout', { text: 'orbit' }),
      ),
    );
    // The question goes to the assistant in a conversation of the search's
    // own, answered in the dialog; the panel opens only on going on asking,
    // which keeps it.
    await waitFor(() => expect(chatFake.sent).toHaveLength(1));
    expect(chatFake.created[0]).toMatchObject({
      agentId: 'online',
      source: 'crm-search',
      config: { scope: ['crm'] },
    });
    expect(chatFake.sent[0]).toMatchObject({ content: 'orbit' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(chatFake.opened).toEqual([]);
    expect(await screen.findByText('Orbit has two open leads.')).toBeTruthy();
    await user.click(
      screen.getByRole('button', {
        name: english('globalSearch.continueAsking'),
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(state.requests).toContain('searchAnswers/c1/keep'),
    );
    expect(chatFake.opened).toEqual([{ conversationId: 'c1', view: 'chat' }]);
  });

  it('returns from an answer with the keyboard, restoring search focus and the active option', async () => {
    const user = userEvent.setup();
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    const input = dialog.getByRole('combobox');
    await user.type(input, 'orbit');
    await dialog.findByText(`${english('entities.leads')} · 7`);
    await user.keyboard('{End}{Enter}');
    await waitFor(() => expect(chatFake.sent).toHaveLength(1));
    expect(
      dialog.getByRole('button', {
        name: english('globalSearch.backToResults'),
      }),
    ).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(state.requests).toContain('searchAnswers/c1'));
    expect(chatFake.opened).toEqual([]);
    const returnedInput = dialog.getByRole('combobox');
    expect(returnedInput).toHaveValue('orbit');
    expect(returnedInput).toHaveFocus();
    expect(
      dialog.getByRole('option', {
        name: english('globalSearch.askAbout', { text: 'orbit' }),
        selected: true,
      }),
    ).toHaveAttribute(
      'id',
      returnedInput.getAttribute('aria-activedescendant'),
    );
    await user.keyboard('{Home}{Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent('/leads/l1');
  });

  it('discards a late answer after returning before creation finishes', async () => {
    const user = userEvent.setup();
    let finish: (id: string) => void = () => undefined;
    state.delayAnswer = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    renderSearch();
    pressShortcut();
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByRole('combobox'), 'empty');
    await user.click(
      await dialog.findByRole('option', {
        name: english('globalSearch.askAbout', { text: 'empty' }),
      }),
    );
    expect(
      dialog.getByRole('button', {
        name: english('globalSearch.continueAsking'),
      }),
    ).toBeDisabled();
    await user.keyboard('{Enter}');
    expect(dialog.getByRole('combobox')).toHaveFocus();
    await act(async () => finish('delayed-answer'));
    expect(chatFake.stopped).toEqual(['delayed-answer']);
    expect(state.requests).toContain('searchAnswers/delayed-answer');
    expect(dialog.getByRole('combobox')).toHaveFocus();
  });

  it('offers the AI disabled with the reason while the chat cannot start, and not at all with the assistant off', async () => {
    const user = userEvent.setup();
    // A demo site takes no question.
    state.demoSite = true;
    const first = renderSearch();
    pressShortcut();
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('combobox'), 'orbit');
    const askRow = await within(dialog).findByText(
      english('globalSearch.askAbout', { text: 'orbit' }),
    );
    expect(askRow.closest('[cmdk-item]')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    // The reason in the open, since a disabled row takes no pointer.
    expect(
      within(dialog).getByText(english('agentPanel.demoSite')),
    ).toBeTruthy();
    first.unmount();
    state.demoSite = false;

    state.assistant = false;
    chatFake.reset();
    renderSearch();
    pressShortcut();
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('combobox'), 'orbit');
    await within(dialog).findByText(`${english('entities.leads')} · 7`);
    expect(
      within(dialog).queryByText(
        english('globalSearch.askAbout', { text: 'orbit' }),
      ),
    ).toBeNull();
  });

  it('does not open over another dialog', () => {
    renderSearch(<div role='dialog' aria-label='Another' />);
    pressShortcut();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, isComposing: true });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });
});

vi.mock('../../client/components/crm/directory-data.js', () => ({
  useDirectory: () => ({ data: undefined }),
}));
