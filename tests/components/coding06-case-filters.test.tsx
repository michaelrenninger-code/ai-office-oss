import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { createHash, webcrypto } from 'node:crypto';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CaseBriefing } from '../../client/pages/settings/office-case-briefing.js';
import { CasePanel } from '../../client/pages/settings/office-fall-panel.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';

const today = '2026-03-10';
const due = '2026-03-04';
function row(id: string, patch: Partial<CaseRow> = {}): CaseRow {
  return {
    id,
    day: '2026-03-01',
    source: id + '.pdf',
    version: 'v2',
    section: 'S. 1',
    type: 'Antrag',
    subject: 'Akte A',
    purpose: 'Prüfung',
    account: 'a',
    profile: 'p',
    required: [],
    expires: Date.parse('2099-01-01'),
    binding: { views: [9], catalog: 'K', destination: 'D' },
    ...patch,
  };
}
function entry(
  id: string,
  kind: 'invoice' | 'payment' | 'reminder',
  minor: number,
  patch: Partial<CaseRow>,
) {
  return row(id, {
    position: {
      order: 'R',
      document: id,
      line: '1',
      unit: 'Stück',
      quantity: 1,
      ordered: 1,
    },
    finance: {
      kind,
      minor,
      currency: 'EUR',
      priceBasis: 'net',
      scenario: 'A',
      assigned: '1',
      period: 'P',
      from: '2026-01-01',
      until: '2026-12-31',
      reference: id,
      receivableId: 'R-1',
      dueDay: due,
    },
    ...patch,
  });
}

const bill = entry('Rechnung-A', 'invoice', 10000, {
  type: 'Rechnung',
  correspondent: 'rechnung@example.test',
  hint: 'Rechnungsnachweis A',
});
const reminder = entry('Mahnung-A', 'reminder', 10000, {
  day: '2026-03-03',
  type: 'Mahnung',
  correspondent: 'mahnung@example.test',
  hint: 'Mahnnachweis B',
});
const paid = entry('Zahlung-A', 'payment', 2500, {
  day: '2026-03-05',
  type: 'Zahlung',
  correspondent: 'kasse@example.test',
});
const evidence = [paid, bill, reminder];
const filterName = /^Belegfilter/u;
const empty = 'Keine Treffer in dieser Auswahl.';
const select = (name: string) =>
  screen.getByRole('combobox', { name, exact: true });

type SearchCopies = NonNullable<
  Parameters<typeof CaseBriefing>[0]['searchCopies']
>;

function briefing(scope: CaseRow[], searchCopies?: SearchCopies) {
  return (
    <main style={{ width: 320 }}>
      <CaseBriefing
        scope={scope}
        today={today}
        prices
        searchCopies={searchCopies}
        defaultOpen
      />
    </main>
  );
}

it('intersects filters and text on the same row while preserving the full payment chain', async () => {
  const user = userEvent.setup();
  await renderWithApp(briefing(evidence), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  const toggle = screen.getByRole('button', { name: filterName });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('combobox', { name: 'Kontakt' })).toBeNull();
  toggle.focus();
  await user.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await user.tab();
  expect(select('Kontakt')).toHaveFocus();
  await chooseTransferValue(user, select('Kontakt'), 'rechnung@example.test');
  await chooseTransferValue(user, select('Belegdatum'), reminder.day);
  expect(screen.getByText(empty)).toBeVisible();
  expect(screen.queryByRole('button', { name: /75,00/u })).toBeNull();
  await chooseTransferValue(user, select('Belegdatum'), bill.day);
  await chooseTransferValue(user, select('Art'), 'Rechnung');
  await chooseTransferValue(user, select('Frist'), due);

  const search = screen.getByRole('searchbox');
  await user.type(search, 'Mahnnachweis B');
  expect(screen.getByText(empty)).toBeVisible();
  await user.clear(search);
  await user.type(search, 'Rechnungsnachweis A');
  const item = screen.getByRole('button', { name: /75,00/u });
  expect(item).toBeVisible();
  await user.click(item);
  expect(screen.getByText(/Zahlung-A\.pdf/u)).toBeVisible();
  expect(screen.getByText(/Mahnung-A\.pdf/u)).toBeVisible();
  await chooseTransferValue(user, select('Ansicht'), 'history');
  expect(screen.getByText(/Rechnung-A\.pdf/u)).toBeVisible();
  expect(screen.queryByText(/Zahlung-A\.pdf|Mahnung-A\.pdf/u)).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
  expect(search).toHaveFocus();
  expect(search).toHaveValue('');
  expect(select('Ansicht')).toHaveAttribute('data-value', 'open');
  for (const name of ['Kontakt', 'Belegdatum', 'Art', 'Frist'])
    expect(select(name)).toHaveAttribute('data-value', '');
  expect(screen.getByRole('button', { name: /75,00/u })).toBeVisible();
});

