import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Metadata } from '../../client/components/crm/api.js';
import { TaskAdoption } from '../../client/components/crm/task-adoption.js';

const state = vi.hoisted(() => ({ api: vi.fn(), user: 'owner' }));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useLiveSessionUserId: () => state.user,
  useCrmApi: () => state.api,
  useCrmText: () => ({ language: 'de-DE' }),
}));

const task = {
  id: 'hv15-task',
  ownerId: 'owner',
  name: 'Synthetische Altaufgabe',
  status: 'open',
  dueAt: '2090-10-10T12:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
};
const meta = {
  userId: 'owner',
  settings: { timeZone: 'Europe/Berlin' },
  permissions: {
    tasks: { read: { fields: '*' }, update: { fields: ['dueAt'] } },
  },
} as Metadata;
const result = {
  taskId: task.id,
  ownerId: task.ownerId,
  name: task.name,
  dueAt: task.dueAt,
  updatedAt: task.updatedAt,
  active: false,
};
const token = '11111111-1111-4111-8111-111111111111';
const nextToken = '22222222-2222-4222-8222-222222222222';
const openLabel = 'Erinnerungen prüfen';
const approveLabel = 'Übernehmen und Erinnerungen aktivieren';

beforeEach(() => {
  state.user = 'owner';
  state.api.mockReset();
});
afterEach(cleanup);

it('offers the control only on an eligible owner’s open imported task', () => {
  const view = render(
    <TaskAdoption task={{ ...task, id: 'native' }} meta={meta} />,
  );
  expect(screen.queryByRole('button', { name: openLabel })).toBeNull();
  view.rerender(
    <TaskAdoption task={{ ...task, status: 'completed' }} meta={meta} />,
  );
  expect(screen.queryByRole('button', { name: openLabel })).toBeNull();
  view.rerender(
    <TaskAdoption
      task={{ ...task, ownerId: 'other', internalParticipants: ['owner'] }}
      meta={meta}
    />,
  );
  expect(screen.queryByRole('button', { name: openLabel })).toBeNull();
  view.rerender(
    <TaskAdoption
      task={task}
      meta={{
        ...meta,
        permissions: {
          ...meta.permissions,
          tasks: { read: { fields: '*' }, update: false },
        },
      }}
    />,
  );
  expect(screen.queryByRole('button', { name: openLabel })).toBeNull();
  view.rerender(<TaskAdoption task={task} meta={meta} />);
  expect(screen.getByRole('button', { name: openLabel })).toBeVisible();
  expect(state.api).not.toHaveBeenCalled();
});

it('supports keyboard review and confirmation, lost-response retry and a separate revocation', async () => {
  const user = userEvent.setup();
  state.api
    .mockResolvedValueOnce({ data: { ...result, token } })
    .mockRejectedValueOnce(new Error('synthetic interruption'))
    .mockResolvedValueOnce({ data: { ...result, active: true } })
    .mockResolvedValueOnce({
      data: { ...result, active: true, token: nextToken },
    })
    .mockResolvedValueOnce({ data: result });
  render(<TaskAdoption task={task} meta={meta} />);

  await user.tab();
  expect(screen.getByRole('button', { name: openLabel })).toHaveFocus();
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog', {
    name: 'Erinnerungen für importierte Aufgabe',
  });
  const approve = await within(dialog).findByRole('button', {
    name: approveLabel,
  });
  expect(within(dialog).getByText(task.name)).toBeVisible();
  expect(state.api.mock.calls[0]?.slice(0, 3)).toEqual([
    'tasks/adoptionPreview',
    'POST',
    { taskId: task.id },
  ]);
  expect(state.api).toHaveBeenCalledTimes(1);

  approve.focus();
  await user.keyboard('{Enter}');
  expect(await within(dialog).findByRole('alert')).toBeVisible();
  await user.click(approve);
  expect(
    await within(dialog).findByText('Erinnerungen sind aktiviert.'),
  ).toBeVisible();
  const [, first, repeat] = state.api.mock.calls;
  expect(first?.slice(0, 4)).toEqual(repeat?.slice(0, 4));
  expect(repeat?.[2]).toEqual({
    taskId: task.id,
    action: 'activate',
    token,
    confirmed: true,
  });

  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: openLabel }));
  await user.click(
    await screen.findByRole('button', { name: 'Übernahme widerrufen' }),
  );
  expect(
    await screen.findByText('Erinnerungen sind deaktiviert.'),
  ).toBeVisible();
  expect(state.api.mock.calls.at(-1)?.[2]).toEqual({
    taskId: task.id,
    action: 'revoke',
    token: nextToken,
    confirmed: true,
  });
});

it('discards a delayed preview when the live user changes', async () => {
  const user = userEvent.setup();
  let resolve!: (value: { data: typeof result & { token: string } }) => void;
  state.api.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = render(<TaskAdoption task={task} meta={meta} />);
  await user.click(screen.getByRole('button', { name: openLabel }));
  expect(screen.getByRole('status')).toHaveTextContent(
    'Aufgabenstand wird geprüft',
  );
  const signal = state.api.mock.calls[0]?.[4] as AbortSignal;
  state.user = 'other';
  view.rerender(<TaskAdoption task={task} meta={meta} />);
  expect(signal.aborted).toBe(true);
  await act(async () => resolve({ data: { ...result, token } }));
  expect(screen.queryByRole('button', { name: approveLabel })).toBeNull();
  expect(screen.queryByText(task.name)).toBeNull();
});
