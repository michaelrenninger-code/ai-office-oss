import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createMemoryRouter,
  RouterProvider,
  useSearchParams,
} from 'react-router';
import { expect, it } from 'vitest';
import { useWorkHistory } from '../../client/pages/profile-preview/use-work-history.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

function Workspace() {
  const [params, setParams] = useSearchParams();
  const profile = params.get('work') ?? 'first';
  const { filters, change } = useWorkHistory(profile + '/calendar', profile);
  return (
    <>
      <button
        onClick={() =>
          setParams({ work: profile === 'first' ? 'second' : 'first' })
        }
      >
        Switch
      </button>
      {filters.taskId ? (
        <section>
          <h1>Authorized appointment</h1>
          {filters.trail?.length ? (
            <h2>Linked original</h2>
          ) : (
            <button
              onClick={() =>
                change({
                  ...filters,
                  trail: [{ id: 'hidden-company', kind: 'companies' }],
                })
              }
            >
              Open link
            </button>
          )}
          <button
            onClick={() => change({ company: '', search: filters.search })}
          >
            Back to calendar
          </button>
        </section>
      ) : (
        <>
          <input
            aria-label='Search'
            value={filters.search}
            onChange={(event) =>
              change({ ...filters, search: event.target.value })
            }
          />
          <button
            onClick={() =>
              change({ ...filters, taskId: 'original-appointment' })
            }
          >
            Open appointment
          </button>
        </>
      )}
    </>
  );
}

it('resumes a root appointment in its own workspace without resuming nested records or storing keys in the URL', async () => {
  const router = createMemoryRouter([{ path: '/', Component: Workspace }]);
  render(<RouterProvider router={router} />);
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole('button', { name });
  const search = () => screen.getByRole('textbox', { name: 'Search' });
  const appointment = () =>
    screen.queryByRole('heading', { name: 'Authorized appointment' });
  await user.type(search(), 'Local calendar filter');
  await user.click(button('Open appointment'));
  await user.click(button('Open link'));
  await user.click(button('Switch'));
  expect(appointment()).toBeNull();
  expect(search()).toHaveValue('');
  await user.click(button('Switch'));
  expect(appointment()).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Linked original' })).toBeNull();
  expect(JSON.stringify(router.state.location)).not.toMatch(
    /hidden-company|original-appointment|Local calendar filter/,
  );
  await user.click(button('Back to calendar'));
  expect(search()).toHaveValue('Local calendar filter');
  await user.click(button('Open appointment'));
  act(() => withdrawTrialAccess('first'));
  expect(appointment()).toBeNull();
  expect(search()).toHaveValue('');
});
