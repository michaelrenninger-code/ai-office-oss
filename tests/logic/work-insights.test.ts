import { expect, it } from 'vitest';
import {
  eventReason,
  workCounts,
  ruleFor,
  fits,
} from '../../server/providers/crm/work-insights.js';
import type { TimelineEvent } from '../../server/providers/crm/acquisition-timeline.js';
it('counts open priorities and revisits independently and respects field grants', () => {
  const rows = [
    { status: 'open', priority: 'p1', followUp: 'revisit' },
    { status: 'completed', priority: 'p1' },
  ];
  expect(Object.fromEntries(workCounts('tasks', rows))).toEqual({
    workOpen: 1,
    workUrgent: 1,
    workRevisit: 1,
    workDone: 1,
    workCancelled: 0,
  });
  expect(
    workCounts('tasks', rows, (key) => key === 'status').has('workUrgent'),
  ).toBe(false);
  expect(ruleFor('approvals', 'workOpen')).toBeUndefined();
  expect(ruleFor('leads', 'constructor')).toBeUndefined();
  expect(
    fits({ stage: 'qualification' }, ruleFor('opportunities', 'workAssess')!),
  ).toBe(true);
  expect(fits({ stage: 'lost' }, ruleFor('opportunities', 'workAssess')!)).toBe(
    false,
  );
});
it('requires personal inbound evidence and prioritizes conflicting signals', () => {
  const e = {
    kind: 'EIN',
    proof: 'ORIGINAL',
    people: [{ role: 'VON' }],
    labels: ['|REPLY|INTEREST|'],
  } as TimelineEvent;
  expect(eventReason(e)).toBe('eventInterest');
  expect(eventReason({ ...e, people: [] })).toBe('eventIn');
  expect(eventReason({ ...e, labels: ['|INTEREST|DECLINE|'] })).toBe(
    'eventStop',
  );
  expect(eventReason({ ...e, kind: 'AUS' })).toBe('eventOut');
  expect(eventReason({ ...e, labels: ['Rückläufer'] })).toBe('eventBounce');
});
