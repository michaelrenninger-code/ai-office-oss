import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Calendar, Files, List } from 'lucide-react';
import { useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { useRecordDrawerState } from '../../client/components/crm/record-drawer.js';
import { DetailTabBar } from '../../client/pages/crm-detail.js';

vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmText: () => ({ text: (key: string) => key }),
}));
afterEach(() => vi.unstubAllGlobals());

it('keeps focus in the detail registers with a single tab stop and a long title', async () => {
  const long = 'Unterlagen und Originale mit einem langen Registernamen';
  const items = [
    { name: 'history', label: 'Verlauf', icon: List },
    { name: 'tasks', label: 'Aufgaben', icon: Calendar },
    { name: 'attachments', label: long, icon: Files },
  ];
  function Tabs() {
    const [active, setActive] = useState(items[0].name);
    return (
      <>
        <DetailTabBar tabs={items} active={active} onSelect={setActive} />
        <button>Inhalt lesen</button>
      </>
    );
  }
  render(<Tabs />);
  const user = userEvent.setup();
  await user.tab();
  expect(screen.getByRole('tab', { name: 'Verlauf' })).toHaveFocus();
  await user.keyboard('{End}');
  const attachment = screen.getByRole('tab', { name: long });
  expect(attachment).toHaveFocus();
  expect(attachment).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'Verlauf' })).toHaveAttribute(
    'tabindex',
    '-1',
  );
  await user.tab();
  expect(screen.getByRole('button', { name: 'Inhalt lesen' })).toHaveFocus();
});

it('keeps the original register, filters and anchor when a drawer opens and closes', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  function Workspace() {
    const { open, close } = useRecordDrawerState();
    const { pathname, search, hash } = useLocation();
    return (
      <>
        <button onClick={() => open('contacts', 'contact')}>Open</button>
        <button onClick={close}>Close</button>
        <output>{pathname + search + hash}</output>
      </>
    );
  }
  render(
    <MemoryRouter initialEntries={['/companies/firm/history?filter=open#note']}>
      <Workspace />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  const status = screen.getByRole('status');
  await user.click(screen.getByRole('button', { name: 'Open' }));
  expect(status).toHaveTextContent(
    '/companies/firm/history?filter=open&open=contacts%2Fcontact#note',
  );
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(status).toHaveTextContent('/companies/firm/history?filter=open#note');
});
