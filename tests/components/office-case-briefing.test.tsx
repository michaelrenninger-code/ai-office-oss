import { chooseTransferValue } from './helpers/transfer-select.js';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { CasePanel } from '../../client/pages/settings/office-fall-panel.js';
import { caseDay } from '../../client/pages/settings/office-case-day.js';
import { CaseBriefing } from '../../client/pages/settings/office-case-briefing.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
vi.mock('@nocobase/i18n/client', async (original) => ({
  ...(await original<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    i18n: { language: 'de' },
    t: (key: string, opt?: { defaultValue?: string }) =>
      opt?.defaultValue ?? key,
  }),
}));
afterEach(cleanup);
const today = '2026-03-10';
function row(
  id: string,
  kind: 'invoice' | 'payment' | 'reminder',
  minor: number,
  day = '2026-03-01',
): CaseRow {
  return {
    id,
    day,
    source: id + '.pdf',
    version: 'v2',
    section: 'S. 1',
    type: kind,
    subject: 'Akte A',
    purpose: 'Test',
    account: 'a',
    profile: 'p',
    required: ['invoice', 'Anhang'],
    expires: Date.parse('2099-01-01'),
    hint: 'Hinweis',
    binding: { views: [9], catalog: 'K', destination: 'D' },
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
      dueDay: '2026-03-04',
    },
  };
}
const bill = row('Rechnung', 'invoice', 10000);
const paid = row('Zahlung', 'payment', 2500, '2026-03-05');
const notice = row('Mahnung', 'reminder', 10000, '2026-03-03');
it('uses a single evidenced due date, preserving payment and dispute checks', () => {
  const source = [paid, bill, notice];
  expect(caseDay(source, today, true)).toMatchObject({
    items: [{ status: 'overdue', remaining: 7500 }],
    missing: ['Anhang'],
  });
  expect(caseDay(source, '2026-03-04', true).items[0]).toMatchObject({
    status: 'today',
    remaining: 10000,
  });
  expect(caseDay(source, '2026-03-03', true).items[0].status).toBe('upcoming');
  expect(caseDay(source, today, false).history).toHaveLength(0);
  for (const patch of [
    { dueDay: '2026-03-19' },
    { disputed: '1' as const },
    { reference: '' },
    { currency: 'USD' },
  ]) {
    const item = caseDay(
      [bill, { ...notice, finance: { ...notice.finance!, ...patch } }],
      today,
      true,
    ).items[0];
    expect(item).toMatchObject({
      status: 'review',
      remaining: null,
      due: undefined,
    });
  }
  expect(
    caseDay([bill, row('paid', 'payment', 10000)], today, true).items[0].status,
  ).toBe('paid');
  for (const evidenceIssue of ['ocr', 'encrypted', 'missing'] as const) {
    const day = caseDay([{ ...bill, evidenceIssue }, paid], today, true);
    expect(day.items[0].status).toBe('review');
    expect(day.missing).toContain('invoice');
  }
});
it('opens the actual case panel, follows sources, filters and clears a search without leaking another account or purpose', async () => {
  const user = userEvent.setup();
  const rows = [
    paid,
    bill,
    notice,
    ...[
      { account: 'b' },
      { profile: 'x' },
      { purpose: 'x' },
      { subject: 'x' },
      { expires: 1 },
      { binding: undefined },
    ].map((patch, i) => ({ ...row('hidden' + i, 'payment', 3), ...patch })),
  ];
  const c = { account: 'a', allowPrice: '1', access: '1', read: '1', crm: '1' };
  const panel = (access: string) => (
    <CasePanel
      data={{ profileId: 'p', cases: rows, appendCase: vi.fn() }}
      c={{ ...c, access }}
      view={9}
      go={vi.fn()}
      results={[]}
      render={() => null}
    />
  );
  const result = render(panel('1'));
  const trigger = screen.getByRole('button', { name: /Heute in der Akte/ });
  await user.click(trigger);
  const desk = within(trigger.parentElement!);
  expect(desk.queryByText(/hidden/)).toBeNull();
  await user.type(desk.getByRole('searchbox'), 'Mahnung');
  await user.click(desk.getByRole('button', { name: /75,00/ }));
  expect(desk.getByText(/Zahlung.pdf/)).toBeTruthy();
  await chooseTransferValue(user, desk.getByRole('combobox'), 'history');
  expect(desk.queryByText(/Zahlung.pdf/)).toBeNull();
  await user.clear(desk.getByRole('searchbox'));
  expect(
    desk.getAllByText(/\.pdf/).map((x) => x.textContent?.split(' · ')[0]),
  ).toEqual(['Rechnung.pdf', 'Mahnung.pdf', 'Zahlung.pdf']);
  await user.click(desk.getByRole('button', { name: 'Filter zurücksetzen' }));
  expect(desk.getByRole('button', { name: /75,00/ })).toBeTruthy();
  result.rerender(panel('0'));
  expect(screen.queryByText(/Heute in der Akte/)).toBeNull();
});
it('keeps stated non-financial deadlines separate and stops on conflicting evidence', () => {
  const letter = {
    ...bill,
    required: [],
    finance: undefined,
    position: undefined,
    deadline: { id: 'Antwort', day: today, state: 'open' as const },
  };
  expect(
    caseDay([{ ...letter, required: bill.required }], today, false).items[0],
  ).toMatchObject({ status: 'review', reason: 'urgentReview', due: undefined });
  const correction = {
    ...letter,
    id: 'other',
    deadline: { ...letter.deadline, day: '2026-03-11' },
  };
  expect(caseDay([letter], today, false).items[0]).toMatchObject({
    status: 'today',
    due: today,
  });
  expect(caseDay([letter, correction], today, false).items[0]).toMatchObject({
    status: 'review',
    reason: 'conflict',
    due: undefined,
  });
  expect(
    caseDay(
      [{ ...letter, deadline: { ...letter.deadline, state: 'done' } }],
      today,
      false,
    ).items[0].status,
  ).toBe('done');
  expect(
    caseDay([{ ...letter, evidenceIssue: 'encrypted' }], today, false).items[0]
      .status,
  ).toBe('review');
});

it('names the known original without claiming a deadline was verified for ordinary documents', async () => {
  const document = {
    ...bill,
    source: 'archive:1',
    finance: undefined,
    position: undefined,
    proof: { name: 'Synthetische Anlage.pdf', pages: [1] },
  };
  const letter = {
    ...document,
    id: 'letter',
    proof: { name: 'Synthetische Frist.pdf', pages: [1] },
    deadline: { id: 'Antwort', day: today, state: 'open' as const },
  };
  render(
    <CaseBriefing
      scope={[document, letter]}
      today={today}
      prices={false}
      defaultOpen
    />,
  );
  await chooseTransferValue(
    userEvent.setup(),
    screen.getByRole('combobox'),
    'history',
  );
  expect(screen.getByText(/Synthetische Anlage\.pdf/)).not.toHaveTextContent(
    'Frist mit Profilkopie abgeglichen',
  );
  expect(screen.getByText(/Synthetische Frist\.pdf/)).toHaveTextContent(
    'Frist mit Profilkopie abgeglichen',
  );
});
