import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { WorkspaceChoice } from '../../client/pages/settings/workspace-choice.js';
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ text: () => 'No matches' }),
}));
it('finds a named option by keyboard, passes its identifier and preserves selection on escape', async () => {
  const change = vi.fn();
  const user = userEvent.setup();
  render(
    <WorkspaceChoice
      label='Industry'
      value=''
      options={[
        ['', 'All'],
        ['a', 'Automotive'],
        ['b', 'Hydraulics'],
      ]}
      change={change}
    />,
  );
  const input = screen.getByRole('combobox', { name: 'Industry' });
  await user.click(input);
  await user.clear(input);
  await user.type(input, 'Hydr');
  expect(
    await screen.findByRole('option', { name: 'Hydraulics' }),
  ).toBeVisible();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(change).toHaveBeenLastCalledWith('b');
  change.mockClear();
  await user.click(input);
  await user.keyboard('{Escape}');
  expect(change).not.toHaveBeenCalled();
});
