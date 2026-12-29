import { acquisitionSelection } from '../../client/components/crm/acquisition-navigation.js';
import { OfficeSwitch } from '../../client/layouts/components/office-switch.js';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, useLocation } from 'react-router';
import { CrmProfileSelect } from '../../client/components/crm/crm-profile-select.js';
import {
  useCrmQuery,
  useEvidenceQuery,
} from '../../client/components/crm/api.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FieldLabelProvider } from '../../client/components/crm/field-label-provider.js';
import { FieldLabelEditor } from '../../client/components/crm/field-label-editor.js';
import { fieldLabelKey, useCrmText } from '../../client/components/crm/api.js';

const state = vi.hoisted(() => ({
  user: 'alice',
  language: 'de',
  request: vi.fn(),
}));
vi.mock('@nocobase/app-client', async (load) => ({
  ...(await load<object>()),
  useService: () => ({
    request: state.request,
    useSession: {
      get: () => ({ data: { user: { id: state.user } } }),
      subscribe: () => () => {},
    },
  }),
  useApiClient: () => ({ request: state.request }),
}));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({
    i18n: { language: state.language },
    t: (key: string) => state.language + ':' + key,
  }),
}));
const client = new QueryClient();
afterEach(() => {
  cleanup();
  client.clear();
  sessionStorage.clear();
  state.request.mockReset();
  state.user = 'alice';
  state.language = 'de';
});
function Fields() {
  const { text } = useCrmText();
  return (
    <>
      {['city', 'name'].map((field) => (
        <div key={field}>
          <span>{text(fieldLabelKey('companies', field, text))}</span>
          <FieldLabelEditor
            user={state.user}
            entity='companies'
            field={field}
          />
        </div>
      ))}
    </>
  );
}
const page = () => (
  <QueryClientProvider client={client}>
    <FieldLabelProvider>
      <Fields />
    </FieldLabelProvider>
  </QueryClientProvider>
);
const edit = async (field: string) => {
  fireEvent.click(
    await screen.findByTitle(state.language + ':crm.fields.' + field),
  );
  return screen.getByRole('textbox');
};
it('discards the open draft when the reader loses access, including after rights return', async () => {
  let stamp = 1;
  state.request.mockImplementation(async ({ path }) =>
    path === 'workspace/accessRevision'
      ? { data: String(stamp) }
      : {
          data:
            stamp === 2
              ? {}
              : { 'companies.city': { label: 'Private town', revision: 1 } },
        },
  );
  render(page());
  fireEvent.change(await edit('city'), { target: { value: 'Unpublished' } });
  const change = async () => {
    stamp++;
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ['crm', 'alice', 'accessRevision'],
      });
    });
  };
  await change();
  await waitFor(() => expect(screen.queryByText('Private town')).toBeNull());
  await screen.findByTitle('de:crm.fields.name');
  expect(screen.queryByRole('textbox')).toBeNull();
  await change();
  await screen.findByText('Private town');
  expect(screen.queryByDisplayValue('Unpublished')).toBeNull();
});
it('allows a different field to save during recovery and retries only the first original input', async () => {
  const writes: string[] = [];
  state.request.mockImplementation(async ({ path, method, headers }) => {
    if (path === 'workspace/accessRevision') return { data: 'first' };
    if (method === 'POST') {
      writes.push(headers['Idempotency-Key']);
      if (writes.length === 1) throw Error('offline');
      return { data: { revision: 1 } };
    }
    return { data: {} };
  });
  render(page());
  const save = async (field: string, label: string) => {
    fireEvent.change(await edit(field), { target: { value: label } });
    fireEvent.click(screen.getByText(/de:crm.(save|globalSearch.retry)$/));
  };
  await save('city', 'Private town');
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('de:crm.cancel'));
  await save('name', 'Private name');
  await waitFor(() => expect(writes).toHaveLength(2));
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  await save('city', 'Private town');
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes[0]).toBe(writes[2]);
  expect(writes[0]).not.toBe(writes[1]);
  expect(JSON.stringify(sessionStorage)).not.toContain('Private');
});

