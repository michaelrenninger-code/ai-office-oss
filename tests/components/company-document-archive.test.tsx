import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CompanyDocumentArchive } from '../../client/components/crm/company-document-archive.js';
import { DocumentProbe } from '../../client/pages/settings/office-document.js';
import type { Version } from '../../client/pages/settings/office-draft.js';

const { request, session } = vi.hoisted(() => ({
  request: vi.fn(),
  session: {
    subscribe: () => () => {},
    get: () => ({ data: { user: { id: 'archive-reader' } } }),
  },
}));
vi.mock('@nocobase/app-client', async (load) => ({
  ...(await load<object>()),
  useService: () => ({ request, useSession: session }),
}));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string) => key,
  }),
}));

const route = 'systemSettings/officeFlows/document';
const profileId = 'c0dd87e8-2104-43c0-9ba7-1cb7ba71f636';
const companyId = '4710747c-c753-4bd0-9da2-aa61ff455246';
const otherCompany = 'fb00ef1b-e364-4586-b4b2-b2311ef70919';
const otherProfile = '448a4f5c-bf88-4174-9c39-cda8ead20547';
const task = {
  entity: 'tasks' as const,
  id: '39bab191-8442-491e-8441-a82f1fb27380',
};
const documentRow = {
  category: 'Bestellung',
  number: 'A-123',
  at: '2026-12-27T15:20:00.000Z',
  digest: 'private-digest-value',
  pdf: 'private-PDF-bytes',
  items: [
    { position: '01', sku: 'ART-100', quantity: 2, cents: 1234 },
    { position: '02', sku: 'ART-200', quantity: 3 },
  ],
};
const report = { data: [documentRow] };
type ArchiveResponse = typeof report;
let client: QueryClient;
let readArchive: (params: URLSearchParams) => Promise<ArchiveResponse>;
let archiveCount: number | undefined;

beforeEach(() => {
  client = new QueryClient();
  readArchive = async () => report;
  archiveCount = undefined;
  request.mockReset().mockImplementation(({ path }: { path: string }) => {
    const [endpoint, search] = path.split('?');
    const params = new URLSearchParams(search);
    if (endpoint === 'workspace/accessRevision')
      return { data: 'archive-access' };
    if (endpoint === 'companies')
      return { data: [{ id: companyId, name: 'Synthetic depot' }] };
    if (endpoint === route) {
      return readArchive(params).then(({ data: rows }) => ({
        data: { rows, count: archiveCount ?? rows.length },
      }));
    }
    throw new Error('Unexpected request');
  });
});

afterEach(() => {
  client.clear();
  vi.restoreAllMocks();
});

function show(archiveLink?: { source: typeof task; profileName: string }) {
  const view = (profile = profileId, company = companyId) => (
    <QueryClientProvider client={client}>
      <CompanyDocumentArchive
        profileId={profile}
        companyId={company}
        {...archiveLink}
      />
    </QueryClientProvider>
  );
  const rendered = render(view());
  return {
    ...rendered,
    select: (profile: string, company: string) =>
      rendered.rerender(view(profile, company)),
  };
}

function reads() {
  return request.mock.calls
    .map(([call]: [{ path: string }]) => call.path)
    .filter((path) => path.startsWith(`${route}?`))
    .map((path) => Object.fromEntries(new URLSearchParams(path.split('?')[1])));
}

const archiveTrigger = () =>
  screen.getByRole('button', { name: 'Local document test archive' });
const documentTrigger = () =>
  screen.findByRole('button', { name: 'Order A-123' });

it('loads only on opening and shows amounts only on lines with visible cents', async () => {
  const user = userEvent.setup();
  const { container } = show();
  expect(request).not.toHaveBeenCalled();
  await user.click(archiveTrigger());
  await user.click(await documentTrigger());
  expect(reads()).toEqual([{ profileId, companyId, page: '1' }]);
  expect(screen.getByText('ART-100')).toBeVisible();
  expect(screen.getByText('ART-200')).toBeVisible();
  expect(screen.getByText('€12.34')).toBeVisible();
  expect(screen.getByText('Hidden')).toBeVisible();
  expect(container.innerHTML).not.toContain(documentRow.digest);
  expect(container.innerHTML).not.toContain(documentRow.pdf);
});

