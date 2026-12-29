import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { ApiClientError } from '@nocobase/app-client';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type {
  Catalog,
  OfficeClient,
  PersonalContactsClient,
  PersonalContactPreview,
  Profile,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { contactIntentText } from '../../client/locales/contact-intent.js';
import { contactListText } from '../../client/locales/contact-list.js';
import { privateText } from '../../client/locales/private-contacts.js';
import { PrivateContacts } from '../../client/pages/profile-preview/PrivateContacts.js';

import deDE from '../../client/locales/de-DE.js';
import metadata from '../../package.json' with { type: 'json' };

type Storage = NonNullable<PersonalContactPreview['storage']>;
const profile: Profile = {
  ...blankProfile,
  id: 'private-test',
  name: 'Synthetisches Privatprofil',
  scope: 'private-test',
  revision: 1,
  personalOnly: true,
  draft: false,
  labels: [
    {
      id: 'type-a',
      kind: 'contact',
      name: 'Familie',
      icon: '',
      color: '',
      active: true,
      related: [],
    },
  ],
};
const catalog: Catalog = {
  profiles: [profile],
  scopes: [],
  accounts: [],
  companies: [],
  contacts: [],
  writeScopes: [profile.scope],
  canCreatePersonal: true,
};
const measurement = '2026-12-29T13:40:00.000Z';
const blocked: Storage = {
  status: 'insufficient',
  available: 30,
  required: 40,
  measuredAt: measurement,
  blocked: ['storage', 'quota'],
};
const csv = 'Name,Email\nAlpha,alpha@example.test\nBeta,beta@example.test';

async function setup({
  locale = 'de-DE',
  storage = blocked,
  width = 320,
}: {
  locale?: string;
  storage?: Storage | null;
  width?: number;
} = {}) {
  const user = userEvent.setup();
  const intent = contactIntentText(locale);
  const list = contactListText(locale);
  const text = privateText(locale);
  const previewContacts = vi.fn<PersonalContactsClient['previewContacts']>(
    async ({ rows }) => ({
      checks: rows.map(() => 'new'),
      proof: 'initial-proof',
      ...(storage && { storage }),
    }),
  );
  const confirmContacts = vi.fn<PersonalContactsClient['confirmContacts']>(
    async ({ rows }) => ({
      created: rows.map((_, index) => 'person-' + index),
      revision: 2,
    }),
  );
  const api = { previewContacts, confirmContacts } as OfficeClient &
    PersonalContactsClient;
  const done = vi.fn();
  const tree = (permissions = catalog, current = profile) => (
    <div style={{ width }}>
      <PrivateContacts
        profile={current}
        api={api}
        catalog={permissions}
        done={done}
      />
    </div>
  );
  const app = await renderWithApp(tree(), {
    locale,
    namespace: metadata.name,
    namespaces: { [metadata.name]: deDE },
  });
  const button = (label: string) =>
    screen.getByRole('button', { name: label, exact: true });
  const select = (label: string) =>
    screen.getByRole('combobox', { name: label, exact: true });
  async function draft() {
    await user.click(button(intent('people')));
    await user.click(button(intent('list')));
    await user.upload(
      screen.getByLabelText(list('file')),
      new File([csv], 'synthetic.csv'),
    );
    await readAndMap();
  }
  async function readAndMap() {
    await user.click(button(list('read')));
    await chooseTransferOption(
      user,
      await screen.findByRole('combobox', { name: list('nameColumn') }),
      '1 · Name',
    );
    await chooseTransferOption(user, select(list('emailColumn')), '2 · Email');
    await chooseTransferOption(
      user,
      select(list('keyColumn')),
      list('useLine'),
    );
    await chooseTransferOption(user, select(list('chooseType')), 'Familie');
    await user.click(
      screen.getByRole('checkbox', { name: list('confirmType') }),
    );
  }
  async function review() {
    await user.click(button(list('check')));
  }
  return {
    user,
    button,
    select,
    draft,
    readAndMap,
    review,
    previewContacts,
    confirmContacts,
    done,
    list,
    text,
    revision: (revision: number) =>
      app.rerender(
        tree(
          { ...catalog, profiles: [{ ...profile, revision }] },
          { ...profile, revision },
        ),
      ),
    profileVisible: (visible: boolean) =>
      app.rerender(
        tree({
          ...catalog,
          profiles: visible
            ? [profile]
            : [{ ...profile, id: 'other-private-profile' }],
        }),
      ),
    access: (value: boolean) =>
      app.rerender(
        tree({ ...catalog, canCreatePersonal: value ? true : undefined }),
      ),
  };
}

it('shows both server sizes and the measurement and preserves every correction when a blocked draft is resumed', async () => {
  const {
    user,
    button,
    select,
    draft,
    review,
    confirmContacts,
    previewContacts,
    list,
  } = await setup();
  await draft();
  await user.click(button('Zeile 2 korrigieren'));
  const edited = screen.getByRole('textbox', { name: 'Name' });
  await user.clear(edited);
  await user.type(edited, 'Alpha korrigiert');
  await user.click(button(list('edited')));
  await review();
  const panel = within(
    await screen.findByRole('region', { name: 'Speicherprüfung' }),
  );
  expect(
    panel.getByText('Erforderlicher Spitzenbedarf').nextElementSibling,
  ).toHaveTextContent('40');
  expect(
    panel.getByText('Kleinster verfügbarer Spielraum').nextElementSibling,
  ).toHaveTextContent('30');
  expect(
    panel.getByText('Messzeit').nextElementSibling?.querySelector('time'),
  ).toHaveAttribute('datetime', measurement);
  expect(panel.getByText('Speicherplatz')).toBeVisible();
  expect(panel.getByText('Kontingent')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /Neue Personen speichern/ }),
  ).toBeNull();
  await user.click(button('Entwurf behalten'));
  expect(select(list('keyColumn'))).toHaveTextContent(list('useLine'));
  expect(
    screen.getByRole('checkbox', { name: list('confirmType') }),
  ).toBeChecked();
  expect(screen.getByText('Alpha korrigiert')).toBeVisible();
  expect(
    screen.getByLabelText<HTMLInputElement>(list('file')).files?.[0].name,
  ).toBe('synthetic.csv');
  await review();
  expect(previewContacts.mock.calls[0]).toEqual(previewContacts.mock.calls[1]);
  expect(confirmContacts).not.toHaveBeenCalled();
});

