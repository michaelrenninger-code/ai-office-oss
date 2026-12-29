import { expect, it, vi } from 'vitest';
import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  preferenceReview,
  requirePreferenceReview,
} from '../../server/providers/crm/office-preference-review.js';
import { inspectPreferenceImpact } from '../../server/providers/crm/office-preference-impact.js';

vi.mock('../../server/providers/crm/office-preference-impact.js', () => ({
  inspectPreferenceImpact: vi.fn(),
}));

it('binds confirmation to the visible cases, owner, coverage and exact preference', async () => {
  const q = {} as QueryAdapter;
  const user = { id: 'me' } as Actor;
  const profile = 'office.r14.07e3029f-ac9f-49e1-8114-a16d06f13942.';
  const key = profile + '5.0';
  expect(
    await preferenceReview(q, user, 'office.r14.personal'),
  ).toBeUndefined();
  expect(await preferenceReview(q, user, profile + '4.1')).toBeUndefined();
  expect(inspectPreferenceImpact).not.toHaveBeenCalled();
  const items = [{ id: 'one', title: 'Open case' }];
  const simulate = vi.mocked(inspectPreferenceImpact);
  simulate.mockResolvedValue({ coverage: 'partial', items });
  const original = await preferenceReview(q, user, key);
  expect(original?.items).toEqual(items);
  expect(() => requirePreferenceReview(original)).toThrow();
  expect(() =>
    requirePreferenceReview(original, original!.stamp),
  ).not.toThrow();
  for (const later of [
    await preferenceReview(q, { ...user, id: 'other' }, key),
    await preferenceReview(q, user, profile + '7.1'),
    ...(await Promise.all(
      [[], [...items, { id: 'two', title: 'Review' }], items].map((group) => {
        simulate.mockResolvedValueOnce({ coverage: 'complete', items: group });
        return preferenceReview(q, user, key);
      }),
    )),
  ])
    expect(() => requirePreferenceReview(later, original!.stamp)).toThrow();
});
