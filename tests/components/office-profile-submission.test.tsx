import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useOfficeProfile } from '../../client/pages/settings/use-office-profile.js';

const mock = vi.hoisted(() => ({
  user: 'alice',
  revision: 4,
  request: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ text: (key: string) => key }),
  useSessionUserId: () => mock.user,
  useCrmApi: () => mock.request,
  useCrmQuery: () => ({
    data: { profileId: 'a', revision: mock.revision, model: { tables: [] } },
    refetch: mock.refetch,
  }),
}));
afterEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  mock.user = 'alice';
  mock.revision = 4;
});

it('serializes profile saves and reuses only the reviewed snapshot across lost responses and user switches', async () => {
  const failed = Promise.withResolvers<never>();
  mock.request
    .mockReturnValueOnce(failed.promise)
    .mockResolvedValueOnce({ data: { revision: 5 } });
  const change = { action: 'schema', tables: [{ name: 'Private name' }] };
  const view = renderHook(() => useOfficeProfile('a'));
  let saving: Promise<boolean>;
  await act(async () => {
    saving = view.result.current.save(change);
    expect(await view.result.current.save(change)).toBe(false);
  });
  expect(mock.request).toHaveBeenCalledTimes(1);
  expect(view.result.current.busy).toBe(true);
  await act(async () => {
    failed.reject(new Error('offline'));
    expect(await saving).toBe(false);
  });
  expect(view.result.current.error).toBe('profileSaveUnknown');
  expect(mock.refetch).not.toHaveBeenCalled();
  expect(JSON.stringify(sessionStorage)).not.toContain('Private name');
  mock.user = 'bob';
  view.rerender();
  expect(view.result.current.error).toBe('');
  mock.user = 'alice';
  view.rerender();
  expect(view.result.current.error).toBe('profileSaveUnknown');
  await act(async () => {
    expect(await view.result.current.save({ ...change, tables: [] })).toBe(
      false,
    );
  });
  expect(mock.request).toHaveBeenCalledTimes(1);
  await act(async () => {
    expect(await view.result.current.save(change)).toBe(true);
  });
  const [first, retry] = mock.request.mock.calls;
  expect(first[3]).toMatch(/^\d{13}\./);
  expect(first[4]).toBeInstanceOf(AbortSignal);
  expect(first.slice(0, 4)).toEqual(retry.slice(0, 4));
  expect(mock.refetch).toHaveBeenCalledOnce();
  expect(view.result.current.error).toBe('');
  mock.revision = 5;
  view.rerender();
  expect(await view.result.current.save(change, 4)).toBe(false);
  expect(mock.request).toHaveBeenCalledTimes(2);
});