it('does not expose unverified contact or deadline options and drops a retired selection', async () => {
  const user = userEvent.setup();
  const uncertain = row('unlesbar', {
    correspondent: 'vertraulich@example.test',
    deadline: { id: 'hidden', day: '2027-01-01', state: 'open' },
    evidenceIssue: 'encrypted',
  });
  const app = await renderWithApp(briefing([bill, uncertain]), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await user.click(screen.getByRole('button', { name: filterName }));
  expect(
    (await openTransferSelect(user, select('Kontakt'))).queryByRole('option', {
      name: 'vertraulich@example.test',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  expect(
    (await openTransferSelect(user, select('Frist'))).queryByRole('option', {
      name: '2027-01-01',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferValue(user, select('Ansicht'), 'history');
  await chooseTransferValue(user, select('Kontakt'), 'rechnung@example.test');
  app.rerender(briefing([uncertain]));
  expect(select('Kontakt')).toHaveAttribute('data-value', '');
  expect(select('Kontakt')).toBeDisabled();
  expect(screen.getByText(/unlesbar\.pdf/u)).toBeVisible();
});

it('starts with fresh search and filters when switching cases in the owning panel', async () => {
  const user = userEvent.setup();
  const other = row('beleg-b', {
    subject: 'Akte B',
    correspondent: 'anderer-kontakt@example.test',
  });
  const config = {
    account: 'a',
    allowPrice: '1',
    access: '1',
    read: '1',
    crm: '1',
  };
  await renderWithApp(
    <CasePanel
      data={{ profileId: 'p', cases: [bill, other], appendCase: vi.fn() }}
      c={config}
      view={9}
      go={vi.fn()}
      results={[]}
      render={() => null}
    />,
    { locale: 'de-DE', strictTranslations: false },
  );
  const todayTrigger = () =>
    screen.getByRole('button', { name: /Heute in der Akte/u });
  await user.click(todayTrigger());
  await user.click(screen.getByRole('button', { name: filterName }));
  await chooseTransferValue(user, select('Kontakt'), 'rechnung@example.test');
  await user.type(screen.getByRole('searchbox'), 'alter Filter');
  await chooseTransferValue(user, select('Akte'), 'Akte B');
  await user.click(todayTrigger());
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByRole('button', { name: filterName })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await user.click(screen.getByRole('button', { name: filterName }));
  expect(select('Kontakt')).toHaveAttribute('data-value', '');
  expect(
    (await openTransferSelect(user, select('Kontakt'))).getByRole('option', {
      name: 'anderer-kontakt@example.test',
    }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  expect(
    (await openTransferSelect(user, select('Kontakt'))).queryByRole('option', {
      name: 'rechnung@example.test',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
});

it.each([
  [
    'en-US',
    'Evidence filters',
    'Contact',
    'Evidence date',
    'Type',
    'Deadline',
    'All',
  ],
  ['zh-CN', '凭证筛选', '联系人', '凭证日期', '类型', '期限', '全部'],
])(
  'localizes filter controls and neutral choices in %s',
  async (locale, title, contact, day, type, deadline, all) => {
    const user = userEvent.setup();
    await renderWithApp(briefing([bill]), {
      locale,
      strictTranslations: false,
    });
    await user.click(screen.getByRole('button', { name: title }));
    for (const name of [contact, day, type, deadline])
      expect(select(name)).toHaveTextContent(all);
  },
);

const copyButton = 'Anhangstellen durchsuchen';
const attachment = (id: string, patch: Partial<CaseRow> = {}) =>
  row(id, {
    source: 'archive:' + id,
    proof: { name: id + '.pdf', pages: [2] },
    copyDigest: 'digest-' + id,
    ...patch,
  });

it('keeps the available history page after the formerly open page loses access', async () => {
  const sources = Array.from({ length: 12 }, (_, index) =>
    attachment('Beleg-' + (index + 10), { day: '2026-02-' + (index + 10) }),
  );
  const user = userEvent.setup();
  const view = await renderWithApp(briefing(sources), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await chooseTransferValue(user, select('Ansicht'), 'history');
  await user.click(screen.getByRole('button', { name: 'Weiter', exact: true }));
  expect(
    screen.getByRole('button', { name: 'Zurück', exact: true }),
  ).toBeEnabled();
  view.rerender(briefing(sources.slice(0, 8)));
  expect(
    screen.queryByRole('button', { name: 'Zurück', exact: true }),
  ).toBeNull();
  expect(screen.queryByText('Beleg-21.pdf', { exact: false })).toBeNull();
  view.rerender(briefing(sources));
  expect(
    await screen.findByRole('button', { name: 'Zurück', exact: true }),
  ).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Weiter', exact: true }),
  ).toBeEnabled();
});

it('retains the filtered chronology page while opening its exact authorized copy', async () => {
  const user = userEvent.setup();
  const bytes = Buffer.from('synthetic filtered case copy');
  const copyDigest = createHash('sha256').update(bytes).digest('hex');
  const scope = Array.from({ length: 12 }, (_, index) =>
    attachment('Beleg-' + (index + 10), {
      day: '2026-02-' + (index + 10),
      hint: 'Revisionsbeleg',
      copyDigest,
    }),
  );
  const unrelated = attachment('Nicht in diesem Typ', {
    type: 'Mahnung',
    hint: 'Revisionsbeleg',
    copyDigest,
  });
  const read = vi.fn<
    NonNullable<Parameters<typeof CaseBriefing>[0]['readOriginal']>
  >(async ({ rowId }) => ({
    name: rowId + '.pdf',
    base64: bytes.toString('base64'),
  }));
  const pending = Promise.withResolvers<{ name: string; base64: string }>();
  read
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new TypeError('connection lost'));
  vi.stubGlobal('crypto', webcrypto);
  const create = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:case-page');
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  try {
    await renderWithApp(
      <main style={{ width: 320 }}>
        <CaseBriefing
          scope={[...scope, unrelated]}
          today={today}
          prices
          readOriginal={read}
          defaultOpen
        />
      </main>,
      { locale: 'de-DE', strictTranslations: false },
    );
    const search = screen.getByRole('searchbox');
    await user.type(search, 'Revisionsbeleg');
    await chooseTransferValue(user, select('Ansicht'), 'history');
    await user.click(screen.getByRole('button', { name: filterName }));
    await chooseTransferValue(user, select('Art'), 'Antrag');
    const list = screen.getByRole('group', { name: 'Chronologie' });
    expect(
      within(list).getAllByRole('button', {
        name: /Profilkopie herunterladen/u,
      }),
    ).toHaveLength(10);
    await user.click(
      screen.getByRole('button', { name: 'Weiter', exact: true }),
    );
    expect(list).toHaveFocus();
    const originals = within(list).getAllByRole('button', {
      name: /Profilkopie herunterladen/u,
    });
    expect(originals).toHaveLength(2);
    const file = originals[0].textContent!.match(/(Beleg-\d+)\.pdf/u)![1];
    originals[0].focus();
    await user.keyboard('{Enter}');
    const cancel = await screen.findByRole('button', {
      name: 'Abruf der Profilkopie abbrechen',
    });
    expect(cancel).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(originals[0]).toHaveFocus());
    expect(read.mock.calls[0][1]?.aborted).toBe(true);
    await act(async () =>
      pending.resolve({
        name: file + '.pdf',
        base64: bytes.toString('base64'),
      }),
    );
    expect(click).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Der Abruf wurde unterbrochen',
    );
    await waitFor(() => expect(originals[0]).toHaveFocus());
    expect(click).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(read).toHaveBeenLastCalledWith(
      {
        rowId: file,
        fileId: file,
        version: 'v2',
        digest: copyDigest,
      },
      expect.any(AbortSignal),
    );
    await waitFor(() => expect(originals[0]).toHaveFocus());
    read.mockResolvedValueOnce({
      name: file + '.pdf',
      base64: Buffer.from('different source').toString('base64'),
    });
    await user.keyboard('{Enter}');
    const unavailable = await screen.findByRole('alert');
    expect(unavailable).toHaveTextContent('Kopie nicht verfügbar');
    await waitFor(() => expect(unavailable).toHaveFocus());
    expect(originals[0]).toHaveAttribute('aria-disabled', 'true');
    expect(click).toHaveBeenCalledOnce();
    expect(search).toHaveValue('Revisionsbeleg');
    expect(select('Art')).toHaveAttribute('data-value', 'Antrag');
    expect(
      within(list).getAllByRole('button', {
        name: /Profilkopie herunterladen/u,
      }),
    ).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
    create.mockRestore();
    click.mockRestore();
  }
});

it('searches attachments only on request, then applies the same filters to attachment hits', async () => {
  const invoices = attachment('Rechnungsscan', {
    day: bill.day,
    type: 'Rechnung',
    correspondent: 'rechnung@example.test',
  });
  const letters = attachment('Schreibenscan', {
    day: reminder.day,
    type: 'Mahnung',
    correspondent: 'mahnung@example.test',
    deadline: { id: 'Mahnung', day: due, state: 'open' },
  });
  const unverified = attachment('Geprüft-erst-später', {
    evidenceIssue: 'pending',
  });
  const search = vi.fn<SearchCopies>().mockResolvedValue({
    hits: [invoices.id, letters.id, unverified.id, 'not-in-scope'],
    checked: 2,
    total: 3,
  });
  const user = userEvent.setup();
  await renderWithApp(briefing([unverified, invoices, letters], search), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  expect(screen.queryByRole('button', { name: copyButton })).toBeNull();
  await user.keyboard('{Escape}');
  const searchbox = screen.getByRole('searchbox');
  await user.type(searchbox, '  Testzeichen  ');
  expect(search).not.toHaveBeenCalled();
  await chooseTransferValue(user, select('Ansicht'), 'history');
  await user.click(screen.getByRole('button', { name: filterName }));
  await chooseTransferValue(user, select('Kontakt'), 'mahnung@example.test');
  await chooseTransferValue(user, select('Belegdatum'), letters.day);
  await chooseTransferValue(user, select('Art'), 'Mahnung');
  await chooseTransferValue(user, select('Frist'), due);
  const trigger = screen.getByRole('button', { name: copyButton });
  trigger.focus();
  await user.keyboard('{Enter}');
  expect(search).toHaveBeenCalledExactlyOnceWith(
    {
      rowId: invoices.id,
      query: 'Testzeichen',
    },
    expect.any(AbortSignal),
  );
  expect(
    await screen.findByText(
      '2 von 3 Anhangstellen geprüft · 2 Treffer vor Filtern',
    ),
  ).toBeVisible();
  expect(screen.getByText(/archive:Schreibenscan/u)).toBeVisible();
  expect(
    screen.queryByText(/archive:Rechnungsscan|archive:Geprüft-erst-später/u),
  ).toBeNull();

  await chooseTransferValue(user, select('Art'), 'Rechnung');
  expect(screen.getByText(empty)).toBeVisible();
  expect(
    screen.getByText('2 von 3 Anhangstellen geprüft · 2 Treffer vor Filtern'),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
  expect(screen.queryByText(/Anhangstellen geprüft/u)).toBeNull();
  expect(screen.queryByRole('button', { name: copyButton })).toBeNull();
});

it('clears malformed attachment counts and keeps only verified evidence after retry', async () => {
  const permitted = attachment('Dossier-Archiv');
  const search = vi
    .fn<SearchCopies>()
    .mockResolvedValueOnce({ hits: [permitted.id], checked: 1, total: 1 })
    .mockResolvedValueOnce({ hits: [permitted.id], checked: 0, total: 1 })
    .mockResolvedValueOnce({ hits: [], checked: 1, total: 1 });
  const user = userEvent.setup();
  await renderWithApp(briefing([permitted], search), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await chooseTransferValue(user, select('Ansicht'), 'history');
  await user.type(screen.getByRole('searchbox'), 'Einmaliges Stichwort');
  const button = screen.getByRole('button', { name: copyButton });
  await user.click(button);
  expect(await screen.findByText(/1 Treffer vor Filtern/u)).toBeVisible();
  expect(screen.getByText(/archive:Dossier-Archiv/u)).toBeVisible();
  await user.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Anhangstellen konnten nicht durchsucht werden.',
  );
  expect(
    screen.queryByText(/Treffer vor Filtern|archive:Dossier-Archiv/u),
  ).toBeNull();
  expect(screen.getByRole('searchbox')).toHaveValue('Einmaliges Stichwort');
  await user.click(button);
  expect(await screen.findByText(/0 Treffer vor Filtern/u)).toBeVisible();
  expect(screen.queryByText(/archive:Dossier-Archiv/u)).toBeNull();
});

it('limits attachment search to the current query, callback and scope, and ignores late replies', async () => {
  const source = attachment('Aktueller-Beleg');
  const scope = [source];
  const pending = Promise.withResolvers<Awaited<ReturnType<SearchCopies>>>();
  const replacement =
    Promise.withResolvers<Awaited<ReturnType<SearchCopies>>>();
  const search = vi
    .fn<SearchCopies>()
    .mockReturnValueOnce(pending.promise)
    .mockReturnValueOnce(replacement.promise)
    .mockResolvedValueOnce({ hits: [source.id], checked: 1, total: 1 });
  const user = userEvent.setup();
  const app = await renderWithApp(briefing(scope, search), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  const searchbox = screen.getByRole('searchbox');
  const trigger = () => screen.getByRole('button', { name: copyButton });
  await user.type(searchbox, 'erste Anfrage');
  await user.click(trigger());
  expect(trigger()).toHaveAttribute('aria-disabled', 'true');
  await user.clear(searchbox);
  await user.type(searchbox, 'zweite Anfrage');
  await user.click(trigger());
  await act(async () =>
    pending.resolve({ hits: [source.id], checked: 4, total: 4 }),
  );
  expect(trigger()).toHaveAttribute('aria-disabled', 'true');
  expect(
    screen.queryByText(/Anhangstellen geprüft|archive:Aktueller-Beleg/u),
  ).toBeNull();

  const updatedScope = [{ ...source, version: 'v3', copyDigest: 'new-digest' }];
  app.rerender(briefing(updatedScope, search));
  await act(async () =>
    replacement.resolve({ hits: [source.id], checked: 3, total: 3 }),
  );
  expect(
    screen.queryByText(/Anhangstellen geprüft|archive:Aktueller-Beleg/u),
  ).toBeNull();
  await user.click(trigger());
  expect(
    await screen.findByText(
      '1 von 1 Anhangstellen geprüft · 1 Treffer vor Filtern',
    ),
  ).toBeVisible();

  app.rerender(briefing(updatedScope));
  expect(screen.queryByRole('button', { name: copyButton })).toBeNull();
  expect(
    screen.queryByText(/Anhangstellen geprüft|archive:Aktueller-Beleg/u),
  ).toBeNull();
  expect(screen.getByText(empty)).toBeVisible();
});

it('does not request unqualified searches and reports an error without attachment data', async () => {
  const complete = attachment('Kopie');
  const noDigest = attachment('Ohne-Digest', { copyDigest: undefined });
  const noArchive = attachment('Nicht-im-Archiv', { source: 'manual' });
  const noProof = attachment('Ohne-Nachweis', { proof: undefined });
  const user = userEvent.setup();
  const search = vi
    .fn<SearchCopies>()
    .mockRejectedValue(new Error('synthetic read denied'));
  const app = await renderWithApp(
    briefing([noDigest, noArchive, noProof], search),
    {
      locale: 'de-DE',
      strictTranslations: false,
    },
  );
  const searchbox = screen.getByRole('searchbox');
  await user.type(searchbox, 'A'.repeat(141));
  expect(screen.queryByRole('button', { name: copyButton })).toBeNull();
  app.rerender(briefing([complete], search));
  expect(screen.queryByRole('button', { name: copyButton })).toBeNull();
  await user.clear(searchbox);
  await user.type(searchbox, '  ');
  expect(screen.queryByRole('button', { name: copyButton })).toBeNull();
  await user.type(searchbox, 'Suchwort');
  await user.click(screen.getByRole('button', { name: copyButton }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Anhangstellen konnten nicht durchsucht werden.',
  );
  expect(screen.queryByText(/Anhangstellen geprüft|archive:Kopie/u)).toBeNull();
  expect(screen.queryByText(/synthetic read denied/u)).toBeNull();
});

it.each([
  [
    'de-DE',
    copyButton,
    '0 von 5 Anhangstellen geprüft · 0 Treffer vor Filtern',
  ],
  [
    'en-US',
    'Search attachment locations',
    '0 of 5 attachment locations checked · 0 matches before filters',
  ],
  ['zh-CN', '搜索附件位置', '已检查 5 处附件位置中的 0 处 · 筛选前有 0 个结果'],
])(
  'reports zero hits and partial coverage in %s',
  async (locale, title, summary) => {
    const user = userEvent.setup();
    const search = vi
      .fn<SearchCopies>()
      .mockResolvedValue({ hits: [], checked: 0, total: 5 });
    await renderWithApp(briefing([attachment('Archiv')], search), {
      locale,
      strictTranslations: false,
    });
    await user.type(screen.getByRole('searchbox'), 'unauffindbar');
    await user.click(screen.getByRole('button', { name: title }));
    expect(await screen.findByText(summary)).toHaveAttribute('role', 'status');
  },
);

it('checks further attachment batches and opens only a hit bound to the returned original', async () => {
  const sources = Array.from({ length: 6 }, (_, index) =>
    attachment('d0900000-0000-4000-8000-' + String(index).padStart(12, '0'), {
      source:
        'archive:d0901000-0000-4000-8000-' + String(index).padStart(12, '0'),
      version: 'a'.repeat(64),
      proof: undefined,
      copyDigest: undefined,
      evidenceIssue: 'pending',
    }),
  );
  const target = sources[4];
  const firstHit = sources[1];
  const retainedProof = {
    rowId: firstHit.id,
    fileId: firstHit.source.slice('archive:'.length),
    version: firstHit.version,
    digest: 'd'.repeat(64),
    name: 'Erster-Nachweis.pdf',
    pages: [2],
  };
  const proof = {
    rowId: target.id,
    fileId: target.source.slice('archive:'.length),
    version: target.version,
    digest: 'c'.repeat(64),
    name: 'Synthetische-Fundstelle.pdf',
    pages: [2],
  };
  const late = Promise.withResolvers<Awaited<ReturnType<SearchCopies>>>();
  const search = vi
    .fn<SearchCopies>()
    .mockResolvedValueOnce({
      hits: [firstHit.id],
      checked: 4,
      total: 6,
      proofs: [retainedProof],
    })
    .mockReturnValueOnce(late.promise)
    .mockRejectedValueOnce(new TypeError('connection lost'))
    .mockResolvedValueOnce({
      hits: [target.id],
      checked: 2,
      total: 6,
      proofs: [proof],
    })
    .mockResolvedValueOnce({
      hits: [target.id],
      checked: 4,
      total: 6,
      proofs: [proof],
    });
  const user = userEvent.setup();
  await renderWithApp(briefing(sources, search), {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await chooseTransferValue(user, select('Ansicht'), 'history');
  await user.type(screen.getByRole('searchbox'), 'Synthetisches Suchwort');
  await user.click(screen.getByRole('button', { name: copyButton }));
  expect(
    await screen.findByText(
      '4 von 6 Anhangstellen geprüft · 1 Treffer vor Filtern',
    ),
  ).toBeVisible();
  expect(search.mock.calls[0][0].batch?.map(({ rowId }) => rowId)).toEqual(
    sources.slice(0, 4).map(({ id }) => id),
  );
  const next = screen.getByRole('button', {
    name: 'Weitere Anhangstellen durchsuchen',
  });
  next.focus();
  await user.keyboard('{Enter}');
  const stop = await screen.findByRole('button', {
    name: 'Anhangsuche beenden',
  });
  expect(
    screen.getByText('Erster-Nachweis.pdf', { exact: false }),
  ).toBeVisible();
  stop.focus();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(next).toHaveFocus());
  expect(search.mock.calls[1][1]?.aborted).toBe(true);
  await act(async () =>
    late.resolve({
      hits: [target.id],
      checked: 2,
      total: 6,
      proofs: [proof],
    }),
  );
  expect(
    screen.queryByText('Synthetische-Fundstelle.pdf', { exact: false }),
  ).toBeNull();
  expect(
    screen.getByText('Erster-Nachweis.pdf', { exact: false }),
  ).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('Synthetisches Suchwort');
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Suche wurde unterbrochen',
  );
  expect(
    screen.getByText('Erster-Nachweis.pdf', { exact: false }),
  ).toBeVisible();
  expect(next).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(
    await screen.findByText(
      '6 von 6 Anhangstellen geprüft · 2 Treffer vor Filtern',
    ),
  ).toBeVisible();
  expect(search.mock.calls[1][0].batch?.map(({ rowId }) => rowId)).toEqual(
    sources.slice(4).map(({ id }) => id),
  );
  expect(search.mock.calls[2][0]).toEqual(search.mock.calls[1][0]);
  expect(search.mock.calls[3][0]).toEqual(search.mock.calls[1][0]);
  expect(
    screen.getByText('Synthetische-Fundstelle.pdf', { exact: false }),
  ).toBeVisible();
  const restart = screen.getByRole('button', { name: copyButton });
  expect(restart).toHaveFocus();
  await user.click(restart);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Anhangstellen konnten nicht durchsucht werden.',
  );
  expect(
    screen.queryByText('Synthetische-Fundstelle.pdf', { exact: false }),
  ).toBeNull();
});
