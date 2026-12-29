import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  definitions,
  defaultSettings,
} from '../../server/providers/crm/schema.js';
import { crmEn } from '../../client/locales/crm/index.js';
import enUS from '../../client/locales/en-US.js';

// A CRM list's filters (client/pages/crm-list.tsx): a Filters menu in the
// header with its keyword box, the applied conditions following it as
// chips, all kept in the address.

function lookup(
  root: unknown,
  key: string,
  options?: Record<string, unknown>,
): string {
  let value: unknown = root;
  for (const part of key.split('.'))
    value = (value as Record<string, unknown> | undefined)?.[part];
  if (typeof value !== 'string')
    return typeof options?.defaultValue === 'string'
      ? options.defaultValue
      : key;
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    String(options?.[name] ?? ''),
  );
}

const state = vi.hoisted(() => ({
  api: vi.fn(),
  demometal: false,
  canExport: false,
  fields: "*" as "*" | string[],
  revision: "initial",
  language: "en-US",
  user: "rep",
  download: vi.fn(),
}));

vi.mock('../../client/components/crm/office-recipient-entry.js', () => ({
  OfficeRecipientEntry: () => null,
}));
vi.mock('../../client/components/crm/csv.js', async (load) => ({
  ...(await load<object>()),
  downloadCsv: state.download,
}));
vi.mock('@nocobase/i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      lookup(enUS, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useCan: () => ({ can: true, isPending: false, error: undefined }),
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../client/components/crm/api.js')>();
  const person = (id: string, name: string) => ({
    id,
    name,
    roles: ['sales-representative'],
    disabled: false,
    canApprove: false,
  });
  const metadata = {
    userId: 'rep',
    settings: { ...defaultSettings, timeZone: 'Asia/Shanghai' },
    definitions,
    users: [person('rep', 'Mia Chen'), person('lee', 'Lee Park')],
    permissions: {
      contacts: { read: { fields: '*' }, create: true },
    },
    export: false,
  };
  return {
    ...actual,
    useCrmApi: () => state.api,
    useRefresh: () => () => Promise.resolve(),
    useEvidenceQuery: (path: string, enabled = true) =>
      useQuery({
        queryKey: ['evidence', 'rep', path],
        queryFn: () =>
          (state.api(path) as Promise<{ data: unknown }>).then((r) => r.data),
        enabled,
      }),
    useCrmScopeKey: () => ['crm', state.user, state.language, state.revision],
    useMetadata: () => ({
      data: {
        ...metadata,
        userId: state.user,
        demometalDirectory: state.demometal,
        export: state.canExport,
        permissions: { contacts: { read: { fields: state.fields }, create: true }, tasks: { read: { fields: '*' } } },
      },
    }),
    // Asked through the test's API, as the hook asks the application's.
    useCrmQuery: (path: string, enabled = true) =>
      useQuery({
        queryKey: ['crm', path],
        queryFn: () =>
          (state.api(path) as Promise<{ data: unknown }>).then((r) => r.data),
        enabled,
      }),
    useCrmText: () => ({
      text: Object.assign(
        (key: string, options?: Record<string, unknown>) =>
          key.startsWith('nativeFields.')
            ? 'Persönlicher Titel'
            : lookup(crmEn, key, options),
        {
          hasLabel: (id: string) =>
            state.canExport && ['contacts.name', 'contacts.phone'].includes(id),
        },
      ),
      language: state.language,
    }),
  };
});

const { default: CrmListPage } = await import('../../client/pages/crm-list.js');

const contact = {
  id: 'c1',
  name: 'Ana Souza',
  ownerId: 'rep',
  employed: true,
};

function Location() {
  const location = useLocation();
  return <output data-testid='location'>{location.search}</output>;
}

function TaskTestDetail() {
  const navigate = useNavigate();
  return <button onClick={() => void navigate(-1)}>Zurück zur Kalenderansicht</button>;
}

