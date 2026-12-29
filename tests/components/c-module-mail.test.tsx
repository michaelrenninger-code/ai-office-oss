import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type {
  AssignedMail,
  AssignedMailSource,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import type { ModuleRow } from '../../client/c-modules.js';
import { blankProfile } from '../../client/c-transfer.js';
import enUS from '../../client/locales/en-US.js';
import { ModuleMail } from '../../client/pages/profile-preview/ModuleMail.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmText: () => ({ language: 'de-DE' }),
}));

const source: AssignedMailSource = {
  profileId: 'private-profile',
  id: 'mail-exact',
  account: 'mailbox-1',
  revision: 'mail-revision-1',
};
const profile: Profile = {
  ...blankProfile,
  id: source.profileId,
  revision: 1,
  name: 'Synthetische Privatpost',
  accounts: [source.account],
  draft: false,
  personalOnly: true,
};
const row: ModuleRow = {
  id: source.id,
  name: 'Alter Listenbetreff',
  account: 'postfach@example.test',
  mailSource: source,
};
const original: AssignedMail = {
  ...source,
  sender: 'Synthetischer Absender',
  address: 'sender@example.test',
  subject: 'Bestätigter Originalbetreff',
  received: '2027-01-05T10:00:00Z',
  alias: 'zuordnung@example.test',
  body: 'Synthetischer Nachrichtentext\n<a href="https://inert.example.test">Nur Klartext</a>',
  ambiguous: false,
  profile: { id: profile.id, name: profile.name },
  actions: [],
};

async function renderMail(
  load = vi
    .fn<NonNullable<OfficeClient['assignedMail']>>()
    .mockResolvedValue(original),
) {
  const api = { assignedMail: load } as OfficeClient;
  const element = (selected: ModuleRow = row) => (
    <ModuleMail api={api} profile={profile} id={source.id} row={selected} />
  );
  const mounted = await renderWithApp(element(), {
    namespace: 'crm',
    namespaces: { crm: enUS },
  });
  return {
    load,
    api,
    showRow: (selected: ModuleRow) => mounted.rerender(element(selected)),
  };
}

it('loads the authorized original by its exact source and displays only confirmed metadata and plain text', async () => {
  const { load } = await renderMail();
  expect(
    await screen.findByRole('heading', { name: original.subject }),
  ).toBeVisible();
  expect(load).toHaveBeenCalledExactlyOnceWith(source);
  expect(
    screen.getByText('Synthetischer Absender · sender@example.test'),
  ).toBeVisible();
  expect(screen.getByText('postfach@example.test')).toBeVisible();
  expect(screen.getByText('zuordnung@example.test')).toBeVisible();
  expect(screen.getByText(/05\.01\.2027/u)).toBeVisible();
  expect(
    screen.getByText(/Synthetischer Nachrichtentext.*Nur Klartext/u),
  ).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Anhänge' })).toBeNull();
  expect(screen.queryByText(row.name)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it.each([
  { id: 'other-message' },
  { account: 'foreign-account' },
  { revision: 'other-revision' },
  { profile: { id: 'wrong-profile', name: 'Fremdes Profil' } },
])(
  'drops metadata and content when the returned identity differs: %j',
  async (different) => {
    const load = vi
      .fn<NonNullable<OfficeClient['assignedMail']>>()
      .mockResolvedValue({ ...original, ...different });
    await renderMail(load);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'nicht verfügbar',
    );
    expect(
      screen.queryByRole('heading', { name: original.subject }),
    ).toBeNull();
    expect(screen.queryByText(/Synthetischer Nachrichtentext/u)).toBeNull();
    expect(screen.queryByText('postfach@example.test')).toBeNull();
  },
);

it('clears the previous original while access is being checked and after a 403', async () => {
  const { load, showRow } = await renderMail();
  expect(
    await screen.findByRole('heading', { name: original.subject }),
  ).toBeVisible();
  const reread = Promise.withResolvers<AssignedMail>();
  load.mockReturnValueOnce(reread.promise);
  showRow({ ...row });
  expect(screen.queryByRole('heading', { name: original.subject })).toBeNull();
  expect(screen.queryByText('postfach@example.test')).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => reread.reject({ status: 403 }));
  expect(await screen.findByRole('alert')).toHaveTextContent('nicht verfügbar');
  expect(screen.queryByText(/Synthetischer Nachrichtentext/u)).toBeNull();
});

it('ignores a pending original after source withdrawal and refuses a foreign profile source', async () => {
  const pending = Promise.withResolvers<AssignedMail>();
  const { load, showRow } = await renderMail(
    vi.fn().mockReturnValueOnce(pending.promise),
  );
  expect(load).toHaveBeenCalledExactlyOnceWith(source);
  showRow({ ...row, mailSource: undefined });
  await act(async () => pending.resolve(original));
  expect(await screen.findByRole('alert')).toHaveTextContent('nicht verfügbar');
  expect(screen.queryByRole('heading', { name: original.subject })).toBeNull();
  showRow({ ...row, mailSource: { ...source, profileId: 'wrong-profile' } });
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Synthetischer Nachrichtentext/u)).toBeNull();
});

it('does not render a late original or attachment metadata after access is withdrawn', async () => {
  const pending = Promise.withResolvers<AssignedMail>();
  await renderMail(vi.fn().mockReturnValueOnce(pending.promise));
  act(() => withdrawTrialAccess(profile.id));
  await act(async () =>
    pending.resolve({
      ...original,
      attachments: [{ id: 'hidden', name: 'Verborgene Datei.pdf', size: 12 }],
    }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('nicht verfügbar');
  expect(screen.queryByText('Verborgene Datei.pdf')).toBeNull();
  expect(screen.queryByText(/Synthetischer Nachrichtentext/u)).toBeNull();
});
