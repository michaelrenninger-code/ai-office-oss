import { act, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { useProfileStart } from '../../client/pages/profile-preview/use-profile-start.js';

const session = vi.hoisted(() => ({ user: 'one' }));
vi.mock('../../client/components/crm/api.js', () => ({
  useLiveSessionUserId: () => session.user,
}));

it('isolates the preferred area and gives direct links and private restrictions priority', () => {
  const { result, rerender } = renderHook(
    ({
      id,
      requested,
      personalOnly,
    }: {
      id: string;
      requested: string | null;
      personalOnly: boolean;
    }) => useProfileStart({ id, personalOnly }, requested),
    {
      initialProps: {
        id: 'a',
        requested: 'acquisition' as string | null,
        personalOnly: false,
      },
      wrapper: MemoryRouter,
    },
  );
  act(() => result.current.toggle());
  const home = { id: 'a', requested: null, personalOnly: false };
  rerender(home);
  expect(result.current.section).toBe('acquisition');
  rerender({ ...home, requested: 'calendar' });
  expect(result.current.section).toBe('calendar');
  for (const props of [
    { ...home, id: 'b' },
    { ...home, personalOnly: true },
    { ...home, requested: 'unlisted' },
  ]) {
    rerender(props);
    expect(result.current.section).toBe('tasks');
  }
  session.user = 'two';
  rerender(home);
  expect(result.current.section).toBe('tasks');
  session.user = 'one';
  rerender(home);
  expect(result.current.active).toBe(true);
  act(() => result.current.toggle());
  expect(result.current.section).toBe('tasks');
});

it('stays usable when storage is denied', () => {
  const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw Error('disabled');
  });
  try {
    const { result } = renderHook(
      () => useProfileStart({ id: 'c' }, 'calendar'),
      { wrapper: MemoryRouter },
    );
    expect(result.current.failed).toBe(true);
    expect(result.current.section).toBe('calendar');
  } finally {
    spy.mockRestore();
  }
});