function renderList(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path='/tasks/:id' element={<TaskTestDetail />} />
          <Route
            path={path.startsWith('/tasks') ? '/tasks' : '/contacts'}
            element={
              <>
                <CrmListPage />
                <Location />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(page());
  return () => rerender(page());
}

// The list's own reads, by the query they sent.
function listQueries(): URLSearchParams[] {
  return state.api.mock.calls
    .map(([path]) => String(path))
    .filter((path) => path.startsWith('contacts?') && path.includes('page='))
    .map((path) => new URLSearchParams(path.split('?')[1]));
}
const lastQuery = (): URLSearchParams => listQueries().at(-1)!;

const filtersButton = (count = 0) =>
  screen.getByRole('button', {
    name: count
      ? enUS.listToolbar.filtersApplied.replace('{{count}}', String(count))
      : enUS.listToolbar.filters,
  });
const removeButton = (name: string) =>
  screen.getByRole('button', {
    name: enUS.listToolbar.removeFilter.replace('{{name}}', name),
  });

beforeEach(() => {
  state.api.mockReset();
  state.download.mockReset();
  state.canExport = false;
  state.fields = "*";
  state.revision = "initial";
  state.language = "en-US";
  state.user = "rep";
  state.api.mockImplementation(async () => ({
    data: [contact],
    meta: { total: 1, page: 1, pageSize: 20, titles: {}, names: {} },
  }));
});

describe('a CRM list’s filters', () => {
  it('applies a condition from the menu, and its chip removes it', async () => {
    renderList('/contacts');
    expect(await screen.findByText('Ana Souza')).toBeTruthy();
    // Beside the create button in the header, no row of fields above the
    // list.
    const create = screen.getByRole('button', {
      name: crmEn.newRecord.replace('{{entity}}', crmEn.entity.contacts),
    });
    expect(filtersButton().compareDocumentPosition(create)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(screen.queryByRole('combobox')).toBe(null);
    // Keep the filter action visible, including its text label.
    expect(filtersButton().textContent).toBe(enUS.listToolbar.filters);
    expect(filtersButton().getAttribute('title')).toBe(
      enUS.listToolbar.filters,
    );

    await userEvent.click(filtersButton());
    await userEvent.click(
      await screen.findByRole('menuitem', { name: crmEn.owner }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Lee Park' }),
    );
    await waitFor(() => expect(lastQuery().get('ownerId')).toBe('lee'));
    expect(screen.getByTestId('location').textContent).toContain('ownerId=lee');

    await userEvent.click(removeButton(crmEn.owner));
    await waitFor(() => expect(lastQuery().get('ownerId')).toBe(''));
    expect(screen.getByTestId('location').textContent).not.toContain('ownerId');
    expect(filtersButton()).toBeTruthy();
  });

  it('reads its conditions from the address and clears them', async () => {
    renderList('/contacts?employed=false&search=acme');
    await waitFor(() => expect(lastQuery().get('employed')).toBe('false'));
    expect(lastQuery().get('q')).toBe('acme');
    expect(lastQuery().get('ownerId')).toBe('');
    expect(lastQuery().get('source')).toBe('');
    // The keyword and the employment state, as chips.
    expect(removeButton(enUS.listToolbar.keyword)).toBeTruthy();
    expect(removeButton(crmEn.fields.employed)).toBeTruthy();
    expect(screen.getByText('acme')).toBeTruthy();

    await userEvent.click(filtersButton(2));
    // The menu starts with the keyword's box, the term in it.
    expect(
      await screen.findByRole('textbox', {
        name: crmEn.filterIn.replace('{{list}}', crmEn.entities.contacts),
      }),
    ).toHaveProperty('value', 'acme');
    await userEvent.click(
      await screen.findByRole('menuitem', { name: enUS.listToolbar.clear }),
    );
    await waitFor(() => {
      expect(lastQuery().get('employed')).toBe('');
      expect(lastQuery().get('q')).toBe('');
    });
    expect(screen.getByTestId('location').textContent).toBe('');
  });

  it('shows the global search’s found records as a chip of their own', async () => {
    renderList('/contacts?ids=c1,c2&found=Brazil%20buyers');
    await waitFor(() => expect(lastQuery().get('ids')).toBe('c1,c2'));
    expect(
      screen.getByText(
        crmEn.globalSearch.foundChip.replace('{{title}}', 'Brazil buyers'),
      ),
    ).toBeTruthy();
    await userEvent.click(removeButton(crmEn.showing));
    await waitFor(() => expect(lastQuery().get('ids')).toBe(null));
    expect(screen.getByTestId('location').textContent).toBe('');
  });
});

it('opens the directory on overview and retains the selected scope through history', async () => {
  renderList('/contacts?scope=mine');
  await screen.findByText(contact.name);
  const tab = (name: string) => screen.getByRole('tab', { name });
  expect(tab(crmEn.deskOverview).getAttribute('aria-selected')).toBe('true');
  await userEvent.click(tab(crmEn.historyTab));
  expect(tab(crmEn.historyTab).getAttribute('aria-selected')).toBe('true');
  expect(
    (await screen.findByRole('link', { name: /Ana Souza/ })).getAttribute(
      'href',
    ),
  ).toBe('/contacts/c1/history');
  await userEvent.click(tab(crmEn.list));
  expect(tab(crmEn.list).getAttribute('aria-selected')).toBe('true');
  expect(lastQuery().get('ownerId')).toBe('rep');
});

it('counts distinct records across pages and applies a searched facet within the current scope', async () => {
  renderList('/contacts?scope=mine');
  await screen.findByText(contact.name);
  state.api.mockImplementation(async (path: string) => {
    const params = new URLSearchParams(path.split('?')[1]);
    const data =
      params.get('pageSize') === '100' && params.get('page') === '2'
        ? [{ ...contact, id: 'c2' }]
        : [contact];
    return {
      data,
      meta: {
        total: params.get('pageSize') === '100' ? 2 : 1,
        names: {},
        titles: {},
      },
    };
  });
  await userEvent.click(
    screen.getByRole('button', {
      name: new RegExp(enUS.listToolbar.filters + ' · ' + crmEn.fields.name),
    }),
  );
  await userEvent.type(await screen.findByRole('searchbox'), 'sou');
  await userEvent.click(
    await screen.findByRole('button', { name: /Ana Souza · 2/ }),
  );
  await userEvent.click(screen.getByRole('button', { name: crmEn.confirm }));
  await waitFor(() => expect(lastQuery().get('name')).toBe(contact.name));
  expect(lastQuery().get('ownerId')).toBe('rep');
});

it('counts contact coverage for all matched companies and excludes out-of-scope records', async () => {
  const { DirectoryTotals } =
    await import('../../client/components/crm/directory-workspace.js');
  const directory = {
    companies: { a: { website: 'a' }, b: {}, c: { website: 'c' } },
    contacts: {
      x: { companyId: 'b', phone: '1', candidate: 'x' },
      y: { companyId: 'c', phone: '2', original: 'y' },
    },
  };
  state.api.mockImplementation(async (path: string) => ({
    data: [{ id: path.endsWith('page=1') ? 'a' : 'b' }],
    meta: { total: 2 },
  }));
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <DirectoryTotals
        entity='companies'
        directory={
          directory as unknown as React.ComponentProps<
            typeof DirectoryTotals
          >['directory']
        }
        scoped
        rows={[]}
        total={2}
        params={new URLSearchParams('industry=test&page=2')}
      />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(
      Array.from(container.querySelectorAll('dd'), (e) => e.textContent),
    ).toEqual(['2', '1', '1', '1', '1']),
  );
  expect(
    state.api.mock.calls.every(([path]) =>
      String(path).includes('industry=test'),
    ),
  ).toBe(true);
});

it('accepts a business type condition only with field access', async () => {
  const { viewConditions } =
    await import('../../server/providers/crm/view-filters.js');
  const filter = { businessType: 'renewal' };
  expect(viewConditions('opportunities', filter, [])).toBeNull();
  expect(viewConditions('opportunities', filter, ['businessType'])).toEqual([
    ['businessType', '=', 'renewal'],
  ]);
});

it('retains the first selection during a new search and commits both together', async () => {
  const { ValueFilter } =
    await import('../../client/components/crm/value-filter.js');
  const change = vi.fn();
  render(
    <ValueFilter
      value={[]}
      label='Industry'
      onChange={change}
      options={['Automotive', 'Hydraulics', 'Trade'].map((value) => ({
        value,
        label: value,
        count: 1,
      }))}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: /· Industry/ }));
  await userEvent.click(
    await screen.findByRole('button', { name: /Automotive · 1/ }),
  );
  await userEvent.type(screen.getByRole('searchbox'), 'hyd');
  await userEvent.click(screen.getByRole('button', { name: /Hydraulics · 1/ }));
  expect(change).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: crmEn.confirm }));
  expect(change).toHaveBeenCalledWith(['Automotive', 'Hydraulics']);
});

