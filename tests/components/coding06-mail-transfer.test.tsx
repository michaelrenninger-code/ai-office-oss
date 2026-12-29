import { chooseTransferValue } from './helpers/transfer-select.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MailTransfer } from '../../client/components/crm/mail-transfer.js';
import { mailTransferText } from '../../client/locales/crm/mail-transfer.js';

const env = vi.hoisted(() => ({
  api: vi.fn(),
  can: true,
  owner: 'operator',
  session: 'local-session',
  revision: 1,
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useAuthorizationRevision: () => env.revision,
  useCan: () => ({ can: env.can }),
}));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => env.session,
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmApi: () => env.api,
  useLiveSessionUserId: () => env.owner,
}));

const endpoint = 'officeMail/privateTransfer';
const profile = {
  id: '4718e1ae-b6d1-4482-bc34-e7a74785907f',
  name: 'Synthetisches Privatprofil',
  revision: 6,
  accounts: [{ id: 'local-account', address: 'archive@example.test' }],
};
const runId = 'c508d499-14ef-4443-87e0-494347402af4';
const b = 'b'.repeat(64);
const c = 'c'.repeat(64);
const raw =
  'From: sender@example.test\r\nTo: archive@example.test\r\nDate: 16 Jan 2026 10:00:00 +0000\r\nSubject: Synthetic local message\r\n\r\nSynthetic body\r\n';
const bytes = raw.length * 2;
const row = {
  source: 'local',
  year: '2026',
  direction: 'inbound',
  found: 2,
  balance: {
    new: 1,
    exactDuplicates: 1,
    conflicts: 0,
    unreadable: 0,
    outstanding: 0,
  },
  attachments: 0,
  missing: 0,
  spam: 0,
  relevant: 2,
  unassigned: 0,
};
const checked = {
  c,
  recovery: { restored: true, previous: null },
  assessment: {
    reconciled: true,
    report: {
      found: 2,
      distinctPayloads: 1,
      payloadBytes: raw.length,
      countsMatch: true,
      unresolvedOrigins: 0,
      totals: [row],
    },
  },
};
const selection = {
  profileId: profile.id,
  revision: profile.revision,
  accountId: profile.accounts[0].id,
  source: 'local',
  folder: 'Post 2026',
  direction: 'inbound',
  year: 2026,
  purpose: 'private-archive',
  processing: 'inventory-and-isolated-dry-run',
  confirm: true,
};
const plan = {
  runId,
  b,
  preview: {
    request: selection,
    owner: 'operator',
    profile: profile.name,
    readers: ['operator'],
    labels: [{ id: 'label-a', name: 'Synthetische Kontaktart', active: true }],
    storage: 'local-only',
    filter: 'none',
    providerChanges: false,
    model: 'original-eml-with-origins',
    views: ['year', 'direction'],
    count: 2,
    distinct: 1,
    bytes,
    coverage: 'unverified',
    runId,
  },
};

const fixtureResponse = async (
  _path: string,
  _method: string,
  input: { action: string },
) => {
  if (input.action === 'sources') return { data: { profiles: [profile] } };
  if (input.action === 'preview') return { data: plan };
  if (input.action === 'approveB') return { data: checked };
  if (input.action === 'approveC') return { data: { runId, previous: null } };
  throw Error('Unexpected mocked request');
};

beforeEach(() => {
  env.api.mockReset().mockImplementation(fixtureResponse);
  env.can = true;
  env.owner = 'operator';
  env.session = 'local-session';
  env.revision = 1;
});

afterEach(() => vi.useRealTimers());

