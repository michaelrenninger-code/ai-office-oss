import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PreferenceImpactReview } from '../../client/pages/settings/office-preference-impact.js';

it('keeps incomplete coverage visible and requires explicit confirmation after review', async () => {
  const close = vi.fn();
  const confirm = vi.fn();
  const user = userEvent.setup();
  const props = {
    close,
    confirm,
    language: 'de',
    impact: {
      coverage: 'partial' as const,
      items: [{ id: 'one', title: 'Anfrage prüfen' }],
      stamp: 'a'.repeat(64),
    },
  };
  const view = render(<PreferenceImpactReview {...props} busy={false} />);
  expect(
    await screen.findByRole('dialog', { name: 'Auswirkungen prüfen' }),
  ).toBeTruthy();
  expect(screen.getByText('Anfrage prüfen')).toBeTruthy();
  expect(screen.getByText(/Zuordnung ist unvollständig/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Zurück zum Entwurf' }));
  expect(close).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  view.rerender(<PreferenceImpactReview {...props} busy />);
  await user.click(screen.getByRole('button', { name: 'Änderung speichern' }));
  expect(confirm).not.toHaveBeenCalled();
  view.rerender(<PreferenceImpactReview {...props} busy={false} />);
  await user.click(screen.getByRole('button', { name: 'Änderung speichern' }));
  expect(confirm).toHaveBeenCalledOnce();
});
