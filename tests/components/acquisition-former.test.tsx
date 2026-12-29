import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { FormerContacts } from '../../client/pages/settings/acquisition-former';
import {
  summarizeCompany,
  metrics,
} from '../../server/providers/crm/acquisition-model';
vi.mock('#components/crm/api', () => ({
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
}));
it('separates past periods from current contacts and links the same person for each period', () => {
  const company = summarizeCompany(
    { id: 'c', name: 'Test', industry: '', description: '' },
    [],
    [],
    [],
  );
  const renderCard = (compact: boolean) => (
    <MemoryRouter>
      <FormerContacts compact={compact} company={company} />
    </MemoryRouter>
  );
  const view = render(renderCard(false));
  expect(screen.queryByText('formerTitle')).toBeNull();
  company.employment = [
    {
      id: 'one',
      contactId: 'p',
      name: 'Synthetic',
      validFrom: null,
      validTo: '2025-01-02T10:00:00Z',
    },
    {
      id: 'two',
      contactId: 'p',
      name: 'Synthetic',
      validFrom: '2025-05-04T10:00:00Z',
      validTo: '2026-03-04T10:00:00Z',
    },
  ];
  expect(metrics.historical(company)).toBe(true);
  expect(metrics.noContacts(company)).toBe(true);
  view.rerender(renderCard(false));
  expect(screen.getByText('1')).toBeTruthy();
  expect(screen.getByText('formerHint')).toBeTruthy();
  expect(
    screen.getAllByRole('link').map((a) => a.getAttribute('href')),
  ).toEqual(['/companies/c/history', '/contacts/p', '/contacts/p']);
  expect(view.container.querySelector('time')?.dateTime).toBe(
    '2025-05-04T10:00:00Z',
  );
  view.rerender(renderCard(true));
  expect(screen.queryByText('formerHint')).toBeNull();
  expect(screen.getAllByRole('link')).toHaveLength(2);
});
