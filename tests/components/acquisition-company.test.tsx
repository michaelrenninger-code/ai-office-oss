import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { AcquisitionCompany } from '../../client/pages/settings/acquisition-company.js';
import { summarizeCompany } from '../../server/providers/crm/acquisition-model.js';

const query = vi.hoisted(() => ({ data: [] as unknown[] }));
vi.mock('../../client/components/crm/api.js', () => ({
  useEvidenceQuery: () => query,
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
}));
vi.mock('../../client/components/crm/directory-data.js', () => ({
  useDirectory: () => ({}),
}));
vi.mock('../../client/components/crm/demometal-directory.js', () => ({
  ContactReach: () => null,
}));
it('distinguishes no active contacts from inaccessible company coverage and former assignments', () => {
  const summary = summarizeCompany(
    { id: 'c', name: 'Beispiel', industry: 'Hydraulik', description: '' },
    [],
    [],
    [],
  );
  summary.employment = [
    {
      id: 'p',
      contactId: 'contact',
      name: 'Former person',
      validFrom: null,
      validTo: '2026-04-04T10:00:00Z',
    },
  ];
  query.data = [
    {
      mandate: { slug: 'test', label: 'Test' },
      summary,
      facts: [],
      history: [],
    },
  ];
  const app = () => (
    <MemoryRouter>
      <AcquisitionCompany companyId='c' />
    </MemoryRouter>
  );
  const view = render(app());
  expect(screen.getByText('Einkauf & Kontaktqualität (0)')).toBeTruthy();
  expect(screen.getByText('Former person')).toBeTruthy();
  summary.contactsKnown = false;
  view.rerender(app());
  expect(screen.queryByText('Former person')).toBeNull();
  expect(screen.queryByText('Einkauf & Kontaktqualität (0)')).toBeNull();
  expect(screen.getByText('contactCoverageUnavailable')).toBeTruthy();
});
