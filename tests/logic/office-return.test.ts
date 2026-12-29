import { expect, it } from 'vitest';
import {
  assessReturn,
  returnKey,
  type ReturnEvent,
} from '../../server/providers/crm/office-return.js';
const source = {
  office: 'O1',
  account: 'Inbox',
  campaign: 'Winter',
  company: '007',
  site: 'Nord',
  contact: 'K1',
  tracking: 'T1',
  original: 'M01',
};
const event: ReturnEvent = {
  source,
  mail: 'M2',
  day: '2027-01-08',
  exact: true,
  evidence: 'Ab 08.01. wieder da',
  personalReply: false,
  checks: {
    company: 'clear',
    contact: 'clear',
    campaign: 'clear',
    other: 'clear',
  },
};
const access = { read: true, followUp: true, unique: true };
const rule = { goal: 'Technische Frage', holidays: [], delay: 1 };
const task = {
  key: returnKey(source),
  mail: event.mail,
  id: 'A1',
  manual: false,
  due: '2027-01-11',
  goal: rule.goal,
  evidence: event.evidence,
};
const run = (change: Partial<ReturnEvent> = {}) =>
  assessReturn(source, rule, { ...event, ...change }, access, [task]);
it.each(['Technische Frage', 'Vorstellungstermin'])(
  'KA-01 Berlin · %s',
  (goal) => {
    for (const [holidays, due] of [
      [[], '2027-01-11'],
      [['2027-01-11'], '2027-01-12'],
    ] as const)
      expect(
        assessReturn(
          source,
          { ...rule, goal, holidays: [...holidays] },
          event,
          access,
        ),
      ).toMatchObject({ goal, due });
    expect(run({ day: '2027-03-26' })).toHaveProperty('due', '2027-03-29');
    expect(run({ day: '2027-12-31' })).toHaveProperty('due', '2028-01-03');
  },
);
it('KA-02 Unklarheit ohne Fälligkeit oder Entwurf', () => {
  for (const r of [
    run({ day: '2027-02-29' }),
    run({ exact: false, evidence: 'frühestens nächste Woche' }),
    run({ evidence: '' }),
    run({ mail: '' }),
    run({ personalReply: null }),
  ]) {
    expect(r.state).toBe('review');
    expect(r).not.toHaveProperty('due');
    expect(r).not.toHaveProperty('goal');
  }
});
it('KA-03 Sperren und neue Antwort ersetzen den Vorschlag', () => {
  for (const field of Object.keys(event.checks)) {
    expect(
      run({ checks: { ...event.checks, [field]: 'blocked' } }),
    ).toMatchObject({ state: 'blocked', task: 'A1' });
    expect(run({ checks: { ...event.checks, [field]: 'unknown' } }).state).toBe(
      'review',
    );
  }
  expect(run({ personalReply: true })).toMatchObject({
    state: 'answered',
    task: 'A1',
  });
});
it('KA-04 wiederaufnehmen und manuelle Änderung schützen', async () => {
  const results = await Promise.all(
    [1, 2].map(async () => assessReturn(source, rule, event, access)),
  );
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({ action: 'create', key: task.key });
  expect(run()).toMatchObject({ action: 'keep', task: 'A1' });
  expect(run({ day: '2027-01-11' })).toMatchObject({
    action: 'revise',
    due: '2027-01-12',
    task: 'A1',
  });
  expect(
    assessReturn(source, rule, event, access, [{ ...task, manual: true }])
      .state,
  ).toBe('review');
  expect(assessReturn(source, rule, event, access, [task, task]).state).toBe(
    'review',
  );
});
it('KA-05 gleicher Empfänger, getrennte Aussendungen und Rechte', () => {
  for (const field of Object.keys(source)) {
    const other = { ...source, [field]: 'other' };
    expect(assessReturn(other, rule, event, access, [task])).toEqual({
      state: 'review',
      reason: 'Original, Person oder Werk nicht eindeutig',
    });
    expect(
      assessReturn(other, rule, { ...event, source: other }, access, [task]),
    ).toMatchObject({ action: 'create', task: undefined });
  }
  for (const field of Object.keys(access))
    expect(
      assessReturn(source, rule, event, { ...access, [field]: false }, [task])
        .state,
    ).toBe('review');
});
it('KA-06 Zielwechsel ohne Besuch oder Termin', () => {
  const r = assessReturn(
    source,
    { ...rule, goal: 'Vorstellungstermin' },
    event,
    access,
    [task],
  );
  expect(r).toMatchObject({
    goal: 'Vorstellungstermin',
    action: 'revise',
    task: 'A1',
    due: task.due,
  });
  expect(r).not.toHaveProperty('appointment');
  expect(r).not.toHaveProperty('visit');
});
