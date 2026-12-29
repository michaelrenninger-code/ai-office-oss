import userEvent from '@testing-library/user-event';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { vi, it, expect, afterEach } from 'vitest';
import { chooseTransferValue } from './helpers/transfer-select.js';
import { WorkViews } from '../../client/pages/settings/office-work-views.js';
import { caseProps } from '../../client/pages/settings/office-fall-props.js';
import { workState } from '../../client/pages/settings/office-preview-config.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
afterEach(cleanup);
const noop = vi.fn();
const c = {
  profile: 'sample',
  account: 'a',
  read: '1',
  access: '1',
  allowPrice: '1',
  role: 'Eigentümer',
  allowRules: '1',
  write: '1',
};
const args = {
  view: 13,
  c,
  results: [],
  state: workState,
  set: noop,
  go: noop,
  focus: noop,
  setup: noop,
  open: noop,
  pending: [],
  resume: noop,
  questions: [],
  versions: [],
  table: '',
  tools: '',
  approver: '',
  respond: noop,
  chat: noop,
  start: noop,
  wrong: noop,
};
function row(
  id: string,
  minor: number,
  ref: string,
  kind: 'invoice' | 'credit',
): CaseRow {
  return {
    profile: 'p',
    account: 'a',
    id,
    day: '2025-01-02',
    purpose: 'prüfung',
    source: 'drive',
    section: 'Seite ' + id,
    version: 'v2',
    type: 'A',
    subject: 'Wartung',
    expires: Date.parse('2090-01-01'),
    hint: 'beleg',
    required: ['A', 'B'],
    position: {
      order: 'asset',
      document: id,
      line: '01',
      ordered: 24,
      quantity: 6,
      unit: 'h',
    },
    finance: {
      scenario: 'real',
      priceBasis: 'net',
      currency: 'EUR',
      period: 'P1',
      from: '2025-01-01',
      until: '2025-01-31',
      minor,
      reference: ref,
      assigned: '1',
      kind,
    },
  };
}
const data = {
  profileId: 'p',
  cases: [
    row('a', 0, 'ref', 'invoice'),
    row('b', 10, '', 'invoice'),
    row('c', 5, 'ref', 'credit'),
  ],
};
it('T18 · Filter, Belegabschnitt, Rückkehr und identischer Export', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2025, 0, 10));
  const page = render(<WorkViews {...args} caseData={caseProps(data, noop)} />);
  try {
    await userEvent.setup().click(page.getByLabelText('Stichtag'));
    fireEvent.click(await page.findByRole('button', { name: /15.*2025/ }));
  } finally {
    vi.useRealTimers();
  }
  expect(page.getByText('Kein Beleg')).toBeTruthy();
  const file = page.getByText('Auswertung exportieren').getAttribute('href')!;
  const parsed = JSON.parse(decodeURIComponent(file.split(',')[1]));
  expect(parsed).toMatchObject({
    total: -5,
    filter: { cutoff: '2025-01-15' },
    rows: [{ signed: 0 }, { issue: 'missing' }, { signed: -5 }],
  });
  const source = page.getAllByRole('button', { name: 'Zur Quelle' })[0];
  const sourceId = source.id;
  expect(sourceId).toBeTruthy();
  fireEvent.click(source);
  expect(page.getByText(/Seite a/)).toBeTruthy();
  expect(page.getByText('drive · v2')).toHaveFocus();
  fireEvent.keyDown(page.getByText('drive · v2'), { key: 'Escape' });
  expect(document.getElementById(sourceId)).toHaveFocus();
  expect(page.getByText('Auswertung exportieren').getAttribute('href')).toBe(
    file,
  );
  expect(noop).not.toHaveBeenCalled();
});
it('T22 V09 und V11 · derselbe offene Nachweis, Rechteentzug', () => {
  const page = render(
    <WorkViews {...args} caseData={caseProps(data, noop)} view={9} />,
  );
  expect(page.getByText('B fehlt')).toBeTruthy();
  page.rerender(
    <WorkViews {...args} caseData={caseProps(data, noop)} view={11} />,
  );
  expect(page.getByText('B fehlt')).toBeTruthy();
  page.rerender(
    <WorkViews
      {...args}
      c={{ ...c, access: '0' }}
      caseData={caseProps(data, noop)}
      view={11}
    />,
  );
  expect(page.queryByText('B fehlt')).toBeNull();
});
it.each(['Privat', 'Vertretung', 'Wartung'])(
  'T44 · %s V01 bis V20, Quelle und Rückkehr',
  (subject) => {
    const profile = {
      profileId: 'p',
      cases: [
        {
          ...row('id', 2, 'ref', 'invoice'),
          subject,
          binding: {
            catalog: 'catalog-v2',
            destination: 'Ablage',
            views: Array.from({ length: 20 }, (_, i) => i + 1),
          },
        },
      ],
    };
    const caseData = caseProps(profile, noop);
    const page = render(<WorkViews {...args} caseData={caseData} view={1} />);
    for (let n = 1; n <= 20; n++) {
      page.rerender(<WorkViews {...args} caseData={caseData} view={n} />);
      expect(
        page.getByText('V' + String(n).padStart(2, '0') + ' · catalog-v2'),
      ).toBeTruthy();
      fireEvent.click(page.getByText(/drive · v2/));
      expect(page.getByText(/Seite id/)).toBeTruthy();
      fireEvent.click(page.getByText('Zurück zur Auswahl'));
      page.rerender(
        <WorkViews
          {...args}
          c={{ ...c, access: '0' }}
          caseData={caseData}
          view={n}
        />,
      );
      expect(page.queryByText(/drive · v2/)).toBeNull();
    }
  },
);
it('F02 H03 N07 · Schritte, Antwortart und Wiedervorlage über Verweise', async () => {
  const { CaseProgress } =
    await import('../../client/pages/settings/office-fall-progress.js');
  const page = render(
    <CaseProgress
      value={{
        choices: [],
        refresh: [],
        steps: [{ key: 'a', message: 'M', label: 'L', effect: 'label' }],
        history: [
          {
            firm: 'f',
            status: 'pending',
            history: [{ firm: 'f', message: 'M', kind: 'automatic', at: 10 }],
          },
        ],
        status: [
          {
            id: 'p',
            key: 'k',
            revision: 2,
            remaining: 0,
            processed: 1,
            due: 100,
            decision: 'remind',
          },
        ],
      }}
    />,
  );
  expect(page.getByText(/Automatische Antwort/)).toBeTruthy();
  expect(page.getByText(/Label setzen/)).toBeTruthy();
  expect(page.getByText(/Wiedervorlage/)).toBeTruthy();
});
it('Z02 F04 · Korrektur nur mit Grund und verknüpfte Nachforderung', () => {
  const append = vi.fn();
  const page = render(
    <WorkViews {...args} view={18} caseData={caseProps(data, append)} />,
  );
  fireEvent.click(page.getByText('Nachforderung vormerken'));
  expect(append.mock.calls[0][0]).toMatchObject({
    view: 11,
    summary: 'Wartung · B fehlt',
  });
  fireEvent.click(page.getAllByText(/drive · v2/)[0]);
  const button = page.getByText('Korrektur vormerken') as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(
    page.getByRole('textbox', { name: 'Vorgang', hidden: true }),
    { target: { value: 'asset2' } },
  );
  expect(button.disabled).toBe(true);
  fireEvent.change(page.getByLabelText('Grund'), {
    target: { value: 'Bezug geprüft' },
  });
  fireEvent.click(button);
  expect(append.mock.calls[1][0]).toMatchObject({
    view: 20,
    summary: 'a · v2 · asset2 · Bezug geprüft',
  });
});
it('S01 S03 Z03 · getrennte Szenarien und Beleglücken ohne Rechnung', async () => {
  const a = row('pay', 140, 'p', 'invoice');
  const b = row('pay', 30, 'p', 'invoice');
  if (!a.finance || !b.finance) throw new Error('Daten');
  a.finance.kind = 'payment';
  a.finance.assigned = '0';
  b.finance.scenario = 'Modell';
  const page = render(
    <WorkViews
      {...args}
      caseData={caseProps({ ...data, cases: [a, b] }, noop)}
    />,
  );
  expect(page.getByText('Zuordnung offen')).toBeTruthy();
  await chooseTransferValue(
    userEvent.setup(),
    page.getByLabelText('Szenario'),
    'Modell',
  );
  expect(page.queryByText('Zuordnung offen')).toBeNull();
  expect(page.getByText(/30 EUR/)).toBeTruthy();
  expect(a.finance.minor).toBe(140);
});

