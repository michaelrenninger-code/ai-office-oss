import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  type CasePriorityItem,
  CasePriorities,
} from '../../client/pages/profile-preview/CasePriorities.js';
import { CaseModule } from '../../client/pages/profile-preview/CaseModule.js';
import type { ModuleView } from '../../client/c-modules.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';

const first: CasePriorityItem = {
  key: 'first',
  subject: 'Akte A',
  purpose: 'Belege abgleichen',
  account: 'Berechtigtes Testkonto',
  label: 'Offene Position',
  status: 'today',
  due: '2026-07-26',
  remaining: 12345,
  currency: 'EUR',
};
const review: CasePriorityItem = {
  key: 'second',
  subject: 'Akte B',
  purpose: 'Frist klären',
  label: 'Widersprüchliche Frist',
  status: 'review',
  due: '2026-07-27',
  remaining: null,
};
const overdue: CasePriorityItem = {
  key: 'third',
  subject: 'Akte C',
  purpose: 'Zahlung prüfen',
  label: 'Zahlung offen',
  status: 'overdue',
  due: '2026-07-03',
  remaining: 0,
  currency: 'JPY',
};

function setup(items: readonly CasePriorityItem[], locale = 'de-DE') {
  const onOpen = vi.fn();
  const surface = (entries: readonly CasePriorityItem[]) => (
    <main style={{ width: 320 }}>
      <CasePriorities items={entries} onOpen={onOpen} />
    </main>
  );
  return renderWithApp(surface(items), { locale }).then((app) => ({
    ...app,
    onOpen,
    update: (entries: readonly CasePriorityItem[]) =>
      app.rerender(surface(entries)),
  }));
}

it('emphasizes only the first entry and opens the others in the provided order with the keyboard', async () => {
  const user = userEvent.setup();
  const { onOpen } = await setup([first, review, overdue]);
  const group = within(screen.getByRole('region', { name: 'Fallübersicht' }));
  expect(
    group.getByRole('heading', { name: 'Nächster Schritt' }),
  ).toBeVisible();
  expect(group.getByText('Heute fällig')).toBeVisible();
  expect(
    group.getByText('Akte A · Belege abgleichen · Berechtigtes Testkonto'),
  ).toBeVisible();
  expect(group.getByText(/Restbetrag 123,45\s*€/u)).toBeVisible();
  expect(group.getByText('26.07.2026')).toHaveAttribute(
    'datetime',
    '2026-07-26',
  );
  expect(group.queryByText(review.label)).toBeNull();
  const firstAction = group.getByRole('button', {
    name: /^Akte öffnen · Akte A/u,
  });
  await user.tab();
  expect(firstAction).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onOpen).toHaveBeenLastCalledWith('first');

  await user.tab();
  const more = group.getByRole('button', { name: 'Weitere Einträge' });
  expect(more).toHaveFocus();
  expect(more).toHaveAttribute('aria-expanded', 'false');
  await user.keyboard(' ');
  expect(more).toHaveAttribute('aria-expanded', 'true');
  const list = within(group.getByRole('list'));
  expect(
    list
      .getAllByRole('listitem')
      .map((item) => item.querySelector('strong')?.textContent),
  ).toEqual([review.label, overdue.label]);
  expect(list.getByText('Zu prüfen')).toBeVisible();
  expect(list.queryByText('27.07.2026')).toBeNull();
  expect(list.getByText(/Restbetrag.+0/u)).toBeVisible();
  await user.tab();
  expect(
    list.getByRole('button', { name: /^Akte öffnen · Akte B/u }),
  ).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onOpen.mock.calls).toEqual([['first'], ['second']]);

  await user.tab({ shift: true });
  await user.keyboard('{Enter}');
  expect(more).toHaveAttribute('aria-expanded', 'false');
  expect(group.queryByRole('list')).toBeNull();
});

it('removes all rows when no authorized entries remain and omits the disclosure for one entry', async () => {
  const { update } = await setup([first]);
  expect(screen.getByRole('region')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Weitere Einträge' })).toBeNull();
  update([]);
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.queryByText(first.label)).toBeNull();
});

