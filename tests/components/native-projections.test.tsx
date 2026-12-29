import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { FieldLabels } from '../../client/components/crm/field-label-state.js';
import {
  contactEmailLabel,
  useCrmText,
} from '../../client/components/crm/api.js';
import ReportsPage from '../../client/pages/crm-reports.js';
import { ApprovalItem } from '../../client/pages/crm-entity-detail.js';

vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({ i18n: { language: 'de' }, t: (key: string) => key }),
}));
vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useAssistantAvailable: () => false,
  useCrmQuery: () => ({
    data: { sources: [{ source: 'referral', leads: 2 }] },
  }),
  useMetadata: () => ({
    data: {
      users: [
        { id: 'one', name: 'Alex' },
        { id: 'two', name: 'Chris' },
      ],
    },
  }),
}));
vi.mock('../../client/components/crm/record-drawer.js', async (load) => ({
  ...(await load<object>()),
  useRecordLink: () => ({ to: '/approvals/a' }),
}));
vi.mock('../../client/components/crm/common.js', async (load) => ({
  ...(await load<object>()),
  CrmFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../../client/components/crm/directory-data.js', () => ({
  useDirectory: () => ({}),
}));
vi.mock('../../client/components/crm/agent-chat/ask.js', () => ({
  useAgentReadiness: () => ({}),
  useAskAgent: () => vi.fn(),
}));
afterEach(cleanup);
function app(user: string, custom: boolean) {
  const labels = Object.fromEntries(
    Object.entries({
      'opportunities.ownerId': 'Deal owner',
      'companies.source': 'Company channel',
      ...(custom
        ? {
            'leads.source': 'Lead channel',
            'approvals.ownerId': 'Requested by',
            'approvals.approverId': 'Reviewer',
          }
        : {}),
    }).map(([id, label]) => [
      id,
      { label, revision: 1, changedAt: '2026-12-26' },
    ]),
  );
  return (
    <MemoryRouter initialEntries={['/?section=sourcesSection']}>
      <FieldLabels.Provider
        value={{ user, busy: false, update: vi.fn(), labels }}
      >
        <ReportsPage />
        <ul>
          <ApprovalItem
            approval={{
              id: 'a',
              name: 'A',
              ownerId: 'one',
              approverId: 'two',
              status: 'pending',
              topic: 'discount',
            }}
          />
        </ul>
      </FieldLabels.Provider>
    </MemoryRouter>
  );
}
it('uses lead sources and approval participants rather than same-named fields on other objects', () => {
  const view = render(app('one', true));
  expect(screen.getAllByText('Lead channel').length).toBeGreaterThan(0);
  expect(screen.getByTitle('Requested by').textContent).toBe('Alex');
  expect(screen.getByTitle('Reviewer').textContent).toBe('Chris');
  expect(screen.getByLabelText('Reviewer')).toBeTruthy();
  expect(screen.queryByText('Company channel')).toBeNull();
  view.rerender(app('two', false));
  expect(screen.getAllByText('crm.fields.source').length).toBeGreaterThan(0);
  expect(screen.getByTitle('crm.fields.applicant')).toBeTruthy();
  expect(screen.getByLabelText('crm.fields.approverId')).toBeTruthy();
  expect(screen.queryByText('Lead channel')).toBeNull();
});

function DeliveryLabels() {
  const { text } = useCrmText();
  return (
    <>
      <span>{contactEmailLabel(text, true)}</span>
      <span>{contactEmailLabel(text, false)}</span>
    </>
  );
}
it('uses the contact email override for delivery only and restores each context on reset', () => {
  const app = (label: string) => (
    <FieldLabels.Provider
      value={{
        user: 'one',
        busy: false,
        update: vi.fn(),
        labels: {
          'contacts.email': { label, changedAt: 'today', revision: 2 },
          'leads.email': {
            label: 'Lead email',
            changedAt: 'today',
            revision: 2,
          },
        },
      }}
    >
      <DeliveryLabels />
    </FieldLabels.Provider>
  );
  const view = render(app('Address for orders'));
  expect(screen.getAllByText('Address for orders')).toHaveLength(2);
  view.rerender(app(''));
  expect(screen.getByText('crm.contactDeliveryAddress')).toBeTruthy();
  expect(screen.getByText('crm.fields.email')).toBeTruthy();
  expect(screen.queryByText('Lead email')).toBeNull();
});