it('preserves independent sets, punctuation and native single filters', async () => {
  const { updateSet, parseSets } =
    await import('../../server/providers/crm/column-sets.js');
  const p = new URLSearchParams('industry=old&status=customer');
  updateSet(p, 'industry', ['A, B', 'C & D']);
  updateSet(p, 'name', ['X', 'Y']);
  expect(parseSets(p.get('columnSets'))).toEqual({
    industry: ['A, B', 'C & D'],
    name: ['X', 'Y'],
  });
  expect(p.has('industry')).toBe(false);
  updateSet(p, 'industry', ['C & D']);
  updateSet(p, 'name', []);
  expect(p.get('industry')).toBe('C & D');
  expect(p.get('status')).toBe('customer');
  expect(p.has('columnSets')).toBe(false);
  expect(parseSets('{"email":["hidden"]}')).toBeNull();
  expect(parseSets('{"name":[]}')).toBeNull();
});

it('drills into a reason on the CRM route and restores the original selection', async () => {
  state.demometal = true;
  try {
    state.api.mockImplementation(async (path: string) =>
      path === 'workspace/next/directory'
        ? {
            data: {
              companies: {},
              contacts: {
                c1: {
                  name: contact.name,
                  companyId: '',
                  historical: true,
                  primary: false,
                  job: '',
                  phone: '',
                  email: '',
                  original: '',
                  candidate: '',
                  proof: '',
                  status: '',
                  personStatus: '',
                  responsibility: '',
                  sourceKey: '',
                },
              },
            },
          }
        : {
            data: [contact],
            meta: { total: 1, page: 1, pageSize: 20, titles: {}, names: {} },
          },
    );
    renderList('/contacts?scope=mine&search=acme');
    await userEvent.click(
      await screen.findByRole('button', { name: crmEn.focusTitle }),
    );
    await userEvent.click(
      await screen.findByRole('button', {
        name: new RegExp(crmEn.focusFormer),
      }),
    );
    await waitFor(() =>
      expect(lastQuery().get('columnSets')).toContain('focusFormer'),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: crmEn.focusBack }),
    );
    await waitFor(() => expect(lastQuery().has('columnSets')).toBe(false));
    expect(lastQuery().get('q')).toBe('acme');
    expect(screen.getByTestId('location').textContent).toContain('scope=mine');
  } finally {
    state.demometal = false;
  }
});