it('rechecks an explicitly selected smaller part without replacing the full draft', async () => {
  const {
    user,
    button,
    draft,
    review,
    previewContacts,
    confirmContacts,
    done,
  } = await setup();
  const ready: Storage = {
    ...blocked,
    status: 'ready',
    available: 30,
    required: 40,
    blocked: [],
  };
  previewContacts
    .mockResolvedValueOnce({
      checks: ['new', 'new'],
      proof: 'blocked-proof',
      storage: blocked,
    })
    .mockResolvedValueOnce({
      checks: ['new'],
      proof: 'smaller-proof',
      storage: ready,
    });
  await draft();
  await review();
  await user.click(button('Kleineren Teil wählen'));
  const dialog = within(await screen.findByRole('dialog'));
  const check = () =>
    dialog.getByRole('button', { name: 'Ausgewählte Zeilen prüfen' });
  expect(check()).toBeDisabled();
  const alpha = dialog.getByRole('checkbox', { name: /2 · Alpha/ });
  const beta = dialog.getByRole('checkbox', { name: /3 · Beta/ });
  await user.click(beta);
  await user.click(alpha);
  expect(check()).toBeDisabled();
  await user.click(alpha);
  expect(check()).toBeEnabled();
  expect(previewContacts).toHaveBeenCalledTimes(1);
  await user.click(check());
  expect(await screen.findByText('1 von 2 Zeilen ausgewählt')).toBeVisible();
  expect(previewContacts.mock.calls[1][0]).toMatchObject({
    source: 'synthetic.csv',
    rows: [{ key: '3', name: 'Beta' }],
  });
  expect(confirmContacts).not.toHaveBeenCalled();
  await user.click(button('Eingaben korrigieren'));
  expect(screen.getByText('Alpha')).toBeVisible();
  expect(screen.getByText('Beta')).toBeVisible();
  await review();
  expect(previewContacts.mock.calls[2]).toEqual(previewContacts.mock.calls[0]);
  expect(done).not.toHaveBeenCalled();
});

