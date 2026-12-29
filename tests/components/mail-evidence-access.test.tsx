import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import CrmMailPage from '../../client/pages/crm-mail/index.js';

const state = vi.hoisted(() => ({
  active: true,
  request: vi.fn(),
  can: true,
  link: {
    gmailId: 'email-one',
    originalAvailable: true,
    step: 'bounce',
    companyId: 'firm',
    companyName: 'Visible firm',
    id: 'event',
    bounce: true,
    away: false,
    contacts: [{ id: 'p', name: 'Visible person' }],
  },
}));
vi.mock('../../client/pages/crm-mail/mail-session.js', () => ({
  MailSession: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useMetadata: () => ({ data: { demometalDirectory: state.can } }),
  useCrmText: () => ({ language: 'en', text: (key: string) => key }),
  useEvidenceQuery: (path: string, enabled: boolean) => {
    state.request(path, enabled);
    return {
      accessScope: enabled && state.active ? 'test' : undefined,
      data: enabled && state.active ? [state.link] : undefined,
    };
  },
  useCrmQuery: () => ({ data: [state.link] }),
  toText: String,
}));
vi.mock('../../client/components/crm/directory-data.js', () => ({
  useDirectory: () => ({}),
}));
vi.mock('../../client/layouts/components/workspace-toolbar.js', () => ({
  useNativeWorkspaceToolbar: () => {},
}));
vi.mock('../../client/pages/settings/acquisition-timeline.js', () => ({
  AcquisitionChronology: () => null,
}));
vi.mock('@nocobase/app-plugin-mail/client', () => ({
  useMailClient: () => ({}),
  MailWorkspacePage: ({
    messageBadge,
    campaigns,
  }: {
    messageBadge: (
      id: string,
      detail: boolean,
      addresses: string[],
    ) => ReactNode;
    campaigns?: { ids: Set<string> }[];
  }) => (
    <div>
      {messageBadge('email-one', true, [])}
      {campaigns?.[0]?.ids.has('email-one') ? 'campaign-visible' : ''}
    </div>
  ),
}));
const routes: AppClientRegisteredRoute[] = [
  '/companies/:id',
  '/contacts/:id',
].map((path) => ({
  id: path,
  name: path,
  path,
  auth: 'required',
  authz: 'skip',
  source: 'application',
  packageName: 'crm',
  componentLoader: async () => ({ default: () => null }),
}));
it('drops mail history links and campaign filters on revision loss or stale workspace metadata', () => {
  const page = () => (
    <MemoryRouter>
      <RouteTreeProvider routes={routes}>
        <CrmMailPage />
      </RouteTreeProvider>
    </MemoryRouter>
  );
  const ui = render(page());
  expect(state.request).toHaveBeenCalledWith(
    'workspace/acquisition?timeline=mail',
    true,
  );
  expect(screen.getByText(/Visible firm/u)).toBeTruthy();
  expect(screen.getByText(/Visible person/u)).toBeTruthy();
  expect(ui.container.textContent).toContain('campaign-visible');
  state.active = false;
  ui.rerender(page());
  expect(ui.container.textContent).not.toMatch(/Visible|campaign-visible/u);
  state.can = false;
  state.active = true;
  ui.rerender(page());
  expect(ui.container.textContent).not.toMatch(/Visible|campaign-visible/u);
});

it('opens project mail history without mounting broader mailbox data and retains its exact return selection', () => {
  state.active = true;
  state.can = true;
  state.request.mockClear();
  const back =
    '/kaltakquise?projectId=A&profileId=one&mandate=local&acquisitionView=timeline';
  const ui = render(
    <MemoryRouter
      initialEntries={['/mail?acquisitionReturn=' + encodeURIComponent(back)]}
    >
      <RouteTreeProvider routes={routes}>
        <CrmMailPage />
      </RouteTreeProvider>
    </MemoryRouter>,
  );
  expect(ui.container.querySelector('a')?.getAttribute('href')).toBe(back);
  expect(ui.container.textContent).not.toContain('campaign-visible');
  expect(state.request).not.toHaveBeenCalledWith(
    'workspace/acquisition?timeline=mail',
    true,
  );
});