it('exports technical columns and preserves the query when display labels coincide', async () => {
  state.canExport = true;
  renderList('/contacts?sort=-name');
  await screen.findByText('Ana Souza');
  expect(screen.getAllByText('Persönlicher Titel').length).toBeGreaterThan(0);
  await userEvent.click(screen.getByRole('button', { name: crmEn.export }));
  await waitFor(() =>
    expect(state.download).toHaveBeenCalledWith(
      'contacts.csv',
      definitions.contacts.fields.map((field) => field.key),
      [contact],
    ),
  );
  const call = state.api.mock.calls.find(([path]) =>
    path.startsWith('contacts/export?'),
  );
  expect(new URLSearchParams(call?.[0].split('?')[1]).get('orderBy')).toBe(
    '-name',
  );
});


it('E07-10 pauses the applied view and export on field revocation, keeping the URL', async () => {
  state.canExport = true;
  const sets = JSON.stringify({ jobTitle: ['Engineer', 'Buyer'] });
  const params = new URLSearchParams({ gender: 'female', columnSets: sets, sort: '-name' });
  const refresh = renderList('/contacts?' + params);
  let deliverExport!: (value: { data: typeof contact[] }) => void;
  state.api.mockImplementation((path: string) =>
    path.startsWith('contacts/export?')
      ? new Promise((resolve) => { deliverExport = resolve; })
      : Promise.resolve({ data: [contact], meta: { total: 1, titles: {}, names: {} } }),
  );
  await screen.findByText(contact.name);
  expect(lastQuery().get('gender')).toBe('female');
  expect(lastQuery().get('columnSets')).toBe(sets);
  await userEvent.click(screen.getByRole('button', { name: crmEn.export }));
  const [exportPath, , , , signal] = state.api.mock.calls.find(([path]) =>
    path.startsWith('contacts/export?'),
  )!;
  expect(exportPath.split('?')[1]).toBe(lastQuery().toString());
  const before = screen.getByTestId('location').textContent;
  state.api.mockClear();

  state.fields = ['name', 'gender'];
  state.revision = 'revoked';
  refresh();

  expect(screen.getByRole('alert').textContent).toMatch(/unavailable/i);
  expect(screen.queryByText(contact.name)).toBeNull();
  expect(screen.queryByRole('button', { name: crmEn.export })).toBeNull();
  expect(listQueries()).toHaveLength(0);
  expect(screen.getByTestId('location').textContent).toBe(before);
  expect(signal.aborted).toBe(true);
  await act(async () => deliverExport({ data: [contact] }));
  expect(state.download).not.toHaveBeenCalled();

  state.user = 'lee';
  state.language = 'de-DE';
  refresh();
  expect(screen.getByRole('alert').textContent).toMatch(/nicht verfügbar/i);
  expect(listQueries()).toHaveLength(0);

  state.user = 'rep';
  state.language = 'en-US';
  state.fields = '*';
  state.revision = 'restored';
  refresh();
  await screen.findByText(contact.name);
  expect(lastQuery().get('gender')).toBe('female');
  expect(lastQuery().get('columnSets')).toBe(sets);
});

