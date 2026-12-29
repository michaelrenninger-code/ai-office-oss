import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  useCrmApi,
  useCrmQuery,
  useCrmScopeKey,
  useMore,
} from '../../client/components/crm/api.js';
import { useTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { FieldLabelProvider } from '../../client/components/crm/field-label-provider.js';

const auth = vi.hoisted(() => ({
  user: 'seller',
  listeners: new Set<() => void>(),
  request: vi.fn(),
}));
vi.mock('@nocobase/app-client', async (load) => ({
  ...(await load<object>()),
  useService: () => ({
    request: auth.request,
    getSession: async () => ({ data: { user: { id: auth.user } } }),
    useSession: {
      get: () => ({ data: { user: { id: auth.user } } }),
      subscribe(listener: () => void) {
        auth.listeners.add(listener);
        return () => {
          auth.listeners.delete(listener);
        };
      },
    },
  }),
  useApiClient: () => ({ request: auth.request }),
}));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({ i18n: { language: 'de' }, t: (key: string) => key }),
}));
const client = new QueryClient();
afterEach(() => {
  cleanup();
  client.clear();
  auth.user = 'seller';
  auth.request.mockReset();
});
type Deal = { name: string; amount?: string };
type Page = { data: Deal[]; meta: { page: number } };
const first: Deal = { name: 'Synthetischer Vorgang' };
const detailPath = 'opportunities/deal';
const historyPath = 'opportunities/deal/history';
const listPath = 'opportunities?page=1';
// The ordinary CRM uses a scoped Query key for lists, useCrmQuery for
// detail and metadata, and useMore for pages held in component state.
function OpenRecord() {
  const api = useCrmApi();
  const scope = useCrmScopeKey();
  const detail = useCrmQuery<Deal>(detailPath);
  const permissions = useCrmQuery<{ fields: string[] }>('workspace');
  const listing = useQuery({
    queryKey: [...scope, listPath],
    queryFn: () => api<Page>(listPath),
    enabled: Boolean(permissions.data),
  });
  const more = useMore(
    historyPath,
    detail.data ? { data: [detail.data], total: 3 } : undefined,
  );
  const [draft, setDraft] = useState<string>();
  if (detail.isError || permissions.isError)
    return (
      <button onClick={() => void detail.refetch()}>Zugriff neu prüfen</button>
    );
  if (!detail.data || !permissions.data) return <p>Wird geladen</p>;
  const amount = permissions.data.fields.includes('amount');
  return (
    <>
      <h1>{detail.data.name}</h1>
      {amount && <p>{detail.data.amount}</p>}
      <p>{listing.data?.data[0]?.amount}</p>
      {more.records.slice(1).map((row) => (
        <p key={row.amount ?? row.name}>{row.amount}</p>
      ))}
      <button onClick={() => void detail.refetch()}>
        Details aktualisieren
      </button>
      {more.hasMore && (
        <button onClick={() => void more.loadMore()}>Nächste Seite</button>
      )}
      {amount && (
        <button onClick={() => setDraft(detail.data?.amount ?? '')}>
          Betrag bearbeiten
        </button>
      )}
      {draft !== undefined && amount && (
        <input
          aria-label='Betragsentwurf'
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
    </>
  );
}
const checkAccess = () =>
  client.invalidateQueries({
    queryKey: ['crm', auth.user, 'accessRevision'],
  });
const open = (reactStrictMode = false) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/opportunities/deal']}>
        <FieldLabelProvider>
          <OpenRecord />
        </FieldLabelProvider>
      </MemoryRouter>
    </QueryClientProvider>,
    { reactStrictMode },
  );

it('keeps queries for the current grant through React effect replay', async () => {
  const scope = 'verified-scope';
  client.setQueryData(['crm', auth.user, 'accessRevision'], {
    revision: 'unchanged',
    scope,
  });
  const key = ['crm', auth.user, 'de', scope, detailPath];
  client.setQueryData(key, first);
  auth.request.mockImplementation(async ({ path }) => {
    if (path === 'workspace/accessRevision') return { data: 'unchanged' };
    if (path === 'workspace') return { data: { fields: ['name'] } };
    if (path === 'workspace/fieldLabels') return { data: {} };
    if (path === listPath) return { data: [first], meta: { page: 1 } };
    if (path === detailPath) return { data: first };
    throw new Error('Unexpected request: ' + path);
  });
  open(true);
  expect(client.getQueryData(key)).toEqual(first);
  await screen.findByRole('heading', { name: first.name });
  expect(auth.request).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: detailPath }),
  );
});