it('keeps independently typed documents with the same reference distinct', async () => {
  const user = userEvent.setup();
  readArchive = async () => ({
    data: [
      documentRow,
      {
        ...documentRow,
        category: 'Rechnung',
        items: [{ ...documentRow.items[0], sku: 'INVOICE-LINE' }],
      },
    ],
  });
  show();
  await user.click(archiveTrigger());
  const order = await documentTrigger();
  const invoice = screen.getByRole('button', { name: 'Invoice A-123' });
  await user.click(invoice);
  expect(invoice).toHaveAttribute('aria-expanded', 'true');
  expect(order).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('INVOICE-LINE')).toBeVisible();
  expect(screen.queryByText('ART-100')).toBeNull();
  await user.type(screen.getByRole('searchbox'), 'Invoice{Enter}');
  await waitFor(() => expect(reads().at(-1)?.search).toBe('Rechnung'));
});

it('reads the exact linked task only after opening and discards its document on withdrawal', async () => {
  const user = userEvent.setup();
  show({ source: task, profileName: 'Logistics' });
  const trigger = screen.getByRole('button', {
    name: 'Local document test archive · Logistics',
  });
  expect(request).not.toHaveBeenCalled();
  await user.click(trigger);
  await user.click(await documentTrigger());
  expect(screen.getByText('ART-100')).toBeVisible();
  expect(reads()).toEqual([
    { profileId, companyId, entity: task.entity, id: task.id, page: '1' },
  ]);
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      path: `${route}?profileId=${profileId}&companyId=${companyId}&entity=tasks&id=${task.id}&page=1`,
    }),
  );
  fireEvent(
    window,
    new CustomEvent('office-r14-access-change', { detail: profileId }),
  );
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(trigger).toHaveFocus();
  expect(screen.queryByText('ART-100')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Order A-123' })).toBeNull();
  expect(reads()).toHaveLength(1);
});

it('shows a private access failure without archive data', async () => {
  const user = userEvent.setup();
  readArchive = async () => {
    throw new Error('private access refusal');
  };
  show();
  await user.click(archiveTrigger());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The test archive is unavailable.',
  );
  expect(screen.queryByText('private access refusal')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Order A-123' })).toBeNull();
});

it('hides the previous results while rechecking on focus and applies price withdrawal', async () => {
  const user = userEvent.setup();
  let finish!: (response: ArchiveResponse) => void;
  show();
  await user.click(archiveTrigger());
  await user.click(await documentTrigger());
  expect(screen.getByText('€12.34')).toBeVisible();
  readArchive = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  fireEvent.focus(window);
  await waitFor(() => expect(reads()).toHaveLength(2));
  expect(screen.queryByText('€12.34')).toBeNull();
  await act(async () =>
    finish({
      data: [
        {
          ...documentRow,
          items: documentRow.items.map(({ position, sku, quantity }) => ({
            position,
            sku,
            quantity,
          })),
        },
      ],
    }),
  );
  expect(await documentTrigger()).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getAllByText('Hidden')).toHaveLength(2);
  expect(screen.queryByText('€12.34')).toBeNull();
});

it('keeps focus on refresh and does not reopen a document removed by a fresh read', async () => {
  const user = userEvent.setup();
  show();
  await user.tab();
  expect(archiveTrigger()).toHaveFocus();
  await user.keyboard('{Enter}');
  await documentTrigger();
  const refresh = screen.getByRole('button', { name: 'Refresh test archive' });
  await user.tab();
  expect(refresh).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('searchbox')).toHaveFocus();
  await user.tab();
  expect(
    screen.getByRole('button', { name: 'Search', exact: true }),
  ).toHaveFocus();
  await user.tab();
  expect(await documentTrigger()).toHaveFocus();
  await user.keyboard(' ');
  expect(screen.getByText('ART-100')).toBeVisible();

  readArchive = async () => ({ data: [] });
  await user.click(refresh);
  expect(
    await screen.findByText('This company has no test documents yet.'),
  ).toBeVisible();
  expect(refresh).toHaveFocus();

  readArchive = async () => report;
  await user.keyboard('{Enter}');
  expect(await documentTrigger()).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('ART-100')).toBeNull();
});