it('reloads a saved label per reader and restores the current translation on reset', async () => {
  const data = new Map<string, { label: string; revision: number }>();
  const writes: unknown[] = [];
  state.request.mockImplementation(async ({ path, method, json }) => {
    if (path === 'workspace/accessRevision')
      return { data: 'access-' + state.user };
    if (method === 'POST') {
      writes.push(json);
      data.set(state.user, { label: json.label, revision: json.revision + 1 });
      return { data: data.get(state.user) };
    }
    return {
      data: data.has(state.user)
        ? { 'companies.city': data.get(state.user) }
        : {},
    };
  });
  const first = render(page());
  fireEvent.change(await edit('city'), { target: { value: 'My location' } });
  fireEvent.click(screen.getByText('de:crm.save'));
  await screen.findByText('My location');
  first.unmount();
  state.language = 'en';
  const view = render(page());
  await screen.findByText('My location');
  state.user = 'bob';
  view.rerender(page());
  expect(screen.queryByText('My location')).toBeNull();
  await screen.findByTitle('en:crm.fields.city');
  expect(screen.getByText('en:crm.fields.city')).toBeTruthy();
  state.user = 'alice';
  view.rerender(page());
  await screen.findByText('My location');
  await edit('city');
  fireEvent.click(screen.getByText('en:crm.fieldReset'));
  await waitFor(() => expect(screen.queryByText('My location')).toBeNull());
  expect(screen.getByText('en:crm.fields.city')).toBeTruthy();
  expect(writes).toEqual([
    { entity: 'companies', field: 'city', revision: 0, label: 'My location' },
    { entity: 'companies', field: 'city', revision: 1, label: '' },
  ]);
});

