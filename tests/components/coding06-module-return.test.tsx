import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { createRef, useImperativeHandle, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OfficeClient, Profile } from '../../client/c-contract.js';
import type {
  ModuleClient,
  ModuleName,
  ModuleRow,
  ModuleView,
} from '../../client/c-modules.js';
import { blankProfile } from '../../client/c-transfer.js';
import { Button } from '../../client/components/ui/button.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../../client/components/ui/dialog.js';
import enUS from '../../client/locales/en-US.js';
import {
  ModuleResults,
  type WorkFilters,
} from '../../client/pages/profile-preview/Modules.js';

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
}));

const source: Profile = {
  ...blankProfile,
  id: 'profile-a',
  name: 'Synthetisches Testprofil',
  revision: 3,
};
const tasks = Array.from({ length: 14 }, (_, index): ModuleRow => ({
  id: `test-task-${index + 1}`,
  name: `Synthetisch ${index + 1}`,
  category: 'tasks',
}));
const scheduled = {
  ...tasks[0],
  name: 'Synthetischer Termin',
  instant: '2027-01-03T08:30:00Z',
  zone: 'Europe/Berlin',
};
const list = (rows: ModuleRow[]): ModuleView => ({ rows, truncated: false });
const oldScroll = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'scrollIntoView',
);
afterEach(() => {
  if (oldScroll)
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', oldScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});

async function setup({
  section = 'tasks' as ModuleName,
  narrow = false,
  initial = { company: '', search: '' } as WorkFilters,
}: {
  section?: ModuleName;
  narrow?: boolean;
  initial?: WorkFilters;
} = {}) {
  if (narrow)
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: media === '(max-width: 767px)',
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  const user = userEvent.setup();
  const scroll = vi.fn<(options?: ScrollIntoViewOptions) => void>();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scroll,
  });
  const fetchModule = vi.fn<ModuleClient['modules']>(async ({ module, id }) => {
    const rows =
      module === 'calendar' ? [scheduled] : module === 'tasks' ? tasks : [];
    const selected = rows.find((row) => row.id === id);
    return selected
      ? {
          ...list([selected]),
          source: { id: selected.id, name: selected.name, kind: 'tasks' },
        }
      : list(id ? [] : rows);
  });
  const api = { modules: fetchModule } as OfficeClient & ModuleClient;
  const changes = vi.fn();
  const escaped = vi.fn();
  const navigation = createRef<() => void>();
  function Harness() {
    const [scope, setScope] = useState(section);
    const [filters, setFilters] = useState(initial);
    useImperativeHandle(navigation, () => () => {
      setFilters(({ company, search }) => ({ company, search }));
    });
    return (
      <div
        onKeyDown={(event) => {
          if (event.key === 'Escape') escaped();
        }}
      >
        <Dialog>
          <DialogTrigger render={<Button type='button' />}>
            Höhere Ebene öffnen
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Höhere Ebene</DialogTitle>
            <DialogDescription>
              Synthetischer Bestätigungsdialog
            </DialogDescription>
          </DialogContent>
        </Dialog>
        <ModuleResults
          api={api}
          profile={source}
          section={scope}
          onSection={(next) => {
            setScope(next);
            setFilters({ company: '', search: '' });
          }}
          filters={filters}
          onFilters={(next) => {
            changes(next);
            setFilters(next);
          }}
        />
      </div>
    );
  }
  await renderWithApp(<Harness />, {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  const button = (name: string) =>
    screen.getByRole('button', { name, exact: true });
  const findButton = (name: string) =>
    screen.findByRole('button', { name, exact: true });
  const goBack = () => act(async () => navigation.current?.());
  return {
    user,
    button,
    findButton,
    changes,
    escaped,
    fetchModule,
    scroll,
    goBack,
  };
}

it('returns from a task to the same entry and scrolls it into view even on a different results page', async () => {
  const { user, button, findButton, changes, fetchModule, scroll } =
    await setup({
      initial: { company: 'test-company', search: 'Synthetisch' },
    });
  await findButton(tasks[0].name);
  await user.click(button('Go to next page'));
  await user.click(await findButton(tasks[11].name));
  expect(
    await screen.findByRole('heading', { name: tasks[11].name }),
  ).toBeVisible();
  expect(button('Zurück zu Aufgaben')).toHaveFocus();
  expect(fetchModule.mock.lastCall?.[0]).toMatchObject({ id: tasks[11].id });
  expect(fetchModule.mock.lastCall?.[0].search).toBeUndefined();
  fetchModule.mockResolvedValueOnce(
    list([tasks[11], ...tasks.filter(({ id }) => id !== tasks[11].id)]),
  );
  await user.click(button('Zurück zu Aufgaben'));
  const target = await findButton(tasks[11].name);
  await waitFor(() => expect(target).toHaveFocus());
  expect(target).toHaveAttribute('data-return-anchor', 'true');
  expect(scroll.mock.contexts).toContain(target);
  expect(scroll).toHaveBeenLastCalledWith({
    block: 'nearest',
    inline: 'nearest',
  });
  expect(changes.mock.lastCall?.[0]).toEqual({
    company: 'test-company',
    search: 'Synthetisch',
    pagination: { pageIndex: 1, pageSize: 10 },
  });
  expect(screen.getByRole('textbox', { name: 'Einträge suchen' })).toHaveValue(
    'Synthetisch',
  );
});

it('returns from the calendar card to the focused calendar anchor on a narrow view', async () => {
  const { user, findButton, changes, fetchModule, scroll } = await setup({
    section: 'calendar',
    narrow: true,
    initial: { company: '', search: 'Termin' },
  });
  expect(
    within(await screen.findByRole('list')).getByRole('button', {
      name: scheduled.name,
    }),
  ).toBeVisible();
  await user.click(await findButton(scheduled.name));
  expect(
    await screen.findByRole('heading', { name: scheduled.name }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  const target = await findButton(scheduled.name);
  await waitFor(() => expect(target).toHaveFocus());
  expect(scroll.mock.contexts).toContain(target);
  expect(changes.mock.lastCall?.[0]).toEqual({ company: '', search: 'Termin' });
  expect(fetchModule.mock.lastCall?.[0]).toMatchObject({
    module: 'calendar',
    search: 'Termin',
  });
});

it('retries the same failed detail and focuses search when its entry is absent on external return', async () => {
  const { user, button, findButton, fetchModule, scroll, goBack } = await setup(
    {
      initial: { company: '', search: 'Synthetisch' },
    },
  );
  await findButton(tasks[0].name);
  fetchModule.mockRejectedValueOnce(Error('test details failure'));
  await user.click(button(tasks[0].name));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Aufgabe in diesem Profil nicht verfügbar',
  );
  await user.click(button('Neu laden'));
  expect(
    await screen.findByRole('heading', { name: tasks[0].name }),
  ).toBeVisible();
  expect(fetchModule.mock.calls[1]).toEqual(fetchModule.mock.calls[2]);
  fetchModule.mockResolvedValueOnce(list(tasks.slice(1)));
  await goBack();
  const search = await screen.findByRole('textbox', {
    name: 'Einträge suchen',
  });
  await findButton(tasks[1].name);
  await waitFor(() => expect(search).toHaveFocus());
  expect(scroll.mock.contexts).toContain(search);
  expect(search).toHaveValue('Synthetisch');
});

it('closes the higher dialog before the task detail, and consumes Escape in the detail', async () => {
  const { user, button, findButton, escaped } = await setup();
  await user.click(await findButton(tasks[0].name));
  await user.click(button('Höhere Ebene öffnen'));
  expect(await screen.findByRole('dialog')).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(button('Zurück zu Aufgaben')).toBeVisible();
  escaped.mockClear();
  button('Zurück zu Aufgaben').focus();
  await user.keyboard('{Escape}');
  expect(escaped).not.toHaveBeenCalled();
  expect(await findButton(tasks[0].name)).toHaveFocus();
});

it('ignores a pending task detail after changing sections', async () => {
  const { user, button, findButton, fetchModule, scroll } = await setup();
  const pending = Promise.withResolvers<ModuleView>();
  await findButton(tasks[0].name);
  fetchModule.mockReturnValueOnce(pending.promise);
  await user.click(button(tasks[0].name));
  await waitFor(() =>
    expect(fetchModule.mock.lastCall?.[0].id).toBe(tasks[0].id),
  );
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: 'Bereich' }),
    'CRM-Kalender',
  );
  expect(await findButton(scheduled.name)).toBeVisible();
  // The select itself can scroll its highlighted option.
  scroll.mockClear();
  await act(async () =>
    pending.resolve(list([{ ...tasks[0], name: 'Verspätetes Detail' }])),
  );
  expect(screen.queryByText('Verspätetes Detail')).toBeNull();
  expect(scroll).not.toHaveBeenCalled();
});

