import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@nocobase/app-client';
import { afterEach, expect, it, vi } from 'vitest';
import type { AssignedMail, OfficeClient } from '../../client/c-contract.js';
import type { ModuleRow } from '../../client/c-modules.js';
import { blankProfile } from '../../client/c-transfer.js';
import { ModuleMail } from '../../client/pages/profile-preview/ModuleMail.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmText: () => ({ language: 'en-US' }),
}));
vi.mock('../../client/components/loading.js', () => ({
  Loading: ({ label }: { label: string }) => <p role='status'>{label}</p>,
}));

const source = {
  id: 'm',
  profileId: 'p',
  account: 'mailbox',
  revision: 'current',
};
const profile = {
  ...blankProfile,
  id: 'p',
  name: 'Profile',
  draft: false,
  accounts: ['mailbox'],
};
const row = { id: 'm', account: 'mailbox', mailSource: source } as ModuleRow;
const message = {
  ...source,
  profile: { id: 'p', name: 'Profile' },
  subject: 'Authorized original',
  body: 'Synthetic original text',
} as AssignedMail;

function show(load: NonNullable<OfficeClient['assignedMail']>) {
  const api = { assignedMail: load } as OfficeClient;
  return render(
    <ModuleMail api={api} profile={profile} id={source.id} row={row} />,
  );
}
afterEach(cleanup);

it('retries the same original after a transport failure and keeps the selected source', async () => {
  const load = vi
    .fn()
    .mockRejectedValueOnce(Error('temporary'))
    .mockResolvedValueOnce(message);
  const user = userEvent.setup();
  show(load);
  await screen.findByRole('alert');
  const retry = screen.getByRole('button', {
    name: 'Check the original message again',
  });
  await user.click(retry);
  const title = await screen.findByRole('heading', {
    name: 'Authorized original',
  });
  expect(title).toHaveFocus();
  expect(screen.getByText('Synthetic original text')).toBeVisible();
  expect(load.mock.calls).toEqual([[source], [source]]);
});

it('withdraws an in-flight original and refuses to recover it after authorization is removed', async () => {
  const delayed = Promise.withResolvers<AssignedMail>();
  const load = vi
    .fn()
    .mockReturnValueOnce(delayed.promise)
    .mockRejectedValueOnce(
      new ApiClientError('Forbidden', {
        status: 403,
        method: 'POST',
        url: '/workspace/profileDesk',
      }),
    );
  const user = userEvent.setup();
  show(load);
  await screen.findByRole('status');
  act(() => withdrawTrialAccess(profile.id));
  await act(async () => delayed.resolve(message));
  expect(screen.queryByText('Synthetic original text')).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Check the original message again' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'unavailable in this work profile',
  );
  expect(
    screen.queryByRole('button', { name: 'Check the original message again' }),
  ).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});

it('does not pull focus away from the work list when a retried original arrives late', async () => {
  const delayed = Promise.withResolvers<AssignedMail>();
  const load = vi
    .fn()
    .mockRejectedValueOnce(Error('temporary'))
    .mockReturnValueOnce(delayed.promise);
  const api = { assignedMail: load } as OfficeClient;
  const user = userEvent.setup();
  render(
    <>
      <button>Work list</button>
      <ModuleMail api={api} profile={profile} id={source.id} row={row} />
    </>,
  );
  await screen.findByRole('alert');
  await user.click(
    screen.getByRole('button', { name: 'Check the original message again' }),
  );
  const back = screen.getByRole('button', { name: 'Work list' });
  back.focus();
  await act(async () => delayed.resolve(message));
  expect(await screen.findByText('Synthetic original text')).toBeVisible();
  expect(back).toHaveFocus();
});