async function setup(locale = 'de-DE') {
  const t = mailTransferText(locale);
  const user = userEvent.setup({ applyAccept: false });
  const tree = () => (
    <div style={{ width: 320 }}>
      <MailTransfer />
    </div>
  );
  const app = await renderWithApp(tree(), { locale });
  const trigger = () => screen.getByRole('button', { name: t('title') });
  const button = (name: Parameters<typeof t>[0]) =>
    screen.getByRole('button', { name: t(name) });
  const input = (name: Parameters<typeof t>[0]) =>
    screen.getByRole('textbox', { name: t(name) });
  const choose = (name: Parameters<typeof t>[0]) =>
    screen.getByRole('combobox', { name: t(name) });
  const consent = (name: 'consent' | 'consentC') =>
    screen.getByRole('checkbox', { name: t(name) });
  async function sources() {
    await user.click(trigger());
    await user.click(button('choose'));
    await screen.findByRole('combobox', { name: t('profile') });
  }
  async function fill() {
    await chooseTransferValue(user, choose('profile'), profile.id);
    await chooseTransferValue(user, choose('account'), profile.accounts[0].id);
    await user.type(input('folder'), 'Post 2026');
    await user.type(input('year'), '2026');
    await chooseTransferValue(user, choose('direction'), 'inbound');
    await user.upload(screen.getByLabelText(t('files')), [
      new File([raw], 'eins.eml'),
      new File([raw], 'zwei.eml'),
    ]);
  }
  async function preview() {
    await user.click(consent('consent'));
    await user.click(button('prepare'));
    await screen.findByRole('heading', { name: t('preview') });
  }
  async function dryRun() {
    await user.click(button('approveB'));
    await screen.findByRole('heading', { name: t('assessment') });
  }
  return {
    t,
    user,
    trigger,
    button,
    input,
    choose,
    consent,
    sources,
    fill,
    preview,
    dryRun,
    rerender: () => app.rerender(tree()),
  };
}

it('separately opens sources, submits an authorized B preview, assesses the local dry run, and confirms C', async () => {
  const {
    t,
    user,
    trigger,
    button,
    input,
    choose,
    consent,
    fill,
    preview,
    dryRun,
  } = await setup();
  expect(env.api).not.toHaveBeenCalled();
  await user.click(trigger());
  expect(screen.queryByRole('combobox', { name: t('profile') })).toBeNull();
  expect(env.api).not.toHaveBeenCalled();
  await user.click(button('choose'));
  const profilePicker = await screen.findByRole('combobox', {
    name: t('profile'),
  });
  expect(profilePicker).toHaveAttribute('data-value', '');
  expect(choose('account')).toHaveAttribute('data-value', '');
  expect(input('year')).toHaveValue('');
  expect(button('prepare')).toBeDisabled();
  expect(env.api.mock.calls[0].slice(0, 3)).toEqual([
    endpoint,
    'POST',
    { action: 'sources', expectedUserId: 'operator' },
  ]);
  await fill();
  expect(button('prepare')).toBeDisabled();
  expect(env.api).toHaveBeenCalledTimes(1);
  await preview();
  expect(env.api.mock.calls[1][2]).toEqual({
    action: 'preview',
    expectedUserId: 'operator',
    selection,
    files: [
      { name: 'eins.eml', base64: btoa(raw) },
      { name: 'zwei.eml', base64: btoa(raw) },
    ],
  });
  expect(screen.queryByText('Synthetic body')).toBeNull();
  expect(screen.getByText('Synthetische Kontaktart · Aktiv')).toBeVisible();
  expect(screen.getByText('Nur Eigentümer')).toBeVisible();
  expect(screen.queryByRole('button', { name: t('approveC') })).toBeNull();
  await dryRun();
  expect(env.api.mock.calls[2][2]).toEqual({
    action: 'approveB',
    expectedUserId: 'operator',
    runId,
    b,
    confirm: true,
  });
  expect(
    screen.getByText('Wiederherstellung im isolierten Trockenlauf geprüft.'),
  ).toBeVisible();
  expect(
    screen.getByText('Exakte Duplikate').nextElementSibling,
  ).toHaveTextContent('1');
  expect(button('approveC')).toBeDisabled();
  await user.click(consent('consentC'));
  await user.click(button('approveC'));
  expect(
    await screen.findByRole('heading', { name: t('success') }),
  ).toBeVisible();
  expect(env.api.mock.calls[3][2]).toEqual({
    action: 'approveC',
    expectedUserId: 'operator',
    runId,
    c,
    confirm: true,
  });
  expect(screen.getByRole('status')).toHaveTextContent(runId);
  const keys = env.api.mock.calls.map((call) => call[3]);
  expect(new Set(keys).size).toBe(4);
  keys.forEach((key) =>
    expect(key).toMatch(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u),
  );
});

