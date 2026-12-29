import { it, expect } from 'vitest';
import {
  casePriorities,
  resolveCaseDestination,
} from '../../client/pages/profile-preview/case-priorities.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
const clock = new Date(2026, 7, 10, 12).getTime();
function row(id: string, patch: Partial<CaseRow> = {}): CaseRow {
  return {
    id,
    profile: 'p',
    day: '2026-07-01',
    purpose: 'contract',
    subject: 'Renewal',
    account: 'Box',
    source: 'form',
    section: 'Notice',
    type: 'letter',
    version: '1',
    expires: clock + 1,
    required: [],
    hint: undefined,
    position: undefined,
    finance: undefined,
    binding: { catalog: 'c', destination: 'd', views: [9] },
    deadline: { id: 'D', day: '2026-08-08', state: 'open' },
    ...patch,
  };
}
it('V05 selects across case groups only after checking profile, view, purpose, current evidence and expiry', () => {
  const rows = [
    row('a'),
    row('b', {
      purpose: 'review',
      deadline: { id: 'D', day: '2026-08-10', state: 'open' },
    }),
    row('c', { account: 'Other', required: ['receipt'] }),
    row('duplicate', {
      account: 'Other',
      deadline: { id: 'D', day: '2026-08-11', state: 'open' },
    }),
    row('closed', {
      subject: 'Done',
      deadline: { id: 'D', day: '2026-08-01', state: 'done' },
    }),
    row('expired', { expires: clock }),
    row('foreign', { profile: 'p2' }),
    row('unbound', { binding: undefined }),
  ];
  const result = casePriorities(rows, 'p', clock);
  expect(result.items.map((x) => x.status)).toEqual([
    'review',
    'overdue',
    'today',
    'missing',
  ]);
  expect(result.items[0]).toMatchObject({ urgent: true, due: undefined });
  expect(result.items[3].label).toBe('receipt');
  expect(
    result.items.map(
      (item) =>
        result.groups.get(result.destinations.get(item.key)!.group)?.[0].id,
    ),
  ).toEqual(['c', 'a', 'b', 'c']);
  expect(casePriorities(rows.toReversed(), 'p', clock).items).toEqual(
    result.items,
  );
  expect(casePriorities(rows, 'p', clock + 1).items).toEqual([]);
});

it('V05 refuses a same-name replacement and still admits the same sources after a new addition', () => {
  const original = row('original', { source: 'original-archive-object' });
  const result = casePriorities([original], 'p', clock);
  const destination = result.destinations.get(result.items[0].key)!;
  const check = (entries: CaseRow[]) =>
    resolveCaseDestination(
      casePriorities(entries, 'p', clock).groups,
      destination,
    );
  expect(check([original])).toBe(destination.group);
  expect(check([original, row('additional')])).toBe(destination.group);
  expect(
    check([row('replacement', { source: original.source })]),
  ).toBeUndefined();
  expect(check([{ ...original, source: 'different-archive-object' }])).toBe(
    undefined,
  );
  expect(check([original, original])).toBeUndefined();
  const renamed = { ...original, subject: 'Renamed' };
  expect(check([renamed])).toBe(
    JSON.stringify([original.account, renamed.subject, original.purpose]),
  );
  expect(check([original, renamed])).toBeUndefined();
  expect(check([{ ...renamed, account: 'Other' }])).toBeUndefined();
  expect(check([{ ...renamed, purpose: 'Other' }])).toBeUndefined();
  expect(
    check([
      {
        ...renamed,
        binding: { ...original.binding!, destination: 'other' },
      },
    ]),
  ).toBeUndefined();
});
