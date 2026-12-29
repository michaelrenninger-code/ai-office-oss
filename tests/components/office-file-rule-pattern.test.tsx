import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Pattern } from '../../client/pages/settings/office-pattern.js';

vi.mock('#components/crm/api', () => ({
  useCrmText: () => ({ language: 'en-US' }),
}));

it('shows only test destinations and rejoins compound extensions before numbering', () => {
  const values = {
    fileName: 'Beleg.tar.gz,Beleg.tar.gz',
    sampleCustomer: 'Äther',
    dateSource: 'Versand',
    zone: 'Europe/Berlin',
    conflict: 'Freie Nummer anhängen',
    access: ['Anhang', 'Ziel schreiben', 'Kundenzuordnung'],
  };
  const editor = (pattern: string, folder = 'Archiv/{kunde}') => (
    <Pattern
      value={pattern}
      change={vi.fn()}
      folder={folder}
      values={values}
      history={[]}
      undo={vi.fn()}
    />
  );
  const view = render(editor('{datum}_{datei}-geprüft'));
  const status = () => within(screen.getByRole('status'));
  expect(status().getByText('Test preview')).toBeTruthy();
  expect(
    status().getByText(
      'Archiv/Äther/2027-01-10_Beleg-geprüft.tar.gz · Archiv/Äther/2027-01-10_Beleg-geprüft (2).tar.gz',
    ),
  ).toBeTruthy();

  view.rerender(editor('{datei}', '../Fremd'));
  expect(status().getByText('Check the pattern or folder.')).toBeTruthy();
  expect(screen.queryByText(/Fremd\/Beleg/)).toBeNull();

  view.rerender(editor('a'.repeat(140)));
  fireEvent.click(screen.getByRole('button', { name: '{datum}' }));
  expect(status().getByText('Maximum 140 characters.')).toBeTruthy();
  view.rerender(editor('{stamm}'));
  expect(
    status().getByText(
      'Archiv/Äther/Beleg.tar.gz · Archiv/Äther/Beleg (2).tar.gz',
    ),
  ).toBeTruthy();
});