it('retains the local draft on return while invalidating the old B and C approvals', async () => {
  const { user, button, input, consent, sources, fill, preview, dryRun } =
    await setup();
  await sources();
  await fill();
  await preview();
  await dryRun();
  await user.click(consent('consentC'));
  await user.click(button('back'));
  expect(input('folder')).toHaveValue('Post 2026');
  expect(input('year')).toHaveValue('2026');
  expect(screen.getByText(/Gefunden 2/)).toBeVisible();
  expect(consent('consent')).not.toBeChecked();
  expect(button('prepare')).toBeDisabled();
  expect(
    screen.queryByRole('button', { name: 'C bestätigen und lokal aktivieren' }),
  ).toBeNull();
  expect(env.api.mock.calls.map((call) => call[2].action)).toEqual([
    'sources',
    'preview',
    'approveB',
  ]);
});

it('does not make a preview request for wrong UTC year, folder paths or oversized EML files', async () => {
  const { t, user, button, input, consent, sources, fill } = await setup();
  await sources();
  await fill();
  await user.clear(input('folder'));
  await user.type(input('folder'), '../privat');
  await user.click(consent('consent'));
  expect(button('prepare')).toBeDisabled();
  await user.clear(input('folder'));
  await user.type(input('folder'), 'Post 2026');
  await user.clear(input('year'));
  await user.type(input('year'), '21000');
  await user.click(consent('consent'));
  expect(button('prepare')).toBeDisabled();
  await user.clear(input('year'));
  await user.type(input('year'), '2026');
  await user.upload(
    screen.getByLabelText(t('files')),
    new File([new Uint8Array(512 * 1024 + 1)], 'gross.eml'),
  );
  await user.click(consent('consent'));
  expect(button('prepare')).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Prüfe EML-Format');
  expect(env.api).toHaveBeenCalledTimes(1);
});

it('does not expose C if the dry-run balance or recovery is unverified', async () => {
  const { t, sources, fill, preview, dryRun } = await setup();
  env.api.mockImplementation(async (...args) =>
    args[2].action === 'approveB'
      ? { data: { ...checked, recovery: { restored: false, previous: null } } }
      : fixtureResponse(args[0], args[1], args[2]),
  );
  await sources();
  await fill();
  await preview();
  await dryRun();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Bilanz oder Rückweg ist ungeklärt',
  );
  expect(screen.queryByRole('button', { name: t('approveC') })).toBeNull();
  expect(env.api).toHaveBeenCalledTimes(3);
});

it('rechecks a C receipt with a different previous archive using the original UUID and exact request', async () => {
  const { t, user, button, consent, sources, fill, preview, dryRun } =
    await setup();
  await sources();
  await fill();
  await preview();
  await dryRun();
  env.api.mockResolvedValueOnce({ data: { runId, previous: profile.id } });
  await user.click(consent('consentC'));
  await user.click(button('approveC'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Ergebnis dieser Bestätigung ist unklar',
  );
  expect(screen.queryByRole('heading', { name: t('success') })).toBeNull();
  expect(button('approveC')).toBeDisabled();
  await user.click(button('retry'));
  expect(
    await screen.findByRole('heading', { name: t('success') }),
  ).toBeVisible();
  expect(env.api.mock.calls[4].slice(0, 4)).toEqual(
    env.api.mock.calls[3].slice(0, 4),
  );
});

it('aborts the old source lookup on same-user session change and gates all inputs before new verified sources', async () => {
  const pending = Promise.withResolvers<{
    data: { profiles: (typeof profile)[] };
  }>();
  env.api.mockReturnValueOnce(pending.promise);
  const { user, trigger, button, rerender } = await setup();
  await user.click(trigger());
  await user.click(button('choose'));
  const signal = env.api.mock.calls[0][4] as AbortSignal;
  env.session = 'replacement-session';
  await act(async () => rerender());
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve({ data: { profiles: [profile] } }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(trigger());
  expect(screen.queryByRole('combobox', { name: 'Privatprofil' })).toBeNull();
  env.can = false;
  await act(async () => rerender());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Lokales Privatarchiv' }),
  ).toBeNull();
  expect(env.api).toHaveBeenCalledTimes(1);
});

it.each([
  ['en-US', 'Local private archive', 'Private profile', 'UTC year'],
  ['zh-CN', '本地私人归档', '私人档案', 'UTC 年份'],
])(
  'localizes the 320px structure and dismisses with keyboard in %s',
  async (locale, title, source, year) => {
    const { user, trigger, sources } = await setup(locale);
    expect(trigger()).toHaveAccessibleName(title);
    await sources();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('combobox', { name: source })).toBeVisible();
    expect(dialog.getByRole('textbox', { name: year })).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger()).toHaveFocus());
    expect(env.api).toHaveBeenCalledTimes(1);
  },
);