it.each([
  'ownerId=ghost',
  'source=nowhere',
  'companyId=company1',
  'columns=name%2Cphone',
])('E07-10 blocks an unavailable filter or projection on reload (%s)', async (condition) => {
  state.fields = ['name', 'ownerId', 'source', 'companyId'];
  renderList('/contacts?search=acme&' + condition);

  expect(screen.getByRole('alert').textContent).toMatch(/unavailable/i);
  expect(listQueries()).toHaveLength(0);
  expect(screen.getByTestId('location').textContent).toContain(condition);
  await userEvent.click(screen.getByRole('button', { name: 'Reset view' }));
  await screen.findByText(contact.name);
  expect(screen.getByTestId('location').textContent).toBe('');
});

it('restores a keyboard-selected calendar day and filters after opening a task', async () => {
  const user = userEvent.setup();
  state.api.mockResolvedValue({
    data: Array.from({ length: 6 }, (_, index) => ({
      id: `task-${index}`,
      name: `Prüftermin ${index + 1}`,
      dueAt: `2027-01-22T11:0${index}:00.000Z`,
      ownerId: 'rep',
      status: 'open',
    })),
    meta: { total: 6, page: 1, pageSize: 20, titles: {}, names: {} },
  });
  renderList('/tasks?view=calendar&month=2027-01&search=Pr%C3%BCf');
  const friday = await screen.findByRole('button', { name: '2027-01-22 · 6' });
  friday.focus();
  await user.keyboard('{Enter}');
  expect(friday.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getAllByRole('link', { name: 'Prüftermin 6' })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: /Load more/ }));
  const links = screen.getAllByRole('link', { name: 'Prüftermin 6' });
  expect(links).toHaveLength(2);
  links[0].focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('button', { name: 'Zurück zur Kalenderansicht' }));
  expect((await screen.findByRole('button', { name: '2027-01-22 · 6' })).getAttribute('aria-pressed')).toBe('true');
  const search = new URLSearchParams(screen.getByTestId('location').textContent ?? '');
  expect(screen.getAllByRole('link', { name: 'Prüftermin 6' })).toHaveLength(2);
  expect(Object.fromEntries(search)).toMatchObject({
    view: 'calendar', month: '2027-01', day: '2027-01-22', expandedDay: '2027-01-22', search: 'Prüf',
  });
});
