import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { OfficeClient, Profile } from '../../client/c-contract.js';
import type { ModuleClient, ModuleRow } from '../../client/c-modules.js';
import enUS from '../../client/locales/en-US.js';
import Modules, {
  ModuleResults,
} from '../../client/pages/profile-preview/Modules.js';

import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmText: () => ({ language: 'de-DE' }),
}));

const profiles: Profile[] = ['first', 'second'].map((id, index) => ({
  id,
  name: 'Studio',
  scope: id,
  revision: index + 1,
  icon: 'industry',
  color: 'sand',
  accounts: [],
  companies: [],
  contacts: [],
  domains: [],
  excluded: [],
  labels: [],
  draft: false,
}));

it('P03 X02 X04 selects identical names by ID, clears old rows on profile switch and rechecks on focus', async () => {
  const user = userEvent.setup();
  const load = vi
    .fn<ModuleClient['modules']>()
    .mockResolvedValueOnce({
      rows: [{ id: 'a', name: 'Only in first' }],
      truncated: false,
    })
    .mockResolvedValueOnce({
      rows: [{ id: 'b', name: 'Only in second' }],
      truncated: false,
    })
    .mockRejectedValueOnce(new Error('Revoked'));
  const api = { modules: load } as OfficeClient & ModuleClient;
  await renderWithApp(<Modules api={api} profiles={profiles} />, {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  const select = screen.getByRole('combobox', { name: 'Arbeitsprofil' });
  await chooseTransferOption(user, select, 'Studio · first');
  expect((await screen.findAllByText('Only in first')).length).toBeGreaterThan(
    0,
  );
  expect(load).toHaveBeenLastCalledWith(
    expect.objectContaining({
      profileId: 'first',
      profileRevision: 1,
      module: 'tasks',
    }),
  );
  await chooseTransferOption(user, select, 'Studio · second');
  expect(screen.queryAllByText('Only in first')).toHaveLength(0);
  expect((await screen.findAllByText('Only in second')).length).toBeGreaterThan(
    0,
  );
  expect(load).toHaveBeenLastCalledWith(
    expect.objectContaining({
      profileId: 'second',
      profileRevision: 2,
      module: 'tasks',
    }),
  );
  act(() => window.dispatchEvent(new Event('blur')));
  expect(screen.queryAllByText('Only in second')).toHaveLength(0);
  act(() => window.dispatchEvent(new Event('focus')));
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(screen.queryAllByText('Only in second')).toHaveLength(0);
});

it('puts section, search, refresh and reset in one group and reports a specific empty state', async () => {
  const user = userEvent.setup();
  const load = vi
    .fn<ModuleClient['modules']>()
    .mockImplementation(async (request) => ({
      rows:
        request.module === 'mail' && !request.search
          ? [
              {
                id: 'mail-a',
                name: 'Synthetische Eingangsbestätigung',
                sender: 'synthetic@example.test',
              },
            ]
          : [],
      truncated: false,
    }));
  await renderWithApp(
    <Modules
      api={{ modules: load } as OfficeClient & ModuleClient}
      profiles={profiles}
    />,
    {
      namespace: 'crm',
      namespaces: { crm: enUS },
    },
  );
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Arbeitsprofil' }),
    'Studio · first',
  );
  const toolbar = within(
    screen.getByRole('group', { name: 'Bereich filtern und aktualisieren' }),
  );
  const sections = toolbar.getByRole('combobox', { name: 'Bereich' });
  const search = toolbar.getByRole('textbox', { name: 'Einträge suchen' });
  const refresh = toolbar.getByRole('button', { name: 'Neu laden' });
  expect(
    await screen.findByText('In diesem Profil sind keine Aufgaben sichtbar.'),
  ).toBeVisible();
  await chooseTransferOption(user, sections, 'Mailverlauf');
  expect(sections).toHaveFocus();
  expect(
    await screen.findByRole('columnheader', { name: 'Betreff' }),
  ).toBeVisible();
  expect(
    await screen.findByRole('cell', {
      name: 'Synthetische Eingangsbestätigung',
    }),
  ).toBeVisible();
  await user.type(search, 'Fehlender Betreff');
  expect(
    await screen.findByText(/Keine passenden Einträge in „Mailverlauf“/u),
  ).toBeVisible();
  expect(screen.queryByText('Synthetische Eingangsbestätigung')).toBeNull();
  const calls = load.mock.calls.length;
  await user.click(refresh);
  await waitFor(() => expect(load).toHaveBeenCalledTimes(calls + 1));
  expect(load).toHaveBeenLastCalledWith(
    expect.objectContaining({ module: 'mail', search: 'Fehlender Betreff' }),
  );
  await user.click(
    toolbar.getByRole('button', { name: 'Filter zurücksetzen' }),
  );
  expect(search).toHaveFocus();
  expect(search).toHaveValue('');
  expect(
    await screen.findByRole('cell', {
      name: 'Synthetische Eingangsbestätigung',
    }),
  ).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'Neu laden' })).toHaveLength(1);
  await user.type(search, 'Nur diese Suche');
  await chooseTransferOption(user, sections, 'Aufgaben');
  expect(search).toHaveValue('');
  await chooseTransferOption(user, sections, 'Mailverlauf');
  expect(search).toHaveValue('Nur diese Suche');
});