it('retries the same choice and confirms only the new ready preview even when numeric values differ by limit', async () => {
  const {
    user,
    button,
    draft,
    review,
    previewContacts,
    confirmContacts,
    done,
  } = await setup();
  previewContacts
    .mockResolvedValueOnce({
      checks: ['new', 'identical'],
      proof: 'blocked-proof',
      storage: blocked,
    })
    .mockRejectedValueOnce(Error('test retry'))
    .mockResolvedValueOnce({
      checks: ['new', 'identical'],
      proof: 'latest-proof',
      storage: { ...blocked, status: 'ready', blocked: [] },
    });
  await draft();
  await review();
  await user.click(button('Erneut prüfen'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Prüfung oder Speicherung fehlgeschlagen',
  );
  expect(
    screen.queryByRole('button', { name: /Neue Personen speichern/ }),
  ).toBeNull();
  await user.click(button('Erneut prüfen'));
  expect(
    await screen.findByText('Die Speicherprüfung ist bestanden.'),
  ).toBeVisible();
  expect(previewContacts.mock.calls[0]).toEqual(previewContacts.mock.calls[2]);
  confirmContacts.mockResolvedValueOnce({ created: ['person-b'], revision: 2 });
  await user.click(button('Neue Personen speichern · 1'));
  expect(confirmContacts).toHaveBeenCalledExactlyOnceWith(
    previewContacts.mock.calls[2][0],
    'latest-proof',
  );
  expect(done).toHaveBeenCalledExactlyOnceWith(2);
});

it.each([
  [
    'en-US',
    'unknown',
    'Storage check',
    'Smallest available headroom',
    'Unknown',
    'Check again',
    'Recovery',
  ],
  [
    'zh-CN',
    'unverified',
    '存储检查',
    '最小可用余量',
    '未知',
    '重新检查',
    '恢复能力',
  ],
] as const)(
  'shows localized missing facts and prevents confirmation in %s',
  async (locale, status, title, available, unknown, retry, recovery) => {
    const { draft, review, text } = await setup({
      locale,
      storage: {
        status,
        required: null,
        available: status === 'unknown' ? 100 : null,
        measuredAt: null,
        blocked: ['recovery'],
      },
    });
    await draft();
    await review();
    const panel = within(await screen.findByRole('region', { name: title }));
    expect(panel.getByText(available).nextElementSibling).toHaveTextContent(
      unknown,
    );
    expect(panel.getByText(recovery)).toBeVisible();
    expect(panel.getByRole('button', { name: retry })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: `${text('confirm')} · 2` }),
    ).toBeNull();
  },
);

it('supports legacy list results and conceals the preview when permission is withdrawn', async () => {
  const { draft, review, access, button, confirmContacts } = await setup({
    storage: null,
  });
  await draft();
  await review();
  expect(button('Neue Personen speichern · 2')).toBeEnabled();
  expect(screen.queryByRole('region', { name: 'Speicherprüfung' })).toBeNull();
  access(false);
  expect(await screen.findByRole('alert')).toBeVisible();
  access(true);
  expect(
    screen.queryByRole('button', { name: 'Neue Personen speichern · 2' }),
  ).toBeNull();
  expect(confirmContacts).not.toHaveBeenCalled();
});

it('keeps the existing single-person path independently confirmable', async () => {
  const { user, button, select, text, previewContacts, confirmContacts } =
    await setup({ storage: null });
  await user.click(button('Personen hinzufügen'));
  await user.click(button('Einzelanlage'));
  await user.type(
    screen.getByRole('textbox', { name: text('name') }),
    'Einzelperson',
  );
  await user.type(
    screen.getByRole('textbox', { name: text('email') }),
    'single@example.test',
  );
  await chooseTransferOption(user, select(text('type')), 'Familie');
  await user.click(button(text('review')));
  expect(screen.queryByRole('region', { name: 'Speicherprüfung' })).toBeNull();
  await user.click(
    await screen.findByRole('button', { name: 'Neue Personen speichern · 1' }),
  );
  expect(previewContacts.mock.calls[0][0]).toEqual({
    profileId: profile.id,
    profileRevision: profile.revision,
    rows: [
      {
        key: '1',
        name: 'Einzelperson',
        email: 'single@example.test',
        contactType: 'type-a',
      },
    ],
  });
  expect(confirmContacts).toHaveBeenCalledExactlyOnceWith(
    previewContacts.mock.calls[0][0],
    'initial-proof',
  );
});

