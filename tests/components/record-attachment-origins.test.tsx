import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { RecordDrawerContext } from '../../client/components/crm/record-drawer.js';
import { RecordAttachments } from '../../client/pages/crm-detail.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';

const state = vi.hoisted(() => ({
  api: vi.fn(),
  open: vi.fn(),
  readable: true,
}));

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<typeof import('../../client/components/crm/api.js')>()),
  useCrmApi: () => state.api,
  useRefresh: () => () => Promise.resolve(),
  useCrmText: () => ({
    language: 'en-US',
    text: (key: string, values?: { name?: string }) =>
      values?.name ? `${key} ${values.name}` : key,
  }),
  useCrmQuery: (path: string) => ({
    data:
      state.readable && path === 'attachments?ids=shared-file'
        ? [
            {
              id: 'shared-file',
              filename: 'packing.pdf',
              createdAt: '2026-10-10T12:00:00Z',
              mimeType: 'application/pdf',
              size: 1024,
              url: '/api/attachments/shared-file',
            },
          ]
        : [],
  }),
  useMetadata: () => ({ data: { settings: { timeZone: 'UTC' } } }),
}));
vi.mock('../../client/components/crm/comment-uploads.js', () => ({
  useCommentFileList: () => [{ fileId: 'shared-file' }],
}));
vi.mock('#extensions/nocobase-file-component-ui', async (load) => ({
  ...(await load<object>()),
  FilePreviewDialog: ({ open }: { open: boolean }) =>
    open ? <p>File preview opened</p> : null,
}));

function detailRoute(entity: string): AppClientRegisteredRoute {
  const path = `/${entity}/:id`;
  return {
    id: path,
    name: path,
    path,
    packageName: 'test',
    auth: 'required',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
  };
}

const routes = ['companies', 'opportunities', 'tasks', 'approvals'].map(
  detailRoute,
);
const task = {
  id: 'task-1',
  name: 'Pack the crate',
  attachments: ['shared-file', 'shared-file'],
};

function show(denied = new Set<string>()) {
  const view = (access: ReadonlySet<string>) => (
    <MemoryRouter>
      <RouteTreeProvider
        routes={routes}
        access={{ denied: access, loading: false }}
      >
        <RecordDrawerContext.Provider
          value={{ inDrawer: true, open: state.open, close: vi.fn() }}
        >
          <RecordAttachments
            entity='companies'
            record={{
              id: 'company-1',
              name: 'Synthetic company',
              ownerId: 'owner',
              createdById: 'owner',
              createdAt: '2026-10-10T12:00:00Z',
              updatedAt: '2026-10-10T12:00:00Z',
              attachments: ['shared-file'],
            }}
            tasks={[
              task,
              task,
              {
                id: 'task-2',
                name: 'Verify the seal',
                attachments: ['shared-file'],
              },
              { id: 'task-3', name: 'Unrelated task', attachments: [] },
              { id: 'task-mask', attachments: ['shared-file'] },
            ]}
            opportunities={[
              {
                id: 'deal-1',
                name: 'Packing order',
                attachments: ['shared-file'],
              },
            ]}
            approvals={[
              {
                id: 'approval-1',
                name: 'Approve dispatch',
                attachments: ['shared-file'],
              },
            ]}
            editable
            onError={vi.fn()}
          />
        </RecordDrawerContext.Provider>
      </RouteTreeProvider>
    </MemoryRouter>
  );
  const rendered = render(view(denied));
  return {
    rerender: (access: ReadonlySet<string>) => rendered.rerender(view(access)),
  };
}

beforeEach(() => {
  state.api.mockReset().mockResolvedValue(undefined);
  state.open.mockReset();
  state.readable = true;
});

it('lists every readable reference once and opens a source through the CRM drawer', async () => {
  const user = userEvent.setup();
  show();
  expect(
    screen.getAllByRole('button', { name: 'preview packing.pdf' }),
  ).toHaveLength(1);
  const origins = within(screen.getByRole('list', { name: 'fields.source' }));
  expect(origins.getAllByRole('link').map((link) => link.textContent)).toEqual([
    'Synthetic company',
    'Pack the crate',
    'Verify the seal',
    'Packing order',
    'Approve dispatch',
  ]);
  expect(screen.queryByText('Unrelated task')).toBeNull();
  expect(screen.queryByText('task-mask')).toBeNull();
  await user.click(origins.getByRole('link', { name: 'Pack the crate' }));
  expect(state.open).toHaveBeenCalledExactlyOnceWith('tasks', 'task-1');
  expect(screen.queryByText('File preview opened')).toBeNull();
  expect(
    screen.getByRole('link', { name: 'download packing.pdf' }),
  ).toHaveAttribute('href', '/api/attachments/shared-file');
  await user.click(screen.getByRole('button', { name: 'preview packing.pdf' }));
  expect(screen.getByText('File preview opened')).toBeVisible();
});

it('keeps unlink aimed at the existing source and omits inaccessible titles after page revocation', async () => {
  const user = userEvent.setup();
  const view = show();
  await user.click(screen.getByRole('button', { name: 'remove packing.pdf' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/Approve dispatch/)).toBeVisible();
  await user.click(dialog.getByRole('button', { name: 'cancel' }));
  view.rerender(
    new Set(
      routes
        .filter(
          ({ path }) =>
            path.startsWith('/tasks') || path.startsWith('/approvals'),
        )
        .map(routeKey),
    ),
  );
  expect(screen.queryByRole('link', { name: 'Pack the crate' })).toBeNull();
  expect(screen.queryByText('Approve dispatch')).toBeNull();
  expect(screen.getByRole('link', { name: 'Packing order' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'remove packing.pdf' }));
  const confirmation = within(screen.getByRole('dialog'));
  expect(confirmation.queryByText(/Approve dispatch/)).toBeNull();
  await user.click(confirmation.getByRole('button', { name: 'confirm' }));
  await waitFor(() =>
    expect(state.api).toHaveBeenCalledExactlyOnceWith(
      'approvals/approval-1',
      'PATCH',
      { attachments: [] },
    ),
  );
});

it('does not disclose origin names when file metadata is unavailable', () => {
  state.readable = false;
  show();
  expect(screen.queryByRole('list', { name: 'fields.source' })).toBeNull();
  expect(screen.queryByText('Pack the crate')).toBeNull();
});
