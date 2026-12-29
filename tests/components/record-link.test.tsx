import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, it, expect, vi } from 'vitest';
import type { ReactElement } from 'react';
import { RecordLink } from '../../client/components/crm/common.js';
import { RecordDrawerContext } from '../../client/components/crm/record-drawer.js';

vi.mock('../../client/components/crm/api.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../client/components/crm/api.js')>();
  return {
    ...actual,
    useCrmText: () => ({ text: (key: string) => key, language: 'en-US' }),
  };
});

const record = { id: 'acc-1', name: 'Acme' };

function Where(): ReactElement {
  return <p data-testid='where'>{useLocation().pathname}</p>;
}

describe('RecordLink', () => {
  it('navigates like a plain link where no drawer is available', () => {
    render(
      <MemoryRouter>
        <RecordLink entity='companies' record={record} />
        <Where />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: /Acme/ });
    expect(link).toHaveAttribute('href', '/companies/acc-1');
    fireEvent.click(link);
    expect(screen.getByTestId('where')).toHaveTextContent('/companies/acc-1');
  });

  it('opens the drawer on a plain click and keeps the href for new tabs', () => {
    const open = vi.fn();
    render(
      <MemoryRouter>
        <RecordDrawerContext.Provider
          value={{ open, close: vi.fn(), inDrawer: false }}
        >
          <RecordLink entity='companies' record={record} />
          <Where />
        </RecordDrawerContext.Provider>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: /Acme/ });
    expect(link).toHaveAttribute('href', '/companies/acc-1');
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith('companies', 'acc-1');
    // The page did not navigate: the drawer took the click.
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    // A modified click is the browser's (new tab): the drawer stays out.
    fireEvent.click(link, { metaKey: true });
    expect(open).toHaveBeenCalledTimes(1);
  });
});

it('keeps wrapped names in their own column and contacts free of duplicate company icons', () => {
  const { container } = render(
    <MemoryRouter>
      <RecordLink
        entity='companies'
        lines={2}
        record={{ id: 'a', name: 'Long Company Name Ltd' }}
      />
      <RecordLink entity='contacts' record={{ id: 'b', name: 'Person' }} />
    </MemoryRouter>,
  );
  const links = container.querySelectorAll('a');
  expect(
    links[0].querySelector('.office-company-icon + .office-company-caption'),
  ).toHaveTextContent('Long Company Name Ltd');
  expect(links[1].querySelector('img,svg,.office-company-name')).toBeNull();
});
