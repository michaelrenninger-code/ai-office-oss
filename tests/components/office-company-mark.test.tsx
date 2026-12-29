import { websiteHost } from '../../client/components/crm/website-host.js';
import { expect, vi, it } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import {
  CompanyMark,
  CompanyMarkProvider,
  MailCompanyStyles,
} from '../../client/components/crm/company-mark.js';
vi.mock('../../client/components/crm/api.js', () => ({
  useEvidenceQuery: () => ({ data: '' }),
}));
vi.mock('../../client/components/crm/directory-data.js', () => ({
  useDirectory: () => ({
    data: {
      companies: {
        a: { website: 'https://www.firma.de/person/123?a=private' },
        b: { website: 'bad @firma.de' },
      },
      contacts: { c: { companyId: 'a' } },
    },
  }),
}));
it('reuses the bare website domain and never sends contact or mail details', () => {
  const { container } = render(
    <CompanyMarkProvider>
      <CompanyMark entity='companies' id='a' />
      <CompanyMark entity='contacts' id='c' />
      <CompanyMark entity='contacts' id='missing' />
      <MailCompanyStyles />
    </CompanyMarkProvider>,
  );
  const images = container.querySelectorAll('img');
  expect(images).toHaveLength(2);
  expect(images[0].src).toBe(images[1].src);
  expect(images[0].src).toMatch(/domain=firma.de$/);
  expect(container.innerHTML).not.toContain('private');
  expect(container.querySelector('style')?.textContent).toContain('@firma.de>');
  fireEvent.error(images[0]);
  expect(images[0].src).toContain('t0.gstatic.com');
  fireEvent.error(images[0]);
  expect(container.querySelectorAll('img')).toHaveLength(1);
});
it('rejects credentials, internal hosts, IPs and invalid input', () => {
  for (const x of [
    '',
    'localhost',
    'https://user@firma.example',
    'https://127.0.0.1',
    'x.local',
    'foo bar.de',
    'javascript:alert(1)',
  ])
    expect(websiteHost(x)).toBe('');
});
