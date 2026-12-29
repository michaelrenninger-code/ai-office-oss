import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OfficePath } from '../../client/pages/settings/office-b-path.js';
import { OfficeProgress } from '../../client/pages/settings/office-b-progress.js';
import { step } from '../../client/pages/settings/office-draft.js';

const steps = [
  {
    ...step('Agent', 'Review input', 'Review agent'),
    id: 'target-validation',
    scope: ['Mail'],
  },
  {
    ...step('Rückfrage', 'Ask for delivery destination'),
    id: 'waiting-decision',
  },
];

it('pairs each timeline step with its disclosure and opens the actual step from the keyboard', async () => {
  const user = userEvent.setup();
  const edit = vi.fn();
  render(<OfficePath steps={steps} edit={edit} />);
  const path = screen.getByRole('list', { name: 'Workflow steps' });
  const first = within(path).getByRole('button', { name: '1 · Review input' });
  const next = within(path).getByRole('button', {
    name: '2 · Ask for delivery destination',
  });
  expect(
    document.getElementById(first.getAttribute('aria-controls')!),
  ).not.toBeVisible();
  await user.tab();
  expect(first).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(first).toHaveAttribute('aria-expanded', 'true');
  expect(
    within(path).getByRole('region', { name: '1 · Review input' }),
  ).toHaveTextContent('Review agent');
  await user.tab();
  await user.keyboard('{Enter}');
  expect(edit).toHaveBeenCalledExactlyOnceWith(steps[0].id);
  await user.click(next);
  expect(first).toHaveAttribute('aria-expanded', 'false');
  expect(next).toHaveAttribute('aria-expanded', 'true');
  expect(
    within(path).queryByRole('region', { name: '1 · Review input' }),
  ).toBeNull();
  expect(
    within(path).getByRole('region', {
      name: '2 · Ask for delivery destination',
    }),
  ).toHaveAttribute('id', next.getAttribute('aria-controls'));
});

it('announces progress activity separately from the labeled current and completed steps', () => {
  const view = render(<OfficeProgress step={1} task='choices' />);
  const list = screen.getByRole('list', { name: 'Progress' });
  const [request, choices, compare] = within(list).getAllByRole('listitem');
  expect(request).toHaveTextContent('Completed');
  expect(choices).toHaveAttribute('aria-current', 'step');
  expect(compare).not.toHaveAttribute('aria-current');
  const announcement = screen.getByText('Loading available entries …');
  expect(announcement).toHaveAttribute('aria-live', 'polite');
  view.rerender(<OfficeProgress step={2} blocked />);
  expect(announcement).toBeEmptyDOMElement();
  expect(compare).toHaveAttribute('aria-current', 'step');
  expect(compare).toHaveTextContent('Needs review');
});