it('forgets a correction when the source version changes or correction permission is withdrawn', () => {
  const append = vi.fn();
  const original = row('id', 0, 'ref', 'invoice');
  const renderPanel = (cases: CaseRow[], config = c) => (
    <WorkViews
      {...args}
      view={18}
      c={config}
      caseData={caseProps({ profileId: 'p', cases }, append)}
    />
  );
  const page = render(renderPanel([original]));
  const open = () =>
    fireEvent.click(page.getByRole('button', { name: /drive · v[23]/ }));
  function edit(reason: string) {
    fireEvent.click(page.getByText('Zuordnung korrigieren'));
    fireEvent.change(page.getByRole('textbox', { name: 'Vorgang' }), {
      target: { value: 'neuer Vorgang' },
    });
    fireEvent.change(page.getByLabelText('Grund'), {
      target: { value: reason },
    });
  }
  open();
  edit('Erste Fassung');
  const changed = { ...original, version: 'v3' };
  page.rerender(renderPanel([changed]));
  expect(page.getByRole('alert')).toHaveTextContent(
    'Beleg nicht mehr verfügbar',
  );
  expect(page.queryByLabelText('Grund')).toBeNull();
  expect(page.queryByText('Zurück zur Auswahl')).toBeNull();
  open();
  edit('Zweite Fassung');
  page.rerender(renderPanel([changed], { ...c, allowRules: '0' }));
  expect(page.queryByLabelText('Grund')).toBeNull();
  page.rerender(renderPanel([changed]));
  fireEvent.click(page.getByText('Zuordnung korrigieren'));
  expect(page.getByLabelText('Grund')).toHaveValue('');
  expect(page.getByText('Korrektur vormerken')).toBeDisabled();
  expect(append).not.toHaveBeenCalled();
});

it('expires an open case and does not restore its details when refreshed access returns', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    vi.setSystemTime(new Date('2026-03-01T10:00:00Z'));
    const original = {
      ...row('id', 0, 'ref', 'invoice'),
      expires: Date.now() + 1000,
    };
    const renderPanel = (cases: CaseRow[]) => (
      <WorkViews
        {...args}
        view={18}
        caseData={caseProps({ profileId: 'p', cases }, noop)}
      />
    );
    const page = render(renderPanel([original]));
    fireEvent.click(page.getByRole('button', { name: /drive · v2/ }));
    expect(page.getByText(/Seite id/)).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(1001));
    expect(page.getByRole('alert')).toHaveTextContent('Kein Zugriff');
    expect(page.getByRole('alert')).toHaveFocus();
    expect(page.queryByText(/Seite id/)).toBeNull();
    page.rerender(renderPanel([{ ...original, expires: Date.now() + 1000 }]));
    expect(page.getByRole('button', { name: /drive · v2/ })).toBeVisible();
    expect(page.queryByText('Zurück zur Auswahl')).toBeNull();
    page.rerender(renderPanel([]));
    expect(page.queryByRole('button', { name: /drive · v2/ })).toBeNull();
    expect(page.queryByText('Beleg öffnen')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