it('discards one revoked field from cached lists, paged history and an open draft in the same record view', async () => {
  let stamp = 'allowed';
  let canReadAmount = true;
  let delay = false;
  let finishDetail!: (value: { data: Deal }) => void;
  let finishPage!: (value: Page) => void;
  let detailSignal: AbortSignal | undefined;
  let pageSignal: AbortSignal | undefined;
  const lateDetail = new Promise<{ data: Deal }>((resolve) => {
    finishDetail = resolve;
  });
  const latePage = new Promise<Page>((resolve) => {
    finishPage = resolve;
  });
  const calls: string[] = [];
  auth.request.mockImplementation(async ({ path, signal }) => {
    calls.push(path);
    if (path === 'workspace/accessRevision') return { data: stamp };
    if (path === 'workspace')
      return {
        data: { fields: canReadAmount ? ['name', 'amount'] : ['name'] },
      };
    if (path === 'workspace/fieldLabels') return { data: {} };
    if (path === detailPath) {
      if (delay) {
        detailSignal = signal;
        return lateDetail;
      }
      return {
        data: canReadAmount
          ? { ...first, amount: 'Privater Betrag ' + stamp }
          : first,
      };
    }
    if (path === listPath)
      return {
        data: canReadAmount
          ? [{ ...first, amount: 'Gespeicherte Listensumme ' + stamp }]
          : [first],
        meta: { page: 1 },
      };
    if (path.startsWith(historyPath)) {
      if (delay) {
        pageSignal = signal;
        return latePage;
      }
      return {
        data: [{ ...first, amount: 'Betrag aus Seite zwei' }],
        meta: { page: 2 },
      };
    }
    throw new Error('Unexpected request: ' + path);
  });
  open();
  await screen.findByText('Privater Betrag allowed');
  await screen.findByText('Gespeicherte Listensumme allowed');
  fireEvent.click(screen.getByText('Betrag bearbeiten'));
  fireEvent.change(screen.getByRole('textbox', { name: 'Betragsentwurf' }), {
    target: { value: 'Ungespeicherter vertraulicher Betrag' },
  });
  // An unchanged access stamp does not close an editor.
  await act(checkAccess);
  expect(
    screen.getByDisplayValue('Ungespeicherter vertraulicher Betrag'),
  ).toBeTruthy();
  fireEvent.click(screen.getByText('Nächste Seite'));
  await screen.findByText('Betrag aus Seite zwei');
  delay = true;
  fireEvent.click(screen.getByText('Details aktualisieren'));
  fireEvent.click(screen.getByText('Nächste Seite'));
  await waitFor(() => {
    expect(detailSignal).toBeDefined();
    expect(pageSignal).toBeDefined();
  });

  canReadAmount = delay = false;
  stamp = 'without-amount';
  await act(checkAccess);
  await screen.findByRole('heading', { name: first.name });
  expect(screen.queryByText('Betrag bearbeiten')).toBeNull();
  expect(
    screen.queryByText(/Privater Betrag|Listensumme|aus Seite zwei/),
  ).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(detailSignal?.aborted).toBe(true);
  expect(pageSignal?.aborted).toBe(true);
  await act(async () => {
    finishDetail({ data: { ...first, amount: 'Verspäteter Detailbetrag' } });
    finishPage({
      data: [{ ...first, amount: 'Verspäteter Verlauf' }],
      meta: { page: 3 },
    });
  });
  expect(screen.queryByText(/Verspäteter/)).toBeNull();

  stamp = 'granted-again';
  canReadAmount = true;
  await act(checkAccess);
  await screen.findByText('Privater Betrag granted-again');
  await screen.findByText('Gespeicherte Listensumme granted-again');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(
    calls.filter((path) => path === detailPath).length,
  ).toBeGreaterThanOrEqual(4);
});