it('focuses the private single-contact review and restores the input for a new check after rejection', async () => {
  const { user, button, select, text, previewContacts, confirmContacts, done } =
    await setup({ storage: null });
  await user.click(button('Personen hinzufügen'));
  await user.click(button('Einzelanlage'));
  const name = screen.getByRole('textbox', { name: text('name') });
  expect(name).toHaveFocus();
  await user.type(name, 'Synthetische Korrektur');
  await user.type(
    screen.getByRole('textbox', { name: text('email') }),
    'correct@example.test',
  );
  await chooseTransferOption(user, select(text('type')), 'Familie');
  name.focus();
  await user.keyboard('{Enter}');
  const confirm = await screen.findByRole('button', {
    name: 'Neue Personen speichern · 1',
  });
  expect(screen.getByText(text('scope'))).toHaveFocus();
  confirmContacts.mockRejectedValueOnce(
    new ApiClientError('stale proof', {
      status: 409,
      method: 'POST',
      url: '/workspace/profileDesk',
    }),
  );
  await user.click(confirm);
  expect(await screen.findByRole('alert')).toHaveTextContent(text('failed'));
  expect(name).toHaveFocus();
  expect(name).toHaveValue('Synthetische Korrektur');
  expect(confirm).not.toBeInTheDocument();
  expect(previewContacts).toHaveBeenCalledOnce();
  expect(done).not.toHaveBeenCalled();
});

it('clears private input at a revision change and ignores the earlier confirmation result', async () => {
  const { user, draft, review, revision, confirmContacts, done } = await setup({
    storage: null,
  });
  const pending =
    Promise.withResolvers<
      Awaited<ReturnType<PersonalContactsClient['confirmContacts']>>
    >();
  confirmContacts.mockReturnValueOnce(pending.promise);
  await draft();
  await review();
  await user.click(
    await screen.findByRole('button', { name: 'Neue Personen speichern · 2' }),
  );
  expect(confirmContacts).toHaveBeenCalledOnce();
  revision(profile.revision + 1);
  await act(async () =>
    pending.resolve({ created: ['synthetic'], revision: 2 }),
  );
  expect(
    screen.getByRole('button', { name: 'Personen hinzufügen' }),
  ).toBeVisible();
  expect(screen.queryByText(/alpha@example\.test/)).toBeNull();
  expect(done).not.toHaveBeenCalled();
});

it('retries an incomplete private-contact receipt without a second preview', async () => {
  const {
    user,
    button,
    draft,
    review,
    previewContacts,
    confirmContacts,
    done,
  } = await setup({ storage: null });
  confirmContacts.mockResolvedValueOnce({
    created: ['person-0', 'person-0'],
    revision: 2,
  });
  await draft();
  await review();
  await user.click(button('Neue Personen speichern · 2'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die Speicherbestätigung fehlt.',
  );
  expect(
    screen.queryByRole('button', { name: 'Eingaben korrigieren' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Zur Zielauswahl' })).toBeNull();
  expect(button('Speicherung erneut abfragen')).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(confirmContacts).toHaveBeenCalledTimes(2);
  expect(confirmContacts.mock.calls[0]).toEqual(confirmContacts.mock.calls[1]);
  expect(previewContacts).toHaveBeenCalledOnce();
  expect(done).toHaveBeenCalledExactlyOnceWith(2);
});

it('removes the private review after the selected profile disappears even while a namesake remains writable', async () => {
  const { draft, review, button, profileVisible, confirmContacts } =
    await setup({ storage: null });
  await draft();
  await review();
  expect(button('Neue Personen speichern · 2')).toBeEnabled();
  profileVisible(false);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/alpha@example\.test/)).toBeNull();
  profileVisible(true);
  expect(button('Personen hinzufügen')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /Neue Personen speichern/ }),
  ).toBeNull();
  expect(confirmContacts).not.toHaveBeenCalled();
});

