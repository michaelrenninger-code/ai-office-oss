import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { WorkViews } from '../../client/pages/settings/office-work-views.js';
import { workState } from '../../client/pages/settings/office-preview-config.js';
import { CalendarPicker } from '../../client/pages/settings/office-calendar.js';
import {
  QuietHours,
  ApprovalBoundary,
} from '../../client/pages/settings/office-previews.js';
import { report } from '../../server/providers/crm/office-fall-ledger.js';
const noop = vi.fn();
const c = {
  profile: 'p',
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
it('V13 · Wartung, Mengen und lesebeschränkte Belege ohne Wirkung', () => {
  const order = { order: 'service', line: 'A', quantity: 7, unit: 'h' };
  const filter = {
    profile: 'p',
    account: 'a',
    currency: 'CHF',
    unit: 'h',
    priceBasis: 'net',
    scenario: 's',
    period: 'jan',
    from: '2027-01-01',
    cutoff: '2027-01-02',
  };
  const caseView = {
    order,
    delivery: 'protokoll',
    receipts: [{ ...order, id: 's1', quantity: 4 }],
    openSource: noop,
    report: report(filter, [
      {
        ...filter,
        day: filter.cutoff,
        id: 'proof',
        reference: '',
        version: '1',
        line: 'a',
        minor: null,
        kind: 'invoice',
        quantity: 4,
        assigned: true,
      },
    ]),
  };
  const view = renderToStaticMarkup(
    <WorkViews {...args} caseView={caseView} />,
  );
  expect(view).toContain('3 h offen');
  expect(view).toContain('Kein Beleg');
  expect(
    renderToStaticMarkup(
      <WorkViews {...args} c={{ ...c, allowPrice: '0' }} caseView={caseView} />,
    ),
  ).not.toContain('CHF');
  expect(
    renderToStaticMarkup(
      <WorkViews
        {...args}
        c={{ ...c, profile: 'other' }}
        caseView={caseView}
      />,
    ),
  ).not.toContain('protokoll');
  expect(noop).not.toHaveBeenCalled();
});
it('V12 · Folgeaufgaben nur zum unveränderten Bericht', () => {
  const render = (note: string) =>
    renderToStaticMarkup(
      <WorkViews
        {...args}
        view={12}
        state={{ ...workState, report: 'abc', note }}
      />,
    );
  expect(render('abc')).toContain('Folgeaufgaben prüfen');
  expect(render('def')).not.toContain('Folgeaufgaben prüfen');
});
it('E05 E08 · ungültige Ortszeit, Grenze und Ruhezeit', () => {
  expect(
    renderToStaticMarkup(
      <CalendarPicker
        value='2027-03-28T02:30'
        clock
        change={noop}
        clearProbe={noop}
      />,
    ),
  ).toContain('Ortszeit fehlt');
  expect(
    renderToStaticMarkup(<QuietHours from='07:00' to='07:00' />),
  ).toContain('Beginn und Ende prüfen');
  expect(
    renderToStaticMarkup(<ApprovalBoundary limit='1e1' approver='x' />),
  ).toContain('role="alert"');
});
