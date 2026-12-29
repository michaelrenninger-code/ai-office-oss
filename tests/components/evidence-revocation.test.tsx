import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';
import { useEvidenceQuery } from '../../client/components/crm/api.js';

const { request, session } = vi.hoisted(() => ({
  request: vi.fn(),
  session: {
    subscribe: () => () => {},
    get: () => ({ data: { user: { id: 'seller' } } }),
  },
}));
vi.mock('@nocobase/app-client', async (load) => ({
  ...(await load<object>()),
  useService: () => ({ request, useSession: session }),
}));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({ i18n: { language: 'de' } }),
}));

it('drops open evidence on a grant change and ignores a late authorized response', async () => {
  const client = new QueryClient();
  let stamp = 'first';
  let reads = 0;
  let finish!: (value: { data: string }) => void;
  const late = new Promise<{ data: string }>((resolve) => {
    finish = resolve;
  });
  request.mockImplementation(async ({ path }) => {
    if (path === 'workspace/accessRevision') return { data: stamp };
    if (stamp !== 'first') throw Error('forbidden');
    return ++reads === 1 ? { data: 'private' } : late;
  });
  const hook = renderHook(
    () => useEvidenceQuery<string>('workspace/acquisition'),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  try {
    await waitFor(() => expect(hook.result.current.data).toBe('private'));
    void hook.result.current.refetch();
    await waitFor(() => expect(reads).toBe(2));
    stamp = 'second';
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ['crm', 'seller', 'accessRevision'],
      });
    });
    await waitFor(() => expect(hook.result.current.data).toBeUndefined());
    await act(async () => {
      finish({ data: 'stale' });
      await late;
    });
    await waitFor(() => expect(hook.result.current.isError).toBe(true));
    expect(hook.result.current.data).toBeUndefined();
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('hides data on access check failure and retries the check before reading again', async () => {
  const client = new QueryClient();
  let offline = false;
  request.mockImplementation(async ({ path }) => {
    if (path === 'workspace/accessRevision') {
      if (offline) throw Error('unavailable');
      return { data: 'revision' };
    }
    return { data: 'visible' };
  });
  const hook = renderHook(
    () => useEvidenceQuery<string>('workspace/fieldLabels'),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  try {
    await waitFor(() => expect(hook.result.current.data).toBe('visible'));
    offline = true;
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ['crm', 'seller', 'accessRevision'],
      });
    });
    await waitFor(() => expect(hook.result.current.isError).toBe(true));
    expect(hook.result.current.data).toBeUndefined();
    expect(hook.result.current.isPending).toBe(false);
    offline = false;
    await act(async () => {
      await hook.result.current.refetch();
    });
    await waitFor(() => expect(hook.result.current.data).toBe('visible'));
  } finally {
    hook.unmount();
    client.clear();
  }
});
