import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../../client/components/ui/tooltip.js';
import { PrepPanel, PrepStatus, type PrepEntry } from '../../client/components/crm/task-preparation.js';
import type { CrmRecord } from '../../client/components/crm/api.js';

const state = vi.hoisted(() => ({ api: vi.fn(), latest: vi.fn(), refresh: vi.fn(), user: 'rep', scope: 'original' }));

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<typeof import('../../client/components/crm/api.js')>()),
  useCrmApi: () => state.api,
  useCrmQuery: state.latest,
  useRefresh: () => state.refresh,
  useCrmScopeKey: () => ['crm', state.user, state.scope],
  useMetadata: () => ({
    data: {
      userId: state.user,
      users: [],
      assistant: true,
      permissions: { tasks: { update: { fields: ['dueAt'] } } },
      settings: { timeZone: 'Europe/Berlin' },
    },
  }),
  useCrmText: () => ({ text: (key: string) => key, language: 'en-US' }),
}));

vi.mock('../../client/components/crm/work-agent-name.js', () => ({
  useWorkAgentName: () => null,
  useAgentWords: () => (_entity: string, _key: string, fallback: string) => fallback,
}));
vi.mock('../../client/components/crm/agent-chat/discuss-button.js', () => ({
  DiscussButton: () => null,
}));

const entry: PrepEntry = {
  id: 'draft-1',
  status: 'pending',
  recordId: 'task-1',
  createdAt: '2027-01-20T14:00:00Z',
  ai: { result: {
    summary: 'Synthetische Vorbereitung',
    brief: '',
    people: [], company: null, questions: [], bring: [], risks: [], agenda: [],
  } },
};

const task: CrmRecord = {
  id: 'task-1', name: 'Synthetische Aufgabe', ownerId: 'lead', createdById: 'lead',
  createdAt: '2027-01-20T13:00:00Z', updatedAt: '2027-01-20T13:00:00Z',
  internalParticipants: ['rep'], status: 'open', companyId: 'company-1',
};

beforeEach(() => {
  state.api.mockReset();
  state.latest.mockReset();
  state.user = 'rep';
  state.scope = 'original';
});

it('lets a participant dismiss without granting description edits, then retires the card and active request on context change', async () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  let resolve: () => void = () => undefined;
  state.api.mockImplementation(() => new Promise<void>((complete) => { resolve = complete; }));
  const tree = () => (
    <TooltipProvider>
      <PrepPanel
        entry={entry}
        task={task}
        onChanged={onChanged}
      />
    </TooltipProvider>
  );
  const view = render(tree());
  expect(screen.getByText('Synthetische Vorbereitung')).toBeVisible();
  expect(screen.getByRole('button', { name: 'taskPrep.accept' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'evaluation.dismiss' }));
  expect(state.api).toHaveBeenCalledOnce();
  const signal = state.api.mock.calls[0]?.[4] as AbortSignal;
  expect(signal.aborted).toBe(false);

  state.user = 'other';
  state.scope = 'changed';
  view.rerender(tree());
  expect(screen.queryByText('Synthetische Vorbereitung')).toBeNull();
  expect(signal.aborted).toBe(true);
  await act(async () => resolve());
  expect(onChanged).not.toHaveBeenCalled();
});

it('retires the preparation link after a failed read and retries the read without starting a preparation', async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  const refetch = vi.fn();
  state.latest.mockReturnValue({ data: entry, refetch });
  const tree = () => <TooltipProvider><PrepStatus task={task} onOpen={onOpen} /></TooltipProvider>;
  const view = render(tree());
  const open = screen.getByRole('button', { name: /taskPrep.ask ·/ });
  await user.click(open);
  expect(onOpen).toHaveBeenCalledWith(entry.id);

  state.latest.mockReturnValue({ data: entry, isError: true, error: new Error('access lost'), refetch });
  view.rerender(tree());
  expect(screen.queryByRole('button', { name: /taskPrep.ask ·/ })).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'globalSearch.retry' }));
  expect(refetch).toHaveBeenCalledOnce();
  expect(state.api).not.toHaveBeenCalled();
});