it('cancels the detail while it loads and restores the anchor without waiting for the old request', async () => {
  const { user, button, findButton, fetchModule, changes } = await setup();
  const pending = Promise.withResolvers<ModuleView>();
  await findButton(tasks[0].name);
  fetchModule.mockReturnValueOnce(pending.promise);
  await user.click(button(tasks[0].name));
  await waitFor(() =>
    expect(fetchModule.mock.lastCall?.[0].id).toBe(tasks[0].id),
  );
  await user.click(button('Zurück zu Aufgaben'));
  const target = await findButton(tasks[0].name);
  await waitFor(() => expect(target).toHaveFocus());
  await act(async () =>
    pending.resolve(list([{ ...tasks[0], name: 'Abgebrochenes Detail' }])),
  );
  expect(screen.queryByText('Abgebrochenes Detail')).toBeNull();
  expect(changes.mock.calls.map(([value]) => value.taskId)).toEqual([
    tasks[0].id,
    undefined,
  ]);
});

it('rejects duplicate or mismatched task originals and preserves the filtered parent', async () => {
  const { user, button, findButton, fetchModule } = await setup({
    initial: { company: '', search: 'Synthetisch' },
  });
  const task = tasks[0];
  const row = await findButton(task.name);
  fetchModule.mockResolvedValueOnce({
    ...list([task, { ...task, name: 'Anderes gleiches Ziel' }]),
    source: { id: task.id, name: task.name, kind: 'tasks' },
  });
  await user.click(row);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Aufgabe in diesem Profil nicht verfügbar',
  );
  expect(screen.queryByRole('heading', { name: task.name })).toBeNull();

  fetchModule.mockResolvedValueOnce({
    ...list([task]),
    source: { id: tasks[1].id, name: tasks[1].name, kind: 'tasks' },
  });
  await user.click(button('Neu laden'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Aufgabe in diesem Profil nicht verfügbar',
  );
  expect(screen.queryByRole('heading', { name: task.name })).toBeNull();

  await user.click(button('Zurück zu Aufgaben'));
  expect(await findButton(task.name)).toHaveFocus();
  expect(screen.getByRole('textbox')).toHaveValue('Synthetisch');
});

