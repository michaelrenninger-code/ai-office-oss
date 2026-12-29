import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ProfileRules } from '../../client/pages/settings/office-profile-rules.js';
import type { ProfileRule } from '../../server/providers/crm/office-profile-rules.js';
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: 'de-DE' }),
}));
it('edits, previews, saves and reopens rules, retaining stale drafts without overwriting', async () => {
  const user = userEvent.setup();
  const save = vi.fn(
    async (_change: Record<string, unknown>, _revision?: number) => true,
  );
  function panel(revision: number, rules: ProfileRule[] = []) {
    return (
      <ProfileRules
        busy={false}
        uncertain={false}
        save={save}
        data={{
          profileId: 'a',
          revision,
          model: { tables: [], receipts: [], rules },
        }}
      />
    );
  }
  const view = render(panel(4));
  await user.click(screen.getByText(/Fachbegriffe/));
  await user.click(screen.getByText('Regel hinzufügen'));
  expect(screen.getByText('Regeln speichern').closest('button')?.disabled).toBe(
    true,
  );
  for (const [label, value] of [
    ['Schlüssel oder Ausgangsbegriff', 'Werk'],
    ['Vorgabe', 'Opus'],
    ['Quelle', 'Verlag'],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  await user.click(screen.getByRole('checkbox'));
  expect(screen.getByText('Opus')).toBeTruthy();
  await user.click(screen.getByText('Regeln speichern'));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  const [change, revision] = save.mock.calls[0];
  expect(revision).toBe(4);
  expect(change).toMatchObject({
    action: 'rules',
    rules: [{ approved: true, value: 'Opus' }],
  });
  view.unmount();
  const rows = change.rules as ProfileRule[];
  const next = render(panel(5, rows));
  await user.click(screen.getByText(/Fachbegriffe/));
  expect(screen.getByDisplayValue('Opus')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Vorgabe'), {
    target: { value: 'Werkfassung' },
  });
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe(
    'false',
  );
  next.rerender(panel(6, rows));
  expect(screen.getByText(/Version geändert/)).toBeTruthy();
  expect(screen.getByDisplayValue('Werkfassung')).toBeTruthy();
  await user.click(screen.getByText('Regeln speichern'));
  expect(save).toHaveBeenCalledTimes(1);
  await user.click(screen.getByText('Entwurf verwerfen'));
  expect(screen.getByDisplayValue('Opus')).toBeTruthy();
});

it('formats amounts and quantities exactly by unit without converting either', async () => {
  const { displayExact, numberStyle } =
    await import('../../client/pages/settings/office-number-style.js');
  const rows = [
    { kind: 'number', key: '*', approved: true, value: '1,234.56' },
    { kind: 'number', key: 'CHF', approved: true, value: '1’234.56' },
    { kind: 'number', key: 'MW', approved: true, value: '1 234,56' },
    { kind: 'number', key: 'mW', approved: false, value: '1234.56' },
  ] as ProfileRule[];
  expect(numberStyle(rows, 'mW')).toBe('1,234.56');
  expect(displayExact('9007199254740993', 2, numberStyle(rows, 'CHF')!)).toBe(
    '90’071’992’547’409.93',
  );
  expect(displayExact('12800', 0, numberStyle(rows, 'MW')!)).toBe('12 800');
  expect(displayExact('3', 2, '1234,56')).toBe('0,03');
  expect(displayExact('12800', 2, '1234.56')).toBe('128.00');
  expect(displayExact('149933', 2, '1.234,56')).toBe('1.499,33');
});
