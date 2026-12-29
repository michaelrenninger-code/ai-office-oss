import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { expect, it, vi } from 'vitest';
import { TrialHistory } from '../../client/pages/settings/office-trial-history.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { chooseTransferValue } from './helpers/transfer-select.js';

it('opens a historical result with the keyboard and returns focus through both levels', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  version.revision = 7;
  const history = vi.fn(() => ({
    data: [
      {
        eventId: 'event-a',
        status: 'completed',
        at: '2026-12-01T10:00:00Z',
        reason: 'Matched order',
        outputs: [{ goal: 'O1', channel: 'Display', text: '15 pieces' }],
      },
      {
        eventId: 'event-b',
        status: 'blocked',
        at: '2026-11-30T10:00:00Z',
        reason: 'Missing source',
        outputs: [],
      },
    ],
  }));
  await renderWithApp(<TrialHistory version={version} current={false} />, {
    locale: 'en-US',
    fetch: answerApi(({ method, path }) => {
      expect(method).toBe('GET');
      return path === 'users/me/preferences' ? { data: {} } : history();
    }),
  });
  const open = screen.getByRole('button', { name: 'Open test history' });
  await user.click(open);
  const panel = await screen.findByRole('region', { name: 'Recent test runs' });
  expect(within(panel).getByText(/V7 · Superseded/)).toBeVisible();
  const first = within(panel).getByRole('button', {
    name: /Successful.*Matched order/,
  });
  first.focus();
  await user.keyboard('{Enter}');
  expect(first).toHaveAttribute('aria-expanded', 'true');
  expect(within(panel).getByText('Display · 15 pieces')).toBeVisible();
  expect(
    within(panel).getByRole('button', { name: /Blocked.*Missing source/ }),
  ).toHaveAttribute('aria-expanded', 'false');
  await user.click(
    within(panel).getByRole('button', { name: 'Back to test run' }),
  );
  expect(first).toHaveFocus();
  expect(first).toHaveAttribute('aria-expanded', 'false');
  await user.click(
    within(panel).getByRole('button', { name: 'Close test history' }),
  );
  expect(open).toHaveFocus();
  expect(screen.queryByRole('region', { name: 'Recent test runs' })).toBeNull();
  expect(history).toHaveBeenCalledTimes(1);
});