it('rechecks the selected calendar date and restores the server-resolved page after rescheduling', async () => {
  const { user, button, findButton, fetchModule } = await setup({
    section: 'calendar',
    narrow: true,
    initial: {
      company: '',
      search: 'Termin',
      pagination: { pageIndex: 2, pageSize: 10 },
    },
  });
  const unrelated = {
    ...scheduled,
    id: 'previous-date',
    name: 'Synthetischer Termin ohne Zone',
    zone: 'Old/Unsupported',
  };
  fetchModule.mockResolvedValueOnce({
    ...list([unrelated, scheduled]),
    list: { pageIndex: 2, count: 25 },
  });
  const listed = await findButton(scheduled.name);
  expect(button(unrelated.name)).toBeVisible();

  const changed = {
    ...scheduled,
    instant: '2027-01-03T22:59:59Z',
    allDay: true,
  };
  fetchModule.mockResolvedValueOnce({
    ...list([changed]),
    source: { id: changed.id, name: changed.name, kind: 'tasks' },
  });
  await user.click(listed);
  expect(await screen.findByText('Fälligkeit 3. Jan. 2027')).toBeVisible();

  fetchModule.mockResolvedValueOnce({
    ...list([changed]),
    list: { pageIndex: 0, count: 25 },
  });
  await user.click(button('Zurück zum Kalender'));
  expect(await findButton(changed.name)).toHaveFocus();
  expect(fetchModule.mock.lastCall?.[0]).toMatchObject({
    module: 'calendar',
    search: 'Termin',
    list: {
      pageIndex: 2,
      pageSize: 10,
      anchor: { id: changed.id, kind: 'tasks' },
    },
  });
});