it('drops acquisition choices on section change and omits the section in a private profile', async () => {
  const user = userEvent.setup();
  const companies =
    Promise.withResolvers<Awaited<ReturnType<ModuleClient['modules']>>>();
  const load = vi
    .fn<ModuleClient['modules']>()
    .mockImplementation(async ({ module }) =>
      module === 'acquisition'
        ? companies.promise
        : { rows: [], truncated: false },
    );
  await renderWithApp(
    <Modules
      api={{ modules: load } as OfficeClient & ModuleClient}
      profiles={[profiles[0], { ...profiles[1], personalOnly: true }]}
    />,
    {
      namespace: 'crm',
      namespaces: { crm: enUS },
    },
  );
  const profile = screen.getByRole('combobox', { name: 'Arbeitsprofil' });
  await chooseTransferOption(user, profile, 'Studio · first');
  const section = screen.getByRole('combobox', { name: 'Bereich' });
  await chooseTransferOption(user, section, 'Akquise');
  await waitFor(() =>
    expect(load).toHaveBeenLastCalledWith(
      expect.objectContaining({ module: 'acquisition' }),
    ),
  );
  await chooseTransferOption(user, section, 'Mailverlauf');
  await act(async () =>
    companies.resolve({
      rows: [],
      truncated: false,
      companies: [{ id: 'fixture', name: 'Freigegebene Firma · fixture' }],
    }),
  );
  expect(
    screen.queryByRole('combobox', { name: 'Kundenbeziehung' }),
  ).toBeNull();
  await chooseTransferOption(user, section, 'Akquise');
  const relations = screen.getByRole('combobox', { name: 'Kundenbeziehung' });
  await waitFor(() => expect(relations).toBeEnabled());
  const companyOptions = await openTransferSelect(user, relations);
  expect(
    companyOptions.getByRole('option', {
      name: 'Freigegebene Firma · fixture',
    }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  await chooseTransferOption(user, profile, 'Studio · second');
  const personalSections = await openTransferSelect(
    user,
    screen.getByRole('combobox', { name: 'Bereich' }),
  );
  expect(
    personalSections.queryByRole('option', { name: 'Akquise' }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  expect(
    screen.queryByRole('combobox', { name: 'Kundenbeziehung' }),
  ).toBeNull();
});

it('P05 reads active case evidence, returns to tasks and drops the open record on revocation', async () => {
  const user = userEvent.setup();
  const row = {
    id: 'table-1',
    day: '2025-03-04',
    source: 'A-42',
    version: '1',
    section: 'S. 1',
    type: 'Antrag',
    subject: 'Rückgabe',
    purpose: 'Frist',
    account: 'local',
    profile: 'first',
    required: [],
    expires: Date.parse('2099-01-01'),
    hint: undefined,
    position: undefined,
    finance: undefined,
    binding: { views: [9], catalog: 'K', destination: 'D' },
    deadline: { id: 'Antwort', day: '2027-01-01', state: 'open' as const },
  };
  const load = vi
    .fn<ModuleClient['modules']>()
    .mockImplementation(async (q) => ({
      rows: [],
      truncated: false,
      cases: q.module === 'cases' ? [row] : undefined,
    }));
  const api = { modules: load } as OfficeClient & ModuleClient;
  await renderWithApp(<Modules api={api} profiles={profiles} />, {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Arbeitsprofil' }),
    'Studio · first',
  );
  const section = screen.getByRole('combobox', { name: 'Bereich' });
  await chooseTransferOption(user, section, 'Akten und Fristen');
  await screen.findByRole('button', { name: /Antwort/ });
  const search = screen.getByRole('textbox', { name: 'Einträge suchen' });
  const calls = load.mock.calls.length;
  await user.type(search, 'anderer Fall');
  expect(screen.getByRole('status')).toHaveTextContent(
    'Keine passenden Einträge in „Akten und Fristen“',
  );
  expect(screen.queryByRole('button', { name: /Antwort/ })).toBeNull();
  expect(load).toHaveBeenCalledTimes(calls);
  await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
  expect(search).toHaveFocus();
  await user.click(await screen.findByRole('button', { name: /Antwort/ }));
  expect(screen.getByText(/A-42/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Zurück zu Aufgaben' }));
  expect(screen.queryByText(/A-42/)).toBeNull();
  await chooseTransferOption(user, section, 'Akten und Fristen');
  await user.click(await screen.findByRole('button', { name: /Antwort/ }));
  load.mockRejectedValueOnce(Error('revoked'));
  act(() => window.dispatchEvent(new Event('blur')));
  expect(screen.queryByText(/A-42/)).toBeNull();
  act(() => window.dispatchEvent(new Event('focus')));
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /Berechtigungen/,
  );
  expect(screen.queryByText(/A-42/)).toBeNull();
});

it.each(['acquisition', 'notifications'] as const)(
  'uses the authorized page and restores the list anchor from %s',
  async (section) => {
    const user = userEvent.setup();
    const category = section === 'acquisition' ? 'contacts' : 'tasks';
    const records = Array.from({ length: 11 }, (_, index): ModuleRow => ({
      id: `${section}-${index}`,
      name: `Synthetischer Befund ${index + 1}`,
      category,
    }));
    const companies = [{ id: 'stable-company', name: 'Synthetische Firma' }];
    const modules = vi.fn<ModuleClient['modules']>(async ({ id, list }) => {
      if (id) {
        const match = records.find((row) => row.id === id);
        return {
          rows: match ? [match] : [],
          source: match && { id, kind: category, name: match.name },
          companies,
          truncated: false,
        };
      }
      if (!list) throw Error('A paged list request is required');
      const offset = list.anchor
        ? records.findIndex((row) => row.id === list.anchor?.id)
        : -1;
      const pageIndex =
        offset >= 0 ? Math.floor(offset / list.pageSize) : list.pageIndex;
      const start = pageIndex * list.pageSize;
      return {
        rows: records.slice(start, start + list.pageSize),
        companies,
        truncated: false,
        list: { pageIndex, count: records.length },
      };
    });
    const api = { modules } as OfficeClient & ModuleClient;
    await renderWithApp(
      <ModuleResults
        profile={profiles[0]}
        api={api}
        section={section}
        onSection={vi.fn()}
      />,
      {
        namespace: 'crm',
        namespaces: { crm: enUS },
      },
    );
    if (section === 'acquisition') {
      await screen.findByRole('button', { name: records[0].name, exact: true });
      await chooseTransferOption(
        user,
        screen.getByRole('combobox', { name: 'Kundenbeziehung' }),
        companies[0].name,
      );
    }
    const search = screen.getByRole('textbox', { name: 'Einträge suchen' });
    await user.type(search, 'Befund');
    await user.click(
      await screen.findByRole('button', { name: 'Go to next page' }),
    );
    const name = records[10].name;
    const row = () => screen.findByRole('button', { name, exact: true });
    expect(await row()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('heading', { name, exact: true }),
    ).toBeVisible();
    expect(modules.mock.lastCall?.[0].search).toBeUndefined();
    await user.keyboard('{Escape}');
    expect(await row()).toHaveFocus();
    expect(search).not.toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: 'Einträge suchen' }),
    ).toHaveValue('Befund');
    expect(modules).toHaveBeenLastCalledWith(
      expect.objectContaining({
        search: 'Befund',
        companyId: section === 'acquisition' ? companies[0].id : undefined,
        list: {
          anchor: { id: records[10].id, kind: category, account: undefined },
          pageIndex: 1,
          pageSize: 10,
        },
      }),
    );
  },
);

it('drops linked mail immediately on profile withdrawal and ignores the earlier response', async () => {
  const { withdrawTrialAccess } =
    await import('../../client/pages/settings/office-trial-access.js');
  const profile = { ...profiles[0], accounts: ['own'] };
  const record = {
    kind: 'contacts' as const,
    id: 'person',
    name: 'Private name',
  };
  const result = {
    rows: [{ ...record, category: record.kind }],
    source: record,
    truncated: false,
    linkedMail: {
      current: 1,
      total: 1,
      incomplete: false,
      rows: [
        {
          id: 'letter',
          name: 'Private subject',
          mailSource: {
            id: 'letter',
            account: 'own',
            profileId: profile.id,
            revision: 'r1',
          },
        },
      ],
    },
  };
  const delayed = Promise.withResolvers<typeof result>();
  const modules = vi
    .fn<ModuleClient['modules']>()
    .mockResolvedValueOnce(result)
    .mockReturnValueOnce(delayed.promise)
    .mockRejectedValue(new Error('withdrawn'));
  const api = { modules } as OfficeClient & ModuleClient;
  await renderWithApp(
    <ModuleResults
      profile={profile}
      api={api}
      section='chatSources'
      onSection={vi.fn()}
      filters={{
        company: '',
        search: '',
        entryId: record.id,
        kind: record.kind,
        mailPage: 1,
      }}
    />,
    { namespace: 'crm', namespaces: { crm: enUS } },
  );
  expect(await screen.findByText('Private subject')).toBeVisible();
  act(() => withdrawTrialAccess('different-profile'));
  expect(screen.getByText('Private subject')).toBeVisible();
  act(() => withdrawTrialAccess(profile.id));
  expect(screen.queryByText('Private subject')).toBeNull();
  await waitFor(() => expect(modules).toHaveBeenCalledTimes(2));
  act(() => withdrawTrialAccess(profile.id));
  await act(async () => delayed.resolve(result));
  await waitFor(() => expect(modules).toHaveBeenCalledTimes(3));
  expect(screen.queryByText('Private subject')).toBeNull();
  expect(screen.queryByText('Private name')).toBeNull();
});

it('pins the direct mail selection to its account and revision and returns to the refreshed list after a change', async () => {
  const user = userEvent.setup();
  const profile = { ...profiles[0], accounts: ['own'] };
  const mailSource = {
    id: 'letter',
    account: 'own',
    revision: 'r1',
    profileId: profile.id,
  };
  const first: ModuleRow = {
    id: 'letter',
    name: 'Synthetischer Betreff',
    mailSource,
  };
  const changed: ModuleRow = {
    ...first,
    name: 'Geänderter Betreff',
    mailSource: { ...mailSource, revision: 'r2' },
  };
  const modules = vi
    .fn<ModuleClient['modules']>()
    .mockResolvedValueOnce({ rows: [first], truncated: false })
    .mockResolvedValue({ rows: [changed], truncated: false });
  const assignedMail = vi.fn();
  const api = { modules, assignedMail } as OfficeClient & ModuleClient;
  await renderWithApp(
    <ModuleResults
      profile={profile}
      api={api}
      section='mail'
      onSection={vi.fn()}
    />,
    {
      namespace: 'crm',
      namespaces: { crm: enUS },
    },
  );
  await user.click(await screen.findByRole('button', { name: first.name }));
  expect(await screen.findByRole('alert')).toHaveTextContent('nicht verfügbar');
  expect(modules).toHaveBeenLastCalledWith(
    expect.objectContaining({
      module: 'mail',
      id: mailSource.id,
      mailOrigin: { account: 'own', revision: 'r1' },
    }),
  );
  expect(assignedMail).not.toHaveBeenCalled();
  expect(screen.queryByText(changed.name)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Zurück zur Liste' }));
  expect(
    await screen.findByRole('button', { name: changed.name }),
  ).toHaveFocus();
});

it('blocks incomplete mail context before reading and focuses search when its account is gone', async () => {
  const user = userEvent.setup();
  const profile = { ...profiles[0], accounts: ['own'] };
  const lost = {
    id: 'letter',
    name: 'Synthetische Zuordnung',
    mailSource: {
      id: 'letter',
      account: 'withdrawn',
      revision: 'r1',
      profileId: profile.id,
    },
  };
  const modules = vi.fn<ModuleClient['modules']>().mockResolvedValue({
    rows: [lost],
    truncated: false,
  });
  const api = { modules } as OfficeClient & ModuleClient;
  const choose = vi.fn();
  const view = (selected: boolean) => (
    <ModuleResults
      profile={profile}
      api={api}
      section='mail'
      onSection={vi.fn()}
      filters={{
        company: '',
        search: 'Zuordnung',
        ...(selected && {
          entryId: lost.id,
          mailSource: lost.mailSource,
          listAnchor: { id: lost.id, account: 'withdrawn' },
        }),
      }}
      onFilters={choose}
    />
  );
  const mounted = await renderWithApp(view(true), {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  expect(screen.getByRole('alert')).toHaveTextContent('nicht verfügbar');
  expect(modules).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Zurück zur Liste' }));
  expect(choose).toHaveBeenLastCalledWith({
    company: '',
    search: 'Zuordnung',
  });
  mounted.rerender(view(false));
  expect(await screen.findByRole('button', { name: lost.name })).toBeDisabled();
  expect(
    screen.getByRole('textbox', { name: 'Einträge suchen' }),
  ).toHaveFocus();
  expect(modules).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ module: 'mail', search: 'Zuordnung' }),
  );
});

it('restores a filtered original onto its fresh page when equivalent controlled pagination is recreated', async () => {
  const profile = { ...profiles[0], accounts: ['own'] };
  const id = 'page-two-original';
  const mailSource = {
    id,
    account: 'own',
    revision: 'r1',
    profileId: profile.id,
  };
  const row: ModuleRow = { id, name: 'Betreff auf Seite zwei', mailSource };
  const modules = vi.fn<ModuleClient['modules']>().mockResolvedValue({
    rows: [row],
    list: { pageIndex: 1, count: 15 },
    truncated: false,
  });
  const api = { modules } as OfficeClient & ModuleClient;
  const choose = vi.fn();
  const view = (open: boolean) => (
    <ModuleResults
      profile={profile}
      api={api}
      section='mail'
      onSection={vi.fn()}
      filters={{
        company: '',
        search: 'Betreff',
        pagination: { pageIndex: 1, pageSize: 10 },
        ...(open && {
          entryId: id,
          mailSource,
          listAnchor: { id, account: 'own' },
        }),
      }}
      onFilters={choose}
    />
  );
  const mounted = await renderWithApp(view(true), {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  await userEvent.click(
    screen.getByRole('button', { name: 'Zurück zur Liste' }),
  );
  mounted.rerender(view(false));
  mounted.rerender(view(false));
  expect(await screen.findByRole('button', { name: row.name })).toHaveFocus();
  expect(screen.getByRole('textbox', { name: 'Einträge suchen' })).toHaveValue(
    'Betreff',
  );
  expect(modules).toHaveBeenLastCalledWith(
    expect.objectContaining({
      search: 'Betreff',
      list: { pageIndex: 1, pageSize: 10, anchor: { id, account: 'own' } },
    }),
  );
});

it('hides the prior mail list while a change in permitted accounts is rechecked', async () => {
  const profile = { ...profiles[0], accounts: ['own'] };
  const id = 'changed-account-original';
  const mailSource = {
    id,
    account: 'own',
    revision: 'r1',
    profileId: profile.id,
  };
  const row: ModuleRow = { id, name: 'Nur im früheren Konto', mailSource };
  const next =
    Promise.withResolvers<Awaited<ReturnType<ModuleClient['modules']>>>();
  const modules = vi
    .fn<ModuleClient['modules']>()
    .mockResolvedValueOnce({ rows: [row], truncated: false })
    .mockReturnValue(next.promise);
  const api = { modules } as OfficeClient & ModuleClient;
  const view = (accounts: string[]) => (
    <ModuleResults
      profile={{ ...profile, accounts }}
      api={api}
      section='mail'
      onSection={vi.fn()}
    />
  );
  const mounted = await renderWithApp(view(['own']), {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  expect(await screen.findByRole('button', { name: row.name })).toBeVisible();
  mounted.rerender(view(['other-account']));
  expect(screen.queryByText(row.name)).toBeNull();
  await act(async () => next.resolve({ rows: [], truncated: false }));
  expect(screen.queryByText(row.name)).toBeNull();
});
