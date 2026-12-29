import { expect, it } from 'vitest';
import {
  advanceCursor,
  approvalDecision,
  businessDay,
  followUp,
  localInstants,
  nextRun,
  noticeDecision,
  validTask,
} from '../../server/providers/crm/office-fall-time.js';
import {
  balance,
  checklist,
  compare,
  correction,
  report,
  timeline,
  type Entry,
} from '../../server/providers/crm/office-fall-ledger.js';
import {
  briefing,
  correspondence,
  mailSteps,
  pendingCopies,
  refreshPlan,
  research,
  reservations,
  reviewKey,
  series,
  taskSuggestions,
} from '../../server/providers/crm/office-fall-process.js';
const zone = 'Europe/Berlin';
it('AK-06 · eigene Bitten, Zuständigkeit und gültige Frist', () => {
  const scope = {
    tenantId: 't',
    profileId: 'p',
    relationshipId: 'r',
    userId: 'u',
  };
  const mail = {
    ...scope,
    messageId: 'm',
    accountId: 'a',
    folderId: 'f',
    threadId: 't',
    party: 'p',
    text: 'Bitte anrufen! Bitte prüfen\n> Bitte ignorieren',
    revision: 1,
    automatic: false,
    readable: true,
    direction: 'in' as const,
  };
  const tasks = taskSuggestions(scope, mail, 'u', zone, ['u']);
  expect(tasks.map((t) => t.title)).toEqual(['Bitte anrufen', 'Bitte prüfen']);
  expect(
    taskSuggestions({ ...scope, userId: 'other' }, mail, 'u', zone, ['u']),
  ).toEqual([]);
  expect(taskSuggestions(scope, mail, 'u', zone, [])).toEqual([]);
  expect(
    validTask(
      { owner: 'u', due: '2027-02-29', time: '09:00', zone },
      '',
      false,
    ),
  ).toBe(false);
  expect(validTask({ owner: 'u', zone }, '', true)).toBe(true);
});
it('AK-07 · Kollision, keine Gäste', () => {
  const a = { id: 'a', day: '2027-01-03', time: '09:00', minutes: 60, zone };
  expect(reservations('r', 'c', [a, { ...a, id: 'b' }], [])).toMatchObject([
    { guests: [], status: 'tentative' },
    { issue: 'busy' },
  ]);
});
it('Timer · Lücke, Doppelstunde, Ausnahme, Ende, Revision', () => {
  expect(localInstants('2027-03-28', '02:30', zone)).toEqual([]);
  expect(localInstants('2027-10-31', '02:30', zone)).toEqual([
    '2027-10-31T00:30:00.000Z',
    '2027-10-31T01:30:00.000Z',
  ]);
  const s = {
    start: '2027-03-27',
    time: '02:30',
    zone,
    end: '2027-03-30',
    except: ['2027-03-29'],
    everyDays: 1,
    fold: 'stop' as const,
    gap: 'skip' as const,
  };
  const c = { id: 'r', revision: 3, at: '2027-03-27T01:30:00.000Z' };
  const now = Date.parse(c.at);
  expect(nextRun({ ...s, gap: 'stop' }, now)).toMatchObject({ issue: 'gap' });
  expect(advanceCursor(c, c, s, now)).toMatchObject({
    revision: 4,
    next: { at: '2027-03-30T00:30:00.000Z' },
  });
  expect(advanceCursor(c, { ...c, revision: 2 }, s, now)).toBeNull();
  expect(nextRun(s, Date.parse('2027-03-31'))).toBeNull();
});
it('E05 · Kanal, Mitternacht und gleiche Grenzen', () => {
  const n = {
    zone,
    from: '22:00',
    to: '07:00',
    channel: 'app',
    channels: ['app'],
    owner: 'u',
    event: 'task',
    events: ['task'],
  };
  const now = Date.parse('2027-01-01');
  expect(noticeDecision(n, now)).toBe('defer');
  expect(noticeDecision(n, now + 6 * 3600000)).toBe('deliver');
  expect(noticeDecision({ ...n, channel: 'email' }, now)).toBe('blocked');
  expect(noticeDecision({ ...n, to: n.from }, now)).toBe('blocked');
});
it('E08 · Schwelle, Eskalation, kein Eigenentscheid', () => {
  const r = {
    limit: '3,25',
    role: 'manager',
    person: 'p',
    delegate: 'd',
    escalateAt: 7,
  };
  const c = {
    value: '3.25',
    actor: 'a',
    agents: [],
    people: ['p', 'd'],
    roles: ['manager'],
    absent: [],
    blocked: false,
    now: 6,
  };
  expect(approvalDecision(r, c)?.person).toBe('p');
  expect(approvalDecision(r, { ...c, value: '3.24' })).toEqual({
    required: false,
  });
  expect(approvalDecision(r, { ...c, now: 7 })?.person).toBe('d');
  expect(approvalDecision(r, { ...c, value: '3,26' })?.person).toBe('p');
  expect(approvalDecision(r, { ...c, value: '3,249' })).toBeNull();
  const delegated = { ...r, delegation: { from: 8, until: 10 } };
  expect(approvalDecision(delegated, { ...c, now: 7 })).toBeNull();
  expect(approvalDecision(delegated, { ...c, now: 8 })?.person).toBe('d');
  expect(approvalDecision(delegated, { ...c, now: 10 })).toBeNull();
  expect(
    approvalDecision(delegated, { ...c, now: 8, people: ['p'] }),
  ).toBeNull();
  expect(
    approvalDecision(delegated, { ...c, value: '3.24', blocked: true }),
  ).toBeNull();
  for (const change of [
    { actor: 'p' },
    { agents: ['p'] },
    { roles: [] },
    { people: [] },
    { blocked: true },
  ])
    expect(approvalDecision(r, { ...c, ...change })).toBeNull();
});
it('T17 · Antwort und Geschäftstage', () => {
  expect(businessDay('2027-01-01', 1, ['2027-01-04'])).toBe('2027-01-05');
  const w = {
    customer: 'a',
    period: 'p',
    thread: 't',
    object: 'o',
    version: '1',
    cancelled: false,
    started: 1,
    due: 3,
  };
  const answer = { ...w, kind: 'answer', at: 2 };
  expect(followUp(w, [answer], 3)).toBe('answered');
  expect(followUp({ ...w, customer: 'b', period: 'q' }, [answer], 3)).toBe(
    'remind',
  );
  expect(followUp(w, [{ ...answer, kind: 'automatic' }], 3)).toBe('remind');
  expect(followUp({ ...w, cancelled: true }, [], 3)).toBe('stop');
});
it('T06 · Dublette und zweite Position', () => {
  const o = { order: 'a', line: '2', quantity: 24, unit: 't' },
    r = { ...o, id: 'i', quantity: 18 };
  expect(balance(o, [r, r]).open).toBe(6);
  expect(balance({ ...o, order: 'b' }, [r]).open).toBe(24);
  expect(() => balance(o, [{ ...r, unit: 'kg' }])).toThrow();
});
const filter = {
  profile: 'p',
  account: 'a',
  currency: 'EUR',
  unit: 'kg',
  priceBasis: 'net',
  scenario: 's',
  period: 'jan',
  from: '2027-01-01',
  cutoff: '2027-01-02',
};
const e: Entry = {
  ...filter,
  id: 'i',
  line: '1',
  day: filter.cutoff,
  version: 'v',
  reference: 'a',
  minor: 100,
  quantity: 3,
  truck: 't',
  kind: 'invoice',
  assigned: true,
};
it('T07 · Lkw, Artikel, Preisperioden und Gutschrift', () => {
  const r = report(filter, [
    e,
    e,
    { ...e, line: '2' },
    { ...e, id: 'b', truck: 'u' },
    { ...e, id: 'c', kind: 'credit', truck: 'v', minor: 40 },
    { ...e, period: 'feb', day: '2027-01-03' },
    { ...e, currency: 'USD' },
    { ...e, scenario: 'other' },
    { ...e, unit: 't' },
  ]);
  expect(r).toMatchObject({ deliveries: 2, total: 260, quantity: 9 });
  expect(() =>
    compare(r, report({ ...filter, currency: 'USD' }, [])),
  ).toThrow();
});
it('T18 · Null, fehlend, unbekannt und Vergleich', () => {
  const r = report(filter, [
    { ...e, minor: 0 },
    { ...e, id: 'b', reference: '' },
    { ...e, id: 'c', minor: null },
  ]);
  expect(JSON.parse(JSON.stringify(r)).rows).toMatchObject([
    { signed: 0 },
    { issue: 'missing' },
    { issue: 'unknown' },
  ]);
  expect(compare(r, report(filter, [])).difference).toBeNull();
  expect(compare(report(filter, [e]), report(filter, []))).toMatchObject({
    difference: 100,
    left: { filter, rows: [{ reference: 'a' }] },
  });
});
it('T11 · unbestätigte Zahlungen und Überlappung', () => {
  const r = report(filter, [
    e,
    { ...e, id: 'p', assigned: false, kind: 'payment' },
    { ...e, id: 'x', overlap: 'o' },
    { ...e, id: 'y', overlap: 'o' },
    { ...e, id: 'z', day: '2027-01-03' },
  ]);
  expect(r.total).toBe(100);
  expect(r.rows.map((x) => x.issue)).toEqual([
    null,
    'unassigned',
    'overlap',
    'overlap',
  ]);
});
it.each(['privat', 'betrieb', 'wartung'])(
  'T22 · %s, Original, Stichtag, Sperre und Nachforderung',
  (profile) => {
    const scope = {
      profile,
      user: 'u',
      purpose: 'case',
      now: 1,
      cutoff: filter.cutoff,
      sources: ['doc'],
      selected: ['1', '2', '3'],
    };
    const a = {
      profile,
      id: '1',
      purpose: 'case',
      readers: ['u'],
      expires: 2,
      revoked: false,
      day: filter.from,
      source: 'doc',
      section: 'S1',
      version: 'v1',
      subject: 'asset',
      type: 'A',
    };
    const b = { ...a, id: '2', type: 'B' },
      c = { ...a, id: '3', type: 'C' };
    for (const change of [
      { day: '2027-01-03' },
      { revoked: true },
      { readers: [] },
      { expires: 1 },
      { profile: 'x' },
      { purpose: 'x' },
      { source: 'x' },
    ]) {
      const r = timeline(scope, [a, b, b, { ...c, ...change }]);
      expect(r.gaps).toEqual(['3']);
      expect(checklist('asset', ['A', 'B', 'C'], r)).toMatchObject({
        count: 1,
        missing: ['C'],
      });
      expect(correction(r, '1', 'asset2', '')).toBeNull();
      expect(correction(r, '1', 'asset2', 'Hinweis')?.before.section).toBe(
        'S1',
      );
    }
    expect(
      checklist('asset', ['A', 'B', 'C'], timeline(scope, [a, b, c])).count,
    ).toBe(0);
  },
);
it('T10 · drei Ereignisse einer Kanzlei', () => {
  const a = { firm: 'f', message: '1', kind: 'automatic' as const, at: 1 };
  const r = correspondence([
    a,
    a,
    { ...a, message: '2', kind: 'paid-review', at: 2 },
    { ...a, message: '3', kind: 'funding-declined', at: 3 },
  ]);
  expect(r).toHaveLength(1);
  expect(r[0].history).toHaveLength(3);
  expect(r[0].status).toBe('funding-declined');
});
it('T12 · Abbruch, Phasen und Sperren', () => {
  const c = {
    phase: 'B' as const,
    sources: ['s'],
    excluded: [],
    limit: 3,
    finalIds: ['a', 'b'],
    processed: [],
    approved: true,
    stopped: false,
    privateProfile: false,
  };
  const a = {
    id: 'a',
    source: 's',
    location: 'l',
    consent: true,
    blocked: false,
    complete: true,
  };
  const rows = [
    a,
    a,
    { ...a, id: 'b', blocked: true },
    { ...a, id: 'c', complete: false },
  ];
  expect(research({ ...c, phase: 'A' }, rows)).toMatchObject({
    contacts: [],
    imports: [],
  });
  expect(research({ ...c, stopped: true }, rows)).toEqual({
    checkpoint: [a],
    contacts: [],
    imports: [],
  });
  expect(research(c, rows).imports).toEqual(['a']);
  expect(research({ ...c, processed: ['a'] }, rows).contacts).toEqual([]);
  expect(research({ ...c, privateProfile: true }, rows).imports).toEqual([]);
});
it('T09 · Versandstand und Fassung', () => {
  const rows = Array.from('abcde', (id) => ({
    id,
    version: 'v',
    sender: 's',
    recipient: id + '@example.invalid',
    attachments: ['v1'],
    body: 'text',
  }));
  const c = {
    target: 'mail' as const,
    sender: 's',
    testRecipient: 'test@example.invalid',
    selected: rows.map((r) => r.id),
    approved: rows.map(reviewKey),
    sent: ['a'],
    scheduled: [reviewKey(rows[1])],
  };
  expect(series(c, rows).map((x) => x.id)).toEqual(['c', 'd', 'e']);
  expect(series({ ...c, target: 'drive' }, rows)).toEqual([]);
  expect(
    series(c, [
      { ...rows[2], attachments: ['v2'] },
      { ...rows[3], recipient: 'x@example.invalid' },
    ]),
  ).toEqual([]);
});
it('T19 · externe Projektion vor Ausgabe', () => {
  const fields = (['filename', 'attachment', 'source', 'text'] as const).map(
    (kind) => ({ id: kind, kind, value: 'privat', external: false }),
  );
  const rows = [
      ...fields,
      { id: 'ok', kind: 'text' as const, value: 'ok', external: true },
    ],
    ids = rows.map((r) => r.id);
  expect(briefing(rows, ids, false, false)).toHaveLength(5);
  expect(briefing(rows, ids, true, false)).toBeNull();
  expect(briefing(rows, ids, true, true)).toEqual([
    { id: 'ok', kind: 'text', value: 'ok' },
  ]);
});
it('F01 F02 N14 S04 · nur offene Schritte', () => {
  const a = { id: 'doc', version: '1', target: 'archive' },
    b = { ...a, target: 'copy' };
  expect(pendingCopies([a, b, b], [a])).toEqual([b]);
  expect(refreshPlan('r', [a, { ...a, version: '2' }], [a])).toMatchObject([
    { version: '2' },
  ]);
  const steps = mailSteps('m', 'in', 'l', ['label', 'archive'], []);
  expect(
    mailSteps('m', 'in', 'l', ['label', 'archive'], [steps[0].key]),
  ).toEqual([steps[1]]);
});
it('T11 · späterer Vertrag und Zahlung ohne Nachweis bleiben außerhalb des Saldos', () => {
  const r = report(filter, [
    e,
    { ...e, kind: 'payment', id: 'p', reference: '' },
    { ...e, id: 'contract', kind: 'claim', day: '2027-01-03' },
  ]);
  expect(r.rows.map((x) => [x.id, x.issue])).toEqual([
    ['i', null],
    ['p', 'missing'],
  ]);
  expect(r.incomplete).toBe(true);
  expect(r.total).toBe(100);
  expect(r.filter.scenario).toBe(filter.scenario);
});