it('waits for new CRM data when the same grant stamp returns after a network error or account switch', async () => {
  let offline = false;
  let hold = false;
  let finish!: (value: { data: Deal }) => void;
  const recovered = new Promise<{ data: Deal }>((resolve) => {
    finish = resolve;
  });
  auth.request.mockImplementation(async ({ path }) => {
    if (path === 'workspace/accessRevision') {
      if (offline) throw new Error('Offline');
      return { data: 'same-stamp' };
    }
    if (path === 'workspace') return { data: { fields: ['name', 'amount'] } };
    if (path === 'workspace/fieldLabels') return { data: {} };
    if (path === detailPath) {
      if (hold) return recovered;
      return { data: { ...first, amount: 'Betrag für ' + auth.user } };
    }
    if (path === listPath) return { data: [], meta: { page: 1 } };
    throw new Error('Unexpected request: ' + path);
  });
  open();
  await screen.findByText('Betrag für seller');
  offline = true;
  await act(checkAccess);
  await screen.findByText('Zugriff neu prüfen');
  expect(screen.queryByText('Betrag für seller')).toBeNull();

  offline = false;
  hold = true;
  fireEvent.click(screen.getByText('Zugriff neu prüfen'));
  await screen.findByText('Wird geladen');
  expect(screen.queryByText('Betrag für seller')).toBeNull();
  hold = false;
  await act(async () => {
    auth.user = 'other';
    for (const listener of auth.listeners) listener();
  });
  await screen.findByText('Betrag für other');
  await act(async () =>
    finish({ data: { ...first, amount: 'Verspäteter vorheriger Account' } }),
  );
  expect(screen.queryByText(/seller|vorheriger Account/)).toBeNull();
});

function OpenTrial({ read }: { read: () => Promise<string> }) {
  const [result, setResult] = useState('');
  const [draft, setDraft] = useState('');
  const clear = useCallback(() => {
    setResult('');
    setDraft('');
  }, []);
  const access = useTrialAccess('same-profile', clear);
  async function load() {
    const started = access.current;
    const value = await read();
    if (started === access.current) setResult(value);
  }
  return (
    <>
      <button onClick={() => void load()}>Nachweis laden</button>
      <input
        aria-label='Nachweisentwurf'
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      {result && <p>{result}</p>}
    </>
  );
}

it('withdraws a trial result and draft on a grant revision without changing the open profile', async () => {
  let stamp = 'before';
  let finish!: (value: string) => void;
  const late = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const read = vi
    .fn<() => Promise<string>>()
    .mockResolvedValueOnce('Erster geschützter Nachweis')
    .mockReturnValueOnce(late);
  auth.request.mockImplementation(async ({ path }) => {
    if (path === 'workspace/accessRevision') return { data: stamp };
    if (path === 'workspace/fieldLabels') return { data: {} };
    throw new Error('Unexpected request: ' + path);
  });
  render(
    <QueryClientProvider client={client}>
      <FieldLabelProvider>
        <OpenTrial read={read} />
      </FieldLabelProvider>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(
      client.getQueryState(['crm', 'seller', 'accessRevision'])?.status,
    ).toBe('success'),
  );
  fireEvent.click(screen.getByText('Nachweis laden'));
  await screen.findByText('Erster geschützter Nachweis');
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Geschützter Entwurf' },
  });
  fireEvent.click(screen.getByText('Nachweis laden'));

  stamp = 'after';
  await act(checkAccess);
  await waitFor(() =>
    expect(screen.queryByText('Erster geschützter Nachweis')).toBeNull(),
  );
  expect(screen.queryByDisplayValue('Geschützter Entwurf')).toBeNull();
  await act(async () => finish('Verspäteter Nachweis'));
  expect(screen.queryByText('Verspäteter Nachweis')).toBeNull();
});
