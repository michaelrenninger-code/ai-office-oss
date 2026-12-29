// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  scheduleSample,
  scheduleIssue,
} from '../../server/providers/crm/office-schedule.js';
import {
  evaluateTrial,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { templates } from '../../client/pages/settings/office-templates.js';
import {
  begin,
  prepare,
  update,
} from '../../client/pages/settings/office-recipe.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
}));
const recipe = update(
  begin(templates[0].groups[0].entries[0]),
  'startKind',
  'Zeitplan',
);
const base = {
  ...recipe.values,
  date: '2027-01-11',
  time: '09:00',
  zone: 'Europe/Berlin',
};
it.each([
  ['Einmalig', '2027-01-11', '2027-01-12'],
  ['Täglich', '2027-01-17', '2027-01-10'],
  ['Werktags (Mo–Fr)', '2027-01-15', '2027-01-16'],
  ['Wöchentlich', '2027-01-18', '2027-01-19'],
  ['Monatlich', '2027-02-01', '2027-02-02'],
  ['Eigenes Intervall', '2027-01-13', '2027-01-14'],
])(
  'keeps %s after storing the recipe and evaluating permitted and excluded dates',
  (repeat, yes, no) => {
    const values = { ...base, repeat };
    const d = flowDefinition.parse(
      JSON.parse(
        JSON.stringify(
          prepare(
            {
              ...fresh('automation').definition,
              profileName: 'Test',
              profileId: randomUUID(),
            },
            { ...recipe, values },
          ),
        ),
      ),
    );
    expect(d.sourceSettings?.repeat).toBe(
      repeat.startsWith('Werktags') ? 'Werktags' : repeat,
    );
    const run = (day: string) =>
      evaluateTrial(
        d,
        trialInput.parse({
          profileId: d.profileId,
          revision: 1,
          flowId: randomUUID(),
          eventId: randomUUID(),
          trigger: d.event,
          source: 'Test',
          eventFacts: {
            attachment: false,
            localDay: day,
            weekday: 1,
            time: '09:00',
            before: '',
            after: '',
          },
        }),
        'test',
      );
    expect(run(yes).outputs[0]?.channel).toContain(
      yes + ' · 09:00 · Europe/Berlin',
    );
    expect(run(no).status).toBe('ignored');
  },
);
it('applies exceptions and inclusive limits to weekly and monthly schedules', () => {
  const weekly = {
    ...base,
    repeat: 'Wöchentlich',
    days: ['Mo', 'Fr'],
    except: '2027-01-11',
    count: '2',
  };
  expect(scheduleSample(weekly)?.day).toBe('2027-01-15');
  expect(scheduleSample(weekly, '2027-01-18')).toBeDefined();
  expect(scheduleSample(weekly, '2027-01-22')).toBeUndefined();
  expect(scheduleSample({ ...weekly, until: '2027-01-14' })).toBeUndefined();
  expect(
    scheduleSample(
      { ...base, repeat: 'Monatlich', month: 'Letzter Tag' },
      '2028-02-29',
    ),
  ).toBeDefined();
  expect(scheduleIssue({ ...weekly, days: [] })).toBe('days');
  expect(scheduleIssue({ ...weekly, zone: 'bad' })).toBe('zone');
  expect(scheduleIssue({ ...weekly, except: '2027-02-29' })).toBe('except');
});
it('handles daylight transitions without creating two events', () => {
  const gap = {
    ...base,
    repeat: 'Einmalig',
    date: '2027-03-28',
    time: '02:30',
  };
  expect(scheduleSample({ ...gap, dst: 'Auslassen' })).toBeUndefined();
  expect(scheduleSample({ ...gap, dst: 'Verschieben' })?.time).toBe('03:00');
  expect(scheduleSample({ ...gap, date: '2027-10-31' })?.instant).toBe(
    '2027-10-31T00:30:00.000Z',
  );
});

it('counts valid occurrences rather than skipped DST gaps towards the series limit', () => {
  const values = {
    ...base,
    date: '2027-03-28',
    time: '02:30',
    repeat: 'Täglich',
    count: '1',
  };
  expect(
    scheduleSample({ ...values, dst: 'Auslassen' }, '2027-03-28'),
  ).toBeUndefined();
  expect(
    scheduleSample({ ...values, dst: 'Auslassen' }, '2027-03-29')?.instant,
  ).toBe('2027-03-29T00:30:00.000Z');
  expect(
    scheduleSample({ ...values, dst: 'Auslassen' }, '2027-03-30'),
  ).toBeUndefined();
  expect(
    scheduleSample({ ...values, dst: 'Verschieben' }, '2027-03-28')?.instant,
  ).toBe('2027-03-28T01:00:00.000Z');
  expect(
    scheduleSample({ ...values, dst: 'Verschieben' }, '2027-03-29'),
  ).toBeUndefined();
});
