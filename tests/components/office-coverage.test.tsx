import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import DashboardPage from '../../client/pages/crm-dashboard.js';

const query = vi.hoisted(() => ({ attention: {} as Record<string, number> }));
vi.mock('@nocobase/app-plugin-demo-mode/client', () => ({
  useDemoMode: () => false,
}));
vi.mock('../../client/components/crm/agent-chat/ask.js', () => ({
  useAssistantSwitchedOff: () => true,
}));
vi.mock('../../client/components/crm/common.js', () => ({
  CrmFrame: ({ children }: { children: React.ReactNode }) => children,
  ReadFailure: () => null,
}));
vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmQuery: () => ({ data: query }),
  useMetadata: () => ({}),
  useCrmText: () => ({ text: (key: string) => key }),
}));
it('shows a real zero and omits unavailable coverage cards when access changes', () => {
  query.attention = { noContacts: 0, missingContact: 3 };
  const page = () => (
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>
  );
  const view = render(page());
  expect(screen.getByText('noContacts')).toBeTruthy();
  expect(screen.getByText('missingContact')).toBeTruthy();
  query.attention = {};
  view.rerender(page());
  expect(screen.queryByText('noContacts')).toBeNull();
  expect(screen.queryByText('missingContact')).toBeNull();
});