it('allows a failed history read to be retried and displays an empty version', async () => {
  const user = userEvent.setup();
  const history = vi
    .fn()
    .mockReturnValueOnce(new Response(null, { status: 503 }))
    .mockReturnValueOnce({ data: [] });
  await renderWithApp(<TrialHistory version={fresh('chat')} />, {
    locale: 'en-US',
    fetch: answerApi(({ path }) =>
      path === 'users/me/preferences' ? { data: {} } : history(),
    ),
  });
  await user.click(screen.getByRole('button', { name: 'Open test history' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load the test history.',
  );
  await user.click(screen.getByRole('button', { name: 'Open test history' }));
  expect(await screen.findByText('No test runs yet.')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('filters by outcome and returns from detail and history with Escape', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  await renderWithApp(<TrialHistory version={version} />, {
    locale: 'en-US',
    fetch: answerApi(({ path, query }) => {
      if (path === 'users/me/preferences') return { data: {} };
      expect(query).toMatchObject({
        profileId: version.definition.profileId,
        revision: String(version.revision),
        flowId: version.flowId,
      });
      return {
        data: [
          {
            eventId: 'stopped',
            status: 'blocked',
            at: '2026-12-01T10:00:00Z',
            reason: 'Missing source',
            outputs: [],
          },
          {
            eventId: 'done',
            status: 'completed',
            at: '2026-12-01T09:00:00Z',
            reason: 'Read complete',
            outputs: [],
          },
        ],
      };
    }),
  });
  const opener = screen.getByRole('button', { name: 'Open test history' });
  await user.click(opener);
  const panel = await screen.findByRole('region', { name: 'Recent test runs' });
  const outcome = within(panel).getByRole('combobox', { name: 'Test outcome' });
  await chooseTransferValue(user, outcome, 'ignored');
  expect(within(panel).getByRole('status')).toHaveTextContent(
    'No test runs match this filter.',
  );
  await chooseTransferValue(user, outcome, 'blocked');
  const detail = within(panel).getByRole('button', { name: /Missing source/ });
  expect(within(panel).queryByText('Read complete')).toBeNull();
  detail.focus();
  await user.keyboard('{Enter}');
  expect(detail).toHaveAttribute('aria-expanded', 'true');
  await user.keyboard('{Escape}');
  expect(detail).toHaveFocus();
  expect(within(panel).getByText('Missing source')).toBeVisible();
  expect(detail).toHaveAttribute('aria-expanded', 'false');
  await user.keyboard('{Escape}');
  expect(opener).toHaveFocus();
  expect(panel).not.toBeInTheDocument();
});

it('drops an in-flight history response and requires a new read after withdrawal', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  const requested = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let reads = 0;
  await renderWithApp(<TrialHistory version={version} />, {
    locale: 'en-US',
    fetch: answerApi(async ({ path }) => {
      if (path === 'users/me/preferences') return { data: {} };
      reads++;
      if (reads > 1) return new Response(null, { status: 403 });
      requested.resolve();
      await gate.promise;
      return {
        data: [
          {
            eventId: 'private',
            status: 'completed',
            at: '2026-12-01T10:00:00Z',
            reason: 'Private evidence',
            outputs: [],
          },
        ],
      };
    }),
  });

  await user.click(screen.getByRole('button', { name: 'Open test history' }));
  await requested.promise;
  await act(async () => {
    withdrawTrialAccess(version.definition.profileId);
    gate.resolve();
    await gate.promise;
  });
  expect(screen.queryByText('Private evidence')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Open test history' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load the test history.',
  );
  expect(reads).toBe(2);
  expect(screen.queryByText('Private evidence')).toBeNull();
});

it('closes a displayed original on revision change and reads only the new history', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  let reads = 0;
  const view = await renderWithApp(<TrialHistory version={version} />, {
    locale: 'en-US',
    fetch: answerApi(({ path }) => {
      if (path === 'users/me/preferences') return { data: {} };
      reads++;
      return reads > 1
        ? { data: [] }
        : {
            data: [
              {
                eventId: 'private-original',
                status: 'completed',
                at: '2026-12-01T10:00:00Z',
                reason: 'Visible original',
                outputs: [],
              },
            ],
          };
    }),
  });
  const opener = () =>
    screen.getByRole('button', { name: 'Open test history' });
  await user.click(opener());
  expect(await screen.findByText('Visible original')).toBeVisible();

  view.rerender(
    <TrialHistory version={{ ...version, revision: version.revision + 1 }} />,
  );
  expect(screen.queryByText('Visible original')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Recent test runs' })).toBeNull();
  await user.click(opener());
  expect(await screen.findByText('No test runs yet.')).toBeVisible();
  expect(reads).toBe(2);
});

it('paginates by event, restores the heading and drops the open page on withdrawal', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  const cursor = '00000000-0000-4000-8000-000000000022';
  const seen: string[] = [];
  await renderWithApp(<TrialHistory version={version} />, {
    locale: 'en-US',
    fetch: answerApi(({ path, query }) => {
      if (path === 'users/me/preferences') return { data: {} };
      const before = String(query.beforeEventId ?? '');
      seen.push(before ?? '');
      return {
        data: [
          {
            eventId: before ? 'earlier' : cursor,
            at: '2026-12-01T10:00:00Z',
            status: 'completed',
            reason: before ? 'Earlier' : 'Latest',
            outputs: [],
            hasOlder: !before,
          },
        ],
      };
    }),
  });
  await user.click(screen.getByRole('button', { name: 'Open test history' }));
  const older = await screen.findByRole('button', { name: 'Older runs' });
  older.focus();
  await user.keyboard('{Enter}');
  const newer = await screen.findByRole('button', { name: 'Newer runs' });
  expect(
    screen.getByRole('heading', { name: 'Recent test runs' }),
  ).toHaveFocus();
  expect(screen.getByRole('button', { name: /Earlier/ })).toBeVisible();
  await user.click(newer);
  await screen.findByRole('button', { name: 'Older runs' });
  expect(seen).toEqual(['', cursor, '']);
  act(() => withdrawTrialAccess(version.definition.profileId));
  expect(screen.queryByRole('button', { name: /Latest/ })).toBeNull();
});