it('retires the retry for an unknown approval once the original preview has expired', async () => {
  const { t, user, button, sources, fill, preview } = await setup();
  await sources();
  await fill();
  await preview();
  env.api.mockRejectedValueOnce(Error('test response lost'));
  await user.click(button('approveB'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Ergebnis dieser Bestätigung ist unklar',
  );
  const elapsed = Date.now() + 11 * 60 * 1000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(elapsed);
  await user.click(button('retry'));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Frist zur Wiederholung ist abgelaufen',
  );
  expect(screen.queryByRole('button', { name: t('approveC') })).toBeNull();
  expect(screen.queryByRole('button', { name: t('retry') })).toBeNull();
  expect(env.api).toHaveBeenCalledTimes(3);
});

it('retries a lost preview with the original selection, file bytes and operation ID', async () => {
  const { t, user, button, consent, sources, fill, input } = await setup();
  await sources();
  await fill();
  env.api.mockRejectedValueOnce(Error('preview response lost'));
  await user.click(consent('consent'));
  await user.click(button('prepare'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Vorschauantwort fehlt',
  );
  expect(input('folder')).toBeDisabled();
  const retry = button('retryPreview');
  expect(retry).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(
    await screen.findByRole('heading', { name: t('preview') }),
  ).toBeVisible();
  expect(env.api.mock.calls[2].slice(0, 4)).toEqual(
    env.api.mock.calls[1].slice(0, 4),
  );
  expect(env.api.mock.calls.map((call) => call[2].action)).toEqual([
    'sources',
    'preview',
    'preview',
  ]);
});

it.each([
  [profile, { ...profile, revision: 7 }],
  [
    {
      ...profile,
      accounts: [
        ...profile.accounts,
        { ...profile.accounts[0], address: 'other@example.test' },
      ],
    },
  ],
])(
  'withholds ambiguous archive destinations and lets the user reload authorized sources',
  async (...profiles) => {
    const { user, button, trigger } = await setup();
    env.api.mockResolvedValueOnce({ data: { profiles } });
    await user.click(trigger());
    await user.click(button('choose'));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('combobox')).toBeNull();
    await user.click(button('choose'));
    expect(await screen.findAllByRole('combobox')).toHaveLength(3);
  },
);

it('clears private originals and consent before switching accounts or profiles', async () => {
  const alternate = { id: 'alternate', address: 'second@example.test' };
  const shared = { ...profile, accounts: [...profile.accounts, alternate] };
  const secondProfile = { ...profile, name: 'Archiv B', id: runId };
  env.api.mockResolvedValueOnce({
    data: { profiles: [shared, secondProfile] },
  });
  const { user, button, sources, fill, choose, input, consent, t } =
    await setup();
  await sources();
  await fill();
  await user.click(consent('consent'));
  expect(button('prepare')).toBeEnabled();
  await chooseTransferValue(user, choose('account'), alternate.id);
  const verifyReset = () => {
    expect(input('folder')).toHaveValue('');
    expect(input('year')).toHaveValue('');
    expect(screen.getByLabelText(t('files'))).toHaveValue('');
    expect(consent('consent')).not.toBeChecked();
    expect(button('prepare')).toBeDisabled();
  };
  verifyReset();
  await user.upload(
    screen.getByLabelText(t('files')),
    new File([raw], 'zweite.eml'),
  );
  await user.click(consent('consent'));
  await chooseTransferValue(user, choose('profile'), secondProfile.id);
  verifyReset();
  expect(choose('account')).toHaveAttribute('data-value', '');
  expect(env.api).toHaveBeenCalledTimes(1);
});
