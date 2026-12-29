import { it, expect, vi } from 'vitest';
import {
  applyTask,
  visitTasks,
} from '../../server/providers/crm/office-fall-process.js';
import {
  deadline,
  changes,
} from '../../server/providers/crm/office-fall-time.js';
it('N10 · bestätigte offene Zusagen und erneute Prüfung durch B', async () => {
  const report = {
    id: 'visit',
    version: '1',
    subject: 'asset',
    confirmed: true,
    commitments: [
      { id: 'a', title: 'check', closed: false },
      { id: 'b', title: 'closed', closed: true },
    ],
  };
  expect(visitTasks({ ...report, confirmed: false }, ['a'])).toEqual([]);
  const tasks = visitTasks(report, ['a', 'b']);
  expect(tasks).toHaveLength(1);
  const { businessId, sourceVersion, ...source } = tasks[0];
  const effect = {
    tenantId: 't',
    profileId: 'p',
    relationshipId: 'r',
    userId: 'u',
    revision: 1,
    operation: 'task' as const,
    targetId: 'tasks',
    businessId,
    sourceVersion,
    ruleVersion: 'v',
    payload: {
      ...source,
      owner: 'o',
      kind: 'task',
      priority: 'high',
      day: '2027-01-03',
      time: '09:00',
      zone: 'Europe/Berlin',
      dueAt: '2027-01-03T08:00:00.000Z',
    },
  };
  const fresh = {
    effect,
    owners: ['o'],
    priorities: ['high'],
    kinds: ['task'],
    allowNoDate: false,
    access: {
      actor: true,
      profile: true,
      service: true,
      row: true,
      field: true,
      source: true,
      expiresAt: Date.now() + 60000,
    },
  };
  const apply = vi.fn(async () => 'receipt');
  const review = { confirmedBy: 'u', effect };
  expect(await applyTask(review, async () => fresh, apply)).toBe('receipt');
  for (const change of [
    { owners: [] },
    { effect: { ...effect, revision: 2 } },
    { access: { ...fresh.access, row: false } },
  ])
    expect(
      await applyTask(review, async () => ({ ...fresh, ...change }), apply),
    ).toBeUndefined();
  expect(apply).toHaveBeenCalledTimes(1);
});
it('N07 T17 · neue Regel zeigt betroffene Perioden ohne Umbuchung', () => {
  const started = Date.parse('2027-03-26T08:00:00Z');
  const w = {
    customer: 'a',
    period: 'jan',
    thread: 't',
    object: 'o',
    version: '1',
    cancelled: false,
    started,
    due: started + 86400000,
  };
  const rule = {
    version: '2',
    count: 1,
    unit: 'business' as const,
    zone: 'Europe/Berlin',
    holidays: ['2027-03-29'],
  };
  expect(deadline(started, rule)).toEqual(['2027-03-30T07:00:00.000Z']);
  expect(
    changes([w, { ...w, cancelled: true }, { ...w, version: '0' }], '1', rule),
  ).toEqual([{ ...w, options: deadline(started, rule), nextVersion: '2' }]);
  expect(w.version).toBe('1');
});