it.each([
  ['en-US', 'Case overview', 'Next step', 'Open case', 'Review'],
  ['zh-CN', '案件概览', '下一步', '打开案卷', '待核实'],
])(
  'localizes a review without date or amount in %s',
  async (locale, title, next, open, status) => {
    const { container } = await setup(
      [{ ...review, label: 'A'.repeat(220) }],
      locale,
    );
    const group = within(screen.getByRole('region', { name: title }));
    expect(group.getByRole('heading', { name: next })).toBeVisible();
    expect(group.getByText(status)).toBeVisible();
    expect(
      group.getByRole('button', { name: `${open} · Akte B · Frist klären` }),
    ).toBeVisible();
    expect(container.querySelector('time')).toBeNull();
    expect(group.queryByText(/Outstanding|余额/u)).toBeNull();
  },
);

it('retains the evidence limits, dates and currency units supplied for the remainder', async () => {
  const user = userEvent.setup();
  await setup([
    { ...first, status: 'upcoming', currency: 'KWD', remaining: 1234 },
    { ...overdue, status: 'undated', due: undefined, currency: undefined },
    { ...review, status: 'missing', due: undefined, remaining: null },
  ]);
  expect(screen.getByText('Demnächst')).toBeVisible();
  expect(screen.getByText(/Restbetrag 1,234\s*KWD/u)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Weitere Einträge' }));
  const [undated, missing] = screen
    .getAllByRole('listitem')
    .map((item) => within(item));
  expect(undated.getByText('Ohne Frist')).toBeVisible();
  expect(undated.queryByText(/Restbetrag/u)).toBeNull();
  expect(missing.getByText('Fehlende Belege')).toBeVisible();
});

it('waits for new case evidence and cannot jump to a replacement with the same display name', async () => {
  const user = userEvent.setup();
  const reload = vi.fn();
  const caseRow = (id: string, subject: string, deadline: string): CaseRow => ({
    id,
    profile: 'profile',
    day: '2026-01-01',
    purpose: 'Belege',
    subject,
    account: 'Testkonto',
    source: 'archive:' + id,
    section: 'Brief',
    type: 'letter',
    version: '1',
    expires: Date.now() + 60_000,
    required: [],
    hint: undefined,
    position: undefined,
    finance: undefined,
    binding: { catalog: 'c', destination: 'd', views: [9] },
    deadline: { id: deadline, day: '2026-02-01', state: 'open' },
  });
  const retained = caseRow('original-a', 'Erste Akte', 'Frist A');
  const former = caseRow('original-b', 'Gleiche Akte', 'Frist B');
  const substitute = { ...former, source: 'archive:other-source' };
  const view = (cases: CaseRow[]): ModuleView => ({
    cases,
    rows: [],
    truncated: false,
  });
  const render = (data?: ModuleView) => (
    <CaseModule
      profileId='profile'
      search=''
      noMatches=''
      data={data}
      reload={reload}
      back={vi.fn()}
    />
  );
  const initial = view([retained, former]);
  const app = await renderWithApp(render(initial), { locale: 'de-DE' });
  const choose = async () => {
    const overview = within(
      screen.getByRole('region', { name: 'Fallübersicht' }),
    );
    const more = overview.getByRole('button', { name: 'Weitere Einträge' });
    if (more.getAttribute('aria-expanded') === 'false') await user.click(more);
    await user.click(
      overview.getByRole('button', { name: /^Akte öffnen · Gleiche Akte/u }),
    );
  };

  await choose();
  expect(reload).toHaveBeenCalledOnce();
  expect(
    screen.getByText('Erste Akte · Belege', { exact: true }),
  ).toBeVisible();
  expect(
    screen.queryByText('Gleiche Akte · Belege', { exact: true }),
  ).toBeNull();
  app.rerender(render());
  app.rerender(render(view([retained, substitute])));
  expect(
    await screen.findByText(/Diese Akte ist nicht mehr verfügbar/u),
  ).toHaveFocus();
  expect(
    screen.queryByText('Gleiche Akte · Belege', { exact: true }),
  ).toBeNull();

  await choose();
  app.rerender(render(view([retained, substitute])));
  expect(
    await screen.findByText('Gleiche Akte · Belege', { exact: true }),
  ).toHaveFocus();

  await choose();
  app.rerender(
    render(
      view([
        retained,
        { ...substitute, subject: 'Berichtigte Akte' },
        { ...substitute, id: 'unchanged-title-replacement' },
      ]),
    ),
  );
  expect(
    await screen.findByText('Berichtigte Akte · Belege', { exact: true }),
  ).toHaveFocus();
});