it('continues a mixed collision preview only after explicit selection and a new check, retaining editable rows', async () => {
  const {
    previewContacts,
    confirmContacts,
    user,
    button,
    draft,
    review,
    text,
    list,
  } = await setup({ storage: null });
  previewContacts
    .mockResolvedValueOnce({ checks: ['new', 'unclear'], proof: 'mixed' })
    .mockResolvedValueOnce({ checks: ['new'], proof: 'subset' });
  await draft();
  await review();
  expect(
    screen.queryByRole('button', { name: /Neue Personen speichern/u }),
  ).toBeNull();
  await user.click(button(text('reviewClearRows')));
  const chooser = screen.getByRole('dialog');
  expect(within(chooser).getAllByRole('checkbox')).toHaveLength(1);
  expect(within(chooser).queryByText(/Beta/u)).toBeNull();
  await user.click(within(chooser).getByRole('checkbox', { name: /Alpha/u }));
  await user.click(
    within(chooser).getByRole('button', { name: 'Ausgewählte Zeilen prüfen' }),
  );
  expect(
    previewContacts.mock.lastCall?.[0].rows.map(({ name }) => name),
  ).toEqual(['Alpha']);
  expect(confirmContacts).not.toHaveBeenCalled();
  await user.click(button(text('change')));
  const rows = screen.getByRole('list', { name: list('preview') });
  expect(within(rows).getByText('Alpha')).toBeVisible();
  expect(within(rows).getByText('Beta')).toBeVisible();
});

it('keeps unresolved row feedback when returning to the full file and clears it when that row is edited', async () => {
  const { previewContacts, user, button, draft, review, text, list } =
    await setup({ storage: null });
  previewContacts.mockResolvedValueOnce({
    checks: ['new', 'unclear'],
    proof: 'same-file',
  });
  await draft();
  await review();
  await user.click(button(text('change')));
  const rows = within(screen.getByRole('list', { name: list('preview') }));
  const prior = list('lastUnclear');
  expect(rows.getByText(prior)).toBeVisible();
  expect(rows.getByText(prior).closest('li')).toHaveTextContent('Beta');
  expect(
    within(rows.getByText(prior).closest('li')!).getByRole('button', {
      name: /korrigieren/u,
    }),
  ).toHaveFocus();
  await user.click(
    within(rows.getByText(prior).closest('li')!).getByRole('button', {
      name: /korrigieren/u,
    }),
  );
  const field = rows.getByRole('textbox', { name: 'Name' });
  await user.clear(field);
  await user.type(field, 'Beta korrigiert');
  expect(rows.queryByText(prior)).toBeNull();
  expect(previewContacts).toHaveBeenCalledTimes(1);
});

it('withholds a pending private contact plan on profile invalidation while preserving the local correction form', async () => {
  const { previewContacts, confirmContacts, button, draft, review, list } =
    await setup({ storage: null });
  const result = Promise.withResolvers<PersonalContactPreview>();
  previewContacts.mockReturnValueOnce(result.promise);
  await draft();
  await review();
  act(() => withdrawTrialAccess(profile.id));
  await act(async () =>
    result.resolve({ checks: ['new', 'new'], proof: 'withdrawn' }),
  );
  expect(
    screen.queryByRole('button', { name: /Neue Personen speichern/u }),
  ).toBeNull();
  expect(button(list('check'))).toBeEnabled();
  expect(screen.getByText('Alpha')).toBeVisible();
  expect(confirmContacts).not.toHaveBeenCalled();
});

it('starts a new row review when the marked CSV is reinterpreted with another delimiter', async () => {
  const {
    previewContacts,
    user,
    button,
    select,
    draft,
    readAndMap,
    review,
    text,
    list,
  } = await setup({ storage: null });
  previewContacts.mockResolvedValueOnce({
    checks: ['new', 'unclear'],
    proof: 'initial-csv-layout',
  });
  await draft();
  await review();
  await user.click(button(text('change')));
  expect(screen.getByText(list('lastUnclear'))).toBeVisible();
  await chooseTransferOption(
    user,
    select(list('delimiter')),
    list('semicolon'),
  );
  await chooseTransferOption(user, select(list('delimiter')), list('comma'));
  await readAndMap();
  expect(screen.queryByText(list('lastUnclear'))).toBeNull();
  expect(previewContacts).toHaveBeenCalledOnce();
});