it('scopes the same CRM list URL after work profile changes and withdraws stale rows', async () => {
  let stamp = 1;
  const first = '1b6ff9e7-fc15-46c9-b83c-f232ae35e9bc';
  const second = 'ef90324b-cc8b-4683-86c1-90faef413d9d';
  state.request.mockImplementation(async ({ path, headers }) => {
    if (path === 'workspace/accessRevision') return { data: String(stamp) };
    if (path === 'companies?search=gleich') {
      const id = headers['X-Office-Profile'];
      return {
        data:
          stamp !== 1
            ? 'gesperrt'
            : id === first
              ? 'Eins'
              : id === second
                ? 'Zwei'
                : 'leer',
      };
    }
    return { data: {} };
  });
  function Probe() {
    const { data } = useCrmQuery<string>('companies?search=gleich');
    return (
      <>
        <CrmProfileSelect
          profiles={[
            { id: first, name: 'DEMOMETAL' },
            { id: second, name: 'DEMOPOLY' },
          ]}
        />
        <span>{data}</span>
      </>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/companies']}>
        <FieldLabelProvider>
          <Probe />
        </FieldLabelProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('leer');
  const user = userEvent.setup();
  const choose = async (name: string) => {
    await user.click(
      screen.getByRole('combobox', { name: 'CRM-Arbeitsprofil' }),
    );
    await user.click(await screen.findByRole('option', { name }));
  };
  await choose('DEMOMETAL');
  await screen.findByText('Eins');
  await choose('DEMOPOLY');
  await screen.findByText('Zwei');
  expect(screen.queryByText('Eins')).toBeNull();
  stamp++;
  await act(async () => {
    await client.invalidateQueries({
      queryKey: ['crm', 'alice', 'accessRevision'],
    });
  });
  await screen.findByText('gesperrt');
  expect(screen.queryByText('Zwei')).toBeNull();
});

vi.mock('#components/ui/sidebar', () => ({
  useSidebar: () => ({ setOpenMobile: vi.fn() }),
}));

it('keeps the confirmed desk profile on sidebar navigation, reload and return', async () => {
  const profiles = [
    { id: '1b6ff9e7-fc15-46c9-b83c-f232ae35e9bc', name: 'DEMOMETAL', revision: 1 },
    {
      id: 'ef90324b-cc8b-4683-86c1-90faef413d9d',
      name: 'DEMOPOLY',
      revision: 2,
    },
  ];
  const reads: string[] = [];
  state.request.mockImplementation(async ({ path, headers, json }) => {
    if (path === 'workspace/accessRevision') return { data: '1' };
    if (path === 'workspace/profileDesk')
      return {
        data: json?.select
          ? profiles.filter((p) => p.id === json.select.id)
          : profiles,
      };
    if (path === 'companies' || path === 'contacts') {
      const id = headers['X-Office-Profile'];
      reads.push(path + '/' + id);
      return {
        data: path + '-' + (profiles.find((p) => p.id === id)?.name ?? 'empty'),
      };
    }
    return { data: {} };
  });
  function List({ path }: { path: string }) {
    const { data } = useCrmQuery<string>(path);
    return <span>{data}</span>;
  }
  function Shell() {
    const { pathname } = useLocation();
    return (
      <>
        <OfficeSwitch compact={false}>Office</OfficeSwitch>
        <Link to='/companies'>Companies</Link>
        <Link to='/contacts'>Contacts</Link>
        {pathname !== '/arbeitsprofile' && <List path={pathname.slice(1)} />}
      </>
    );
  }
  const mount = (url: string) =>
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <FieldLabelProvider>
            <Shell />
          </FieldLabelProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  const first = mount('/arbeitsprofile?work=' + profiles[0].id + '&revision=1');
  const user = userEvent.setup();
  for (const name of ['DEMOMETAL', 'DEMOPOLY']) {
    if (name === 'DEMOPOLY') {
      await user.click(
        await screen.findByRole('button', { name: 'Profil wechseln · DEMOMETAL' }),
      );
      await user.click(await screen.findByRole('menuitem', { name }));
      await screen.findByRole('button', { name: 'Profil wechseln · DEMOPOLY' });
    }
    await user.click(screen.getByText('Companies'));
    await screen.findByText('companies-' + name);
    await screen.findByRole('button', { name: 'Profil wechseln · ' + name });
  }
  await user.click(screen.getByText('Contacts'));
  await screen.findByText('contacts-DEMOPOLY');
  first.unmount();
  client.clear();
  const second = mount('/companies');
  await screen.findByText('companies-DEMOPOLY');
  await screen.findByRole('button', { name: 'Profil wechseln · DEMOPOLY' });
  expect(reads).toEqual([
    'companies/' + profiles[0].id,
    'companies/' + profiles[1].id,
    'contacts/' + profiles[1].id,
    'companies/' + profiles[1].id,
  ]);
  second.unmount();
  state.user = 'bob';
  mount('/companies');
  await screen.findByText('companies-empty');
  expect(screen.queryByText('DEMOPOLY')).toBeNull();
});

it('separates directory caches and never falls back to the previous profile on conflicting links', async () => {
  const path = 'workspace/next/directory';
  state.request.mockImplementation(async ({ path: url, headers }) => {
    if (url === 'workspace/accessRevision') return { data: '1' };
    if (url === path || url === 'dashboard?scope=team')
      return { data: headers['X-Office-Profile'] };
    return { data: {} };
  });
  function Directory() {
    const { data } = useEvidenceQuery<string>(path);
    const report = useCrmQuery<string>('dashboard?scope=team');
    return (
      <>
        <Link to='/companies?profileId=second'>Next</Link>
        <Link to='/companies?profileId=first&profileId=second'>Conflict</Link>
        <span>{data}</span>
        <span>report-{report.data}</span>
      </>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/companies?profileId=first']}>
        <FieldLabelProvider>
          <Directory />
        </FieldLabelProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('first');
  const user = userEvent.setup();
  await user.click(screen.getByText('Next'));
  await screen.findByText('second');
  await screen.findByText('report-second');
  expect(
    client
      .getQueryCache()
      .getAll()
      .some((q) => q.queryKey.includes(path) && q.queryKey.includes('second')),
  ).toBe(true);
  await user.click(screen.getByText('Conflict'));
  await screen.findByText('invalid');
  expect(screen.queryByText('second')).toBeNull();
});

it('inherits the work profile only for unbound acquisition links', () => {
  const selection = (query: string) =>
    acquisitionSelection(new URLSearchParams(query), 'np');
  expect(selection('acquisitionView=contacts').profileId).toBe('np');
  expect(selection('profileId=demometal').profileId).toBe('demometal');
  expect(selection('projectId=a').profileId).toBeUndefined();
  expect(selection('mandate=b').profileId).toBeUndefined();
  expect(selection('profileId=').profileId).toBeUndefined();
});