it.each(['profile withdrawal', 'document hidden'])(
  'closes on %s and discards a late refresh response',
  async (trigger) => {
    const user = userEvent.setup();
    let finish!: (response: ArchiveResponse) => void;
    show();
    await user.click(archiveTrigger());
    await documentTrigger();
    readArchive = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await user.click(
      screen.getByRole('button', { name: 'Refresh test archive' }),
    );
    await waitFor(() => expect(reads()).toHaveLength(2));
    if (trigger === 'profile withdrawal') {
      fireEvent(
        window,
        new CustomEvent('office-r14-access-change', { detail: profileId }),
      );
    } else {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
      hidden.mockReturnValue(false);
      fireEvent(document, new Event('visibilitychange'));
    }
    expect(archiveTrigger()).toHaveAttribute('aria-expanded', 'false');
    await act(async () => finish(report));
    expect(screen.queryByRole('button', { name: 'Order A-123' })).toBeNull();
    readArchive = async () => ({ data: [] });
    await user.click(archiveTrigger());
    expect(
      await screen.findByText('This company has no test documents yet.'),
    ).toBeVisible();
  },
);

it.each([
  [otherProfile, companyId],
  [profileId, otherCompany],
])('starts closed with fresh identities %s / %s', async (profile, company) => {
  const user = userEvent.setup();
  const view = show();
  await user.click(archiveTrigger());
  await documentTrigger();
  view.select(profile, company);
  expect(archiveTrigger()).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('button', { name: 'Order A-123' })).toBeNull();
  expect(reads()).toHaveLength(1);
  readArchive = async () => ({ data: [] });
  await user.click(archiveTrigger());
  expect(
    await screen.findByText('This company has no test documents yet.'),
  ).toBeVisible();
  expect(reads().at(-1)).toEqual({
    profileId: profile,
    companyId: company,
    page: '1',
  });
});

it('pages and searches by reference without carrying a selection into a different profile', async () => {
  const user = userEvent.setup();
  const view = show();
  const nextRow = {
    ...documentRow,
    number: 'A-124',
    items: [{ ...documentRow.items[0], sku: 'NEXT-LINE' }],
  };
  archiveCount = 11;
  readArchive = async (params) => ({
    data: [
      params.get('page') === '2' || params.get('search') === 'A-124'
        ? nextRow
        : documentRow,
    ],
  });
  await user.click(archiveTrigger());
  await user.click(await documentTrigger());
  await user.click(screen.getByRole('button', { name: 'Next', exact: true }));
  const next = await screen.findByRole('button', { name: 'Order A-124' });
  expect(next).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('NEXT-LINE')).toBeVisible();
  expect(screen.queryByText('ART-100')).toBeNull();
  expect(reads().at(-1)).toEqual({ profileId, companyId, page: '2' });

  archiveCount = 1;
  await user.type(screen.getByRole('searchbox'), 'A-124{Enter}');
  await waitFor(() =>
    expect(reads().at(-1)).toEqual({
      profileId,
      companyId,
      page: '1',
      search: 'A-124',
    }),
  );
  expect(
    await screen.findByRole('button', { name: 'Order A-124' }),
  ).toBeVisible();
  view.select(otherProfile, companyId);
  expect(screen.queryByText('NEXT-LINE')).toBeNull();
  await user.click(archiveTrigger());
  await documentTrigger();
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(reads().at(-1)).toEqual({
    profileId: otherProfile,
    companyId,
    page: '1',
  });
});

it('clears the settings reader and ignores an archive response after profile withdrawal', async () => {
  const user = userEvent.setup();
  const version: Version = {
    flowId: task.id,
    revision: 1,
    definition: {
      profileId,
      profileName: 'Logistics',
      kind: 'workflow',
      name: 'Synthetic document trial',
      goals: ['O3'],
      start: 'manual',
      event: '',
      instructions: '',
      mapping: [],
    },
  };
  let finish!: (response: ArchiveResponse) => void;
  readArchive = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  render(
    <QueryClientProvider client={client}>
      <DocumentProbe version={version} />
    </QueryClientProvider>,
  );
  const probe = screen.getByRole('button', { name: /PDF-Anhang prüfen/u });
  await user.click(probe);
  await user.click(screen.getByRole('combobox', { name: 'CRM-Firma' }));
  await user.click(
    await screen.findByRole('option', { name: 'Synthetic depot' }),
  );
  await user.click(screen.getByRole('button', { name: 'Testarchiv anzeigen' }));
  await waitFor(() => expect(reads()).toHaveLength(1));
  fireEvent(
    window,
    new CustomEvent('office-r14-access-change', { detail: profileId }),
  );
  await act(async () => finish(report));
  expect(probe).toHaveFocus();
  expect(probe).toHaveAttribute('aria-expanded', 'false');
  expect(
    screen.queryByRole('button', { name: 'Order A-123' }),
  ).not.toBeInTheDocument();
  await user.click(probe);
  expect(
    screen.getByRole('button', { name: 'Testarchiv anzeigen' }),
  ).toBeDisabled();
});
