import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it } from 'vitest';
import { useWorkHistory } from '../../client/pages/profile-preview/use-work-history.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

function WorkList() {
  const { filters, change } = useWorkHistory(
    'profile-revision-tasks',
    'active-profile',
  );
  return (
    <>
      <input
        aria-label='Filter'
        value={filters.search}
        onChange={(event) => change({ ...filters, search: event.target.value })}
      />
      <button onClick={() => change({ ...filters, taskId: 'original-task' })}>
        Task
      </button>
      {filters.taskId && (
        <button
          onClick={() =>
            change({
              ...filters,
              trail: [{ kind: 'companies', id: 'original-company' }],
            })
          }
        >
          Company
        </button>
      )}
      {filters.taskId && (
        <button
          onClick={() =>
            change(
              filters.phoneId
                ? { ...filters, phoneId: undefined }
                : { ...filters, phoneId: 'original-contact' },
            )
          }
        >
          {filters.phoneId ? 'Close phone' : 'Phone'}
        </button>
      )}
      {filters.phoneReturnId && <div>Return from phone</div>}
      {filters.trail?.length ? (
        <button onClick={() => change({ company: '', search: filters.search })}>
          Return to list
        </button>
      ) : null}
    </>
  );
}

it('restores a filtered list through nested history with opaque state and the original fragment', async () => {
  const initial = '/arbeitsprofile?section=tasks#records';
  const router = createMemoryRouter(
    [{ path: '/arbeitsprofile', Component: WorkList }],
    {
      initialEntries: [initial],
    },
  );
  const user = userEvent.setup();
  render(<RouterProvider router={router} />);
  await user.type(screen.getByRole('textbox'), 'Synthetischer Filter');
  await user.click(screen.getByRole('button', { name: 'Task' }));
  const detail = router.state.location;
  expect(detail.hash).toBe('#records');
  expect(Object.keys(detail.state)).toEqual(['officeTask']);
  expect(JSON.stringify(detail.state)).not.toMatch(
    /Synthetischer Filter|original-task/,
  );
  await user.click(screen.getByRole('button', { name: 'Company' }));
  await user.click(screen.getByRole('button', { name: 'Return to list' }));
  expect(screen.queryByRole('button', { name: 'Company' })).toBeNull();
  expect(screen.getByRole('textbox')).toHaveValue('Synthetischer Filter');

  await act(() => router.navigate(1));
  expect(router.state.location.key).toBe(detail.key);
  expect(screen.getByRole('button', { name: 'Company' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Return to list' })).toBeNull();
});

it('returns from a contact telephone action with a private focus marker', async () => {
  const router = createMemoryRouter(
    [{ path: '/arbeitsprofile', Component: WorkList }],
    { initialEntries: ['/arbeitsprofile?section=chatSources#records'] },
  );
  const user = userEvent.setup();
  render(<RouterProvider router={router} />);
  await user.click(screen.getByRole('button', { name: 'Task' }));
  await user.click(screen.getByRole('button', { name: 'Company' }));
  const detail = router.state.location;
  await user.click(screen.getByRole('button', { name: 'Phone' }));
  expect(router.state.location.hash).toBe('#records');
  expect(JSON.stringify(router.state.location.state)).not.toContain(
    'original-contact',
  );
  await user.click(screen.getByRole('button', { name: 'Close phone' }));
  expect(router.state.location.key).toBe(detail.key);
  expect(screen.getByText('Return from phone')).toBeVisible();
});

it('forgets private filters and every previous or forward record after profile withdrawal', async () => {
  const router = createMemoryRouter(
    [{ path: '/arbeitsprofile', Component: WorkList }],
    { initialEntries: ['/arbeitsprofile?section=tasks#records'] },
  );
  const user = userEvent.setup();
  render(<RouterProvider router={router} />);
  await user.type(screen.getByRole('textbox'), 'Synthetische Suche');
  await user.click(screen.getByRole('button', { name: 'Task' }));
  await user.click(screen.getByRole('button', { name: 'Company' }));
  act(() => withdrawTrialAccess('different-profile'));
  expect(screen.getByRole('textbox')).toHaveValue('Synthetische Suche');
  expect(screen.getByRole('button', { name: 'Return to list' })).toBeVisible();

  act(() => withdrawTrialAccess('active-profile'));
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(screen.queryByRole('button', { name: 'Company' })).toBeNull();
  await act(() => router.navigate(-1));
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(screen.queryByRole('button', { name: 'Company' })).toBeNull();
  await act(() => router.navigate(1));
  expect(screen.queryByRole('button', { name: 'Return to list' })).toBeNull();
  expect(router.state.location.hash).toBe('#records');
});
