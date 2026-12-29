import { renderWithApp } from '@nocobase/app-testing/client';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import type {
  Catalog,
  Decision,
  MailDetail,
  MailPage,
  MailRow,
  OfficeClient,
  Profile,
  Selection,
} from '../../client/c-contract.js';
import Inbox from '../../client/pages/assignment-preview/Inbox.js';
import * as MailReview from '../../client/components/crm/mail-review.js';
import { announceDataChange } from '../../client/hooks/use-data-changes.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';

const row: MailRow = {
  id: 'm1',
  revision: 'mail-r1',
  sender: 'Lea Muster',
  address: 'lea@synthetic.example',
  subject: 'Stoffmuster im Dezember',
  received: '2026-12-26T14:00:00Z',
  account: 'mailbox-1',
  alias: 'team@synthetic.example',
  ambiguous: false,
};

const next = { ...row, id: 'm2', subject: 'Weitere Rückfrage' };
const firstProfileCard = /^Profil 0(?! prüfen$)/u;
const secondProfileCard = /^Profil 1(?! prüfen$)/u;
const profile = (index: number): Profile => ({
  id: `profile-${index}-abcdef`,
  name:
    index === 29
      ? 'Ein Profilname mit sehr vielen Wörtern im schmalen Fenster'
      : `Profil ${index}`,
  scope: 'shape',
  revision: 1,
  icon: 'sales',
  color: 'copper',
  accounts: ['mailbox-1'],
  companies: [],
  contacts: [],
  domains: [],
  excluded: [],
  draft: false,
  labels: [
    {
      id: `role-${index}`,
      kind: 'role',
      name: index === 0 ? 'Einkauf' : 'Nur Mail',
      icon: 'contacts',
      color: 'slate',
      related: [],
      active: index < 2,
    },
  ],
});

function fixture(count = 3) {
  const profiles = Array.from({ length: count }, (_, index) => profile(index));
  const result: MailDetail = {
    ...row,
    body: 'Hallo. <img src="https://synthetic.example/tracker">\nBitte prüfen.',
    replyTo: 'reply@synthetic.example',
    profiles,
    matches: profiles.length
      ? [{ profileId: profiles[0].id, reason: 'domain' }]
      : [],
  };
  const page = (rows: MailRow[], rest?: Partial<MailPage>): MailPage => ({
    rows,
    complete: true,
    asOf: '2026-12-26T14:15:00Z',
    count: rows.length,
    ...rest,
  });
  const api = {
    catalog: vi.fn(async (): Promise<Catalog> => ({
      profiles,
      accounts: [{ id: 'mailbox-1', name: 'Team' }],
      scopes: [{ id: 'shape', name: 'Vertrieb' }],
      companies: [],
      contacts: [],
    })),
    save: vi.fn<OfficeClient['save']>(),
    detail: vi.fn(async (id: string) =>
      id === row.id ? result : { ...result, ...next },
    ),
    list: vi.fn<OfficeClient['list']>(async () => page([row, next])),
    preview: vi.fn(async (selection: Selection) => ({
      token: 'preview-1',
      selection,
    })),
    confirm: vi.fn<OfficeClient['confirm']>(async (decision) => ({
      id: 'receipt-1',
      profileId: decision.selection.profileId,
      messageId: decision.selection.id,
    })),
    undo: vi.fn<OfficeClient['undo']>(async () => undefined),
    later: vi.fn<OfficeClient['later']>(async () => undefined),
    history: vi.fn<OfficeClient['history']>(async () => [row]),
    assignedMail: vi.fn<NonNullable<OfficeClient['assignedMail']>>(
      async (source) => ({
        ...row,
        id: source.id,
        account: source.account,
        revision: source.revision,
        profile: { id: source.profileId, name: 'Profil 1' },
        body: 'Telefon: +49 123 456',
        actions: [
          {
            id: 'mail.signature',
            version: 1,
            status: 'available',
            sourceRevision: 'stamp',
          },
        ],
      }),
    ),
    runMailAction: vi.fn<NonNullable<OfficeClient['runMailAction']>>(
      async () => ({
        status: 'completed',
        action: 'mail.signature',
        version: 1,
        findings: [{ field: 'phone', value: '+49 123 456', line: 1 }],
      }),
    ),
  } satisfies OfficeClient;
  return { api, page, profiles, result };
}

afterEach(() => vi.unstubAllGlobals());

async function setup(api: OfficeClient, narrow = false) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: narrow,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  }));

  const user = userEvent.setup();
  await renderWithApp(<Inbox api={api} />, {
    locale: 'de-DE',
  });
  const message = await screen.findByRole('button', {
    name: /Stoffmuster im Dezember/u,
  });
  return { user, message };
}

function contactFixture(withSignatureCompany: boolean, team = false) {
  const { api, profiles, result } = fixture(1);
  const [target] = profiles;
  const [role] = target.labels;
  target.labels.push(
    { ...role, id: 'contact-type', kind: 'contact', name: 'Fachkontakt' },
    { ...role, id: 'company-type', kind: 'company', name: 'Verlag' },
  );
  api.catalog.mockResolvedValue({
    profiles,
    accounts: [{ id: row.account, name: 'Team', team }],
    scopes: [{ id: target.scope, name: 'Vertrieb' }],
    writeScopes: [target.scope],
    companies: [],
    contacts: [],
  });
  api.detail.mockResolvedValue(
    Object.assign({}, result, {
      replyTo: row.address,
      signature: [
        { field: 'name', value: row.sender, line: 1 },
        { field: 'phone', value: '+49 123456', line: 2 },
        ...(withSignatureCompany
          ? [
              { field: 'company', value: 'Studio Test', line: 3 },
              { field: 'address', value: 'Markt 1', line: 4 },
            ]
          : []),
      ],
    }),
  );
  return { api, target };
}

it.each([false, true])(
  'reviews a new contact without a company and requires choosing the contact type (signature company: %s)',
  async (withSignatureCompany) => {
    const { api, target } = contactFixture(withSignatureCompany);
    const { user, message } = await setup(api);
    await user.click(message);
    await user.click(
      await screen.findByRole('button', {
        name: 'Weitere Optionen vor der Zuordnung',
      }),
    );
    await user.click(
      await screen.findByRole('button', { name: firstProfileCard }),
    );
    const company = await screen.findByRole('textbox', {
      name: 'Firma anlegen',
    });
    expect(company).toHaveValue(withSignatureCompany ? 'Studio Test' : '');
    if (withSignatureCompany) await user.clear(company);

    expect(
      screen.getByRole('combobox', { name: 'Firma (optional)' }),
    ).toHaveValue('');
    expect(screen.queryByRole('textbox', { name: 'Adresse' })).toBeNull();
    const review = screen.getByRole('button', { name: 'Zuordnung prüfen' });
    expect(review).toBeDisabled();
    expect(api.preview).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole('button', { name: 'Fachkontakt', pressed: false }),
    );
    expect(review).toBeEnabled();
    await user.click(review);
    const selection = api.preview.mock.lastCall?.[0];
    expect(selection).toMatchObject({
      profileId: target.id,
      profileRevision: target.revision,
      roleId: target.labels[0].id,
      contactType: 'contact-type',
      newContact: row.sender,
      phone: '+49 123456',
    });
    expect(selection?.companyId).toBeUndefined();
    expect(selection?.companyType).toBeUndefined();
    expect(selection?.newCompany).toBeUndefined();
    expect(selection?.address).toBeUndefined();
    expect(api.confirm).not.toHaveBeenCalled();

    const assign = await screen.findByRole('button', {
      name: /^Mail zuordnen$/u,
    });
    expect(screen.getByText(/Ohne Firma/u)).toBeVisible();
    await user.click(assign);
    expect(api.confirm).toHaveBeenCalledExactlyOnceWith(
      { token: 'preview-1', selection },
      expect.any(String),
    );
  },
);

it('preserves the reviewed creation of a contact with a proposed company', async () => {
  const { api, target } = contactFixture(true);
  const { user, message } = await setup(api);
  await user.click(message);
  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  await user.click(
    await screen.findByRole('button', { name: firstProfileCard }),
  );
  expect(
    screen.getByRole('button', { name: 'Einkauf', pressed: true }),
  ).toBeVisible();
  await user.click(
    await screen.findByRole('button', { name: 'Zuordnung prüfen' }),
  );
  expect(api.preview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      profileId: target.id,
      contactType: 'contact-type',
      companyType: 'company-type',
      newContact: row.sender,
      newCompany: 'Studio Test',
      address: 'Markt 1',
    }),
  );
  expect(
    await screen.findByRole('button', { name: /^Mail zuordnen$/u }),
  ).toBeEnabled();
});

it('requires a company for a new contact from a team mailbox', async () => {
  const { api } = contactFixture(false, true);
  const { user, message } = await setup(api);
  await user.click(message);
  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  await user.click(
    await screen.findByRole('button', { name: firstProfileCard }),
  );
  await user.click(screen.getByRole('button', { name: 'Fachkontakt' }));
  expect(screen.getByRole('combobox', { name: 'Firma' })).toHaveValue('');
  const review = screen.getByRole('button', { name: 'Zuordnung prüfen' });
  expect(review).toBeDisabled();
  await user.type(
    screen.getByRole('textbox', { name: 'Firma anlegen' }),
    'Studio Test',
  );
  await user.click(review);
  expect(api.preview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      newCompany: 'Studio Test',
      companyType: 'company-type',
    }),
  );
});

it('P07-UI opens previews by selection and the explicit read dialog without side effects; confirms, opens history, and undoes by receipt', async () => {
  const { api, page } = fixture();
  const { user, message } = await setup(api);
  expect(api.detail).not.toHaveBeenCalled();
  await user.click(message);
  expect(
    await screen.findByRole('button', { name: firstProfileCard }),
  ).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.confirm).not.toHaveBeenCalled();

  message.focus();
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(/reply@synthetic.example/u)).toBeVisible();
  expect(dialog.querySelector('img')).toBeNull();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  await user.click(screen.getByRole('button', { name: secondProfileCard }));
  await user.click(screen.getByRole('button', { name: 'Nur Mail zuordnen' }));
  await user.click(screen.getByRole('button', { name: 'Zuordnung prüfen' }));
  expect(api.preview).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: row.id,
      profileId: 'profile-1-abcdef',
      roleId: undefined,
    }),
  );
  expect(api.confirm).not.toHaveBeenCalled();
  api.list.mockResolvedValue(page([next]));
  await user.click(
    await screen.findByRole('button', { name: /^Mail zuordnen$/u }),
  );
  expect(await screen.findByText('Profil 1 zugeordnet')).toBeVisible();
  expect(api.confirm).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ token: 'preview-1' }),
    expect.stringMatching(/^\d+\.[\w-]+$/u),
  );

  await user.click(screen.getByRole('button', { name: /^Öffnen$/u }));
  const historyDialog = within(await screen.findByRole('dialog'));
  expect(await historyDialog.findByText(row.subject)).toBeVisible();
  expect(api.assignedMail).not.toHaveBeenCalled();
  await user.click(
    historyDialog.getByRole('button', { name: 'Originalnachricht öffnen' }),
  );
  expect(await historyDialog.findByText('Telefon: +49 123 456')).toBeVisible();
  const source = {
    id: row.id,
    account: row.account,
    revision: row.revision,
    profileId: 'profile-1-abcdef',
  };
  expect(api.assignedMail).toHaveBeenCalledExactlyOnceWith(source);
  await user.click(
    historyDialog.getByRole('button', { name: 'Signatur auswerten' }),
  );
  expect(
    await historyDialog.findByText(/Telefon · \+49 123 456 · Zeile 1/u),
  ).toBeVisible();
  expect(api.runMailAction).toHaveBeenCalledExactlyOnceWith(
    source,
    expect.objectContaining({ id: 'mail.signature', sourceRevision: 'stamp' }),
  );
  expect(historyDialog.getByText(row.subject)).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.click(screen.getByRole('button', { name: 'Rückgängig' }));
  expect(api.undo).not.toHaveBeenCalled();
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Rückgängig',
    }),
  );
  expect(await screen.findByText('Zuordnung zurückgenommen')).toBeVisible();
  expect(api.undo).toHaveBeenCalledExactlyOnceWith(
    'receipt-1',
    expect.stringMatching(/^\d+\.[\w-]+$/u),
  );
});

it('P07-UI uses the same preview for a pointer drop from the queue and dialog after an aborted competing drop', async () => {
  const { api } = fixture();
  const { user, message } = await setup(api);
  await user.click(message);
  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  const a = await screen.findByRole('button', { name: firstProfileCard });
  let hit: HTMLElement | null = a;
  const oldHit = document.elementFromPoint;
  document.elementFromPoint = () => hit;
  try {
    function move(element: HTMLElement) {
      fireEvent.pointerDown(element, {
        clientX: 20,
        clientY: 20,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        button: 0,
      });
      fireEvent.pointerMove(window, {
        clientX: 60,
        clientY: 80,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      });
    }
    function release() {
      fireEvent.pointerUp(window, {
        clientX: 60,
        clientY: 80,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      });
    }
    async function selectOnly() {
      await user.click(
        await screen.findByRole('button', { name: 'Nur Mail zuordnen' }),
      );
      await user.click(
        screen.getByRole('button', { name: 'Zuordnung prüfen' }),
      );
      await screen.findByRole('button', { name: /^Mail zuordnen$/u });
    }

    move(message);
    fireEvent.keyDown(window, { key: 'Escape' });
    release();
    expect(api.preview).not.toHaveBeenCalled();
    hit = screen.getByRole('button', { name: secondProfileCard });
    move(message);
    release();
    await selectOnly();
    const [first] = api.preview.mock.calls[0];
    expect(first.profileId).toBe('profile-1-abcdef');
    expect(api.confirm).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Anderes Profil' }));
    await user.click(screen.getByRole('button', { name: 'Zur Nachricht' }));
    move(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Mail zum Profil ziehen',
      }),
    );
    hit = await screen.findByRole('button', { name: secondProfileCard });
    release();
    await selectOnly();
    expect(api.preview.mock.calls[1][0]).toEqual(first);
    expect(api.confirm).not.toHaveBeenCalled();
  } finally {
    document.elementFromPoint = oldHit;
  }
});

it('X10-UI clears role when the profile changes and retains the same operation on a lost response', async () => {
  const { api, profiles } = fixture();
  const target = profiles[1];
  target.labels.push({
    ...target.labels[0],
    id: 'alternate-role',
    name: 'Vertrieb',
  });
  const { user, message } = await setup(api);
  await user.click(message);
  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  await user.click(
    await screen.findByRole('button', { name: firstProfileCard }),
  );
  await user.click(screen.getByRole('button', { name: 'Einkauf' }));
  await user.click(screen.getByRole('button', { name: 'Anderes Profil' }));
  await user.click(screen.getByRole('button', { name: secondProfileCard }));
  expect(screen.queryByRole('button', { name: 'Einkauf' })).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Zuordnung prüfen' }),
  ).toBeDisabled();
  await user.click(screen.getByRole('button', { name: /^Nur Mail$/u }));
  await user.click(screen.getByRole('button', { name: 'Zuordnung prüfen' }));
  expect(api.preview.mock.calls[0][0].roleId).toBe('role-1');
  api.confirm.mockRejectedValueOnce(new Error('synthetic response loss'));
  await user.click(
    await screen.findByRole('button', { name: /^Mail zuordnen$/u }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Erneut versuchen',
  );
  await user.click(screen.getByRole('button', { name: /^Mail zuordnen$/u }));
  await screen.findByText('Profil 1 zugeordnet');
  expect(api.confirm.mock.calls[1]).toEqual(api.confirm.mock.calls[0]);
});

it('X06-UI searches 30 targets on demand, pages by cursor once per gesture and keeps the open count separate', async () => {
  const { api, page } = fixture(30);
  api.list.mockImplementation(async ({ account, cursor, filter, search }) => {
    if (cursor) return page([row, next], { count: 10000 });
    if (account || search || filter === 'later')
      return page([], { count: 10000 });
    return page([row], { count: 10000, cursor: 'opaque' });
  });
  const { user, message } = await setup(api);
  expect(api.detail).not.toHaveBeenCalled();
  expect(api.list).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole('button', { name: 'Weitere Nachrichten laden' }),
  );
  expect(
    await screen.findByRole('button', { name: /Weitere Rückfrage/u }),
  ).toBeVisible();
  expect(api.list.mock.calls[1][0].cursor).toBe('opaque');
  expect(
    screen.getAllByRole('button', { name: /Stoffmuster im Dezember/u }),
  ).toHaveLength(1);
  await user.click(message);
  await user.click(await screen.findByRole('button', { name: 'Alle Profile' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Profile durchsuchen' }),
    'schmalen',
  );
  expect(
    screen.getByRole('button', {
      name: /Profilname mit sehr vielen Wörtern.*(?<! prüfen)$/u,
    }),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: firstProfileCard })).toBeNull();
  const filterGroup = screen.getByRole('group', { name: 'Nachrichtenstatus' });
  await user.click(within(filterGroup).getByRole('button', { name: 'Später' }));
  expect(await screen.findByText('Keine späteren Nachrichten')).toBeVisible();
  expect(
    within(filterGroup).getByRole('button', { name: /Offen 10000/u }),
  ).toBeVisible();
  expect(api.detail).toHaveBeenCalledTimes(1);
});

it.each([0, 1])(
  'X10-UI keeps the manual queue available with %i profiles',
  async (count) => {
    const { api } = fixture(count);
    const { user, message } = await setup(api);
    await user.click(message);
    if (count === 0) {
      expect(
        await screen.findByText(
          'Für diese Nachricht ist kein Profil verfügbar.',
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Profil anlegen' }),
      ).toBeNull();
    } else {
      expect(
        await screen.findByRole('button', { name: firstProfileCard }),
      ).toBeVisible();
    }
    expect(api.preview).not.toHaveBeenCalled();
    expect(api.confirm).not.toHaveBeenCalled();
  },
);

it('P07-TimePicker defers an open mail from the mobile width path and supplies the instant and time zone', async () => {
  const { api, page } = fixture();
  const { user, message } = await setup(api, true);
  await user.click(message);
  expect(
    await screen.findByRole('button', { name: firstProfileCard }),
  ).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  const picker = screen.getByLabelText('Profil wählen', { selector: 'div' });
  await user.click(within(picker).getByRole('button', { name: 'Später' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(
    dialog.getByLabelText('Wieder öffnen am', { selector: 'input' }),
    {
      target: { value: '14:00' },
    },
  );
  api.list.mockResolvedValue(page([next]));
  await user.click(dialog.getByRole('button', { name: 'Später' }));
  expect(await screen.findByText('Nachricht auf später gesetzt')).toBeVisible();
  expect(api.later).toHaveBeenCalledExactlyOnceWith(
    row.id,
    row.revision,
    new Date(
      new Date().getFullYear(),
      new Date().getMonth(),
      new Date().getDate() + 1,
      14,
    ).toISOString(),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    expect.stringMatching(/^\d+\.[\w-]+$/u),
  );
  expect(api.confirm).not.toHaveBeenCalled();
});

it('X10-UI rejects a changed profile revision without sending a confirmation', async () => {
  const { api } = fixture();
  api.preview.mockImplementation(async (selection) => ({
    token: 'different-destination-token',
    selection: { ...selection, profileRevision: selection.profileRevision + 1 },
  }));
  const { user, message } = await setup(api);
  await user.click(message);
  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  await user.click(
    await screen.findByRole('button', { name: firstProfileCard }),
  );
  await user.click(screen.getByRole('button', { name: 'Nur Mail zuordnen' }));
  await user.click(screen.getByRole('button', { name: 'Zuordnung prüfen' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Auswahl erneut prüfen',
  );
  expect(screen.queryByRole('button', { name: /^Mail zuordnen$/u })).toBeNull();
  expect(api.confirm).not.toHaveBeenCalled();
});

async function reviewMove() {
  const { api, profiles } = fixture();
  const [a, b] = profiles;
  const from = {
    account: row.account,
    operationId: 'receipt-1',
    profileId: a.id,
    profileRevision: a.revision,
  };
  api.history.mockImplementation(async (id) =>
    id === a.id
      ? [{ ...row, move: { from, targets: [{ ...b, suggested: true }] } }]
      : [{ ...row, revision: 'mail-r2' }],
  );
  const { user } = await setup(api);
  const opener = await screen.findByRole('button', {
    name: 'Zugeordnete Mails',
  });
  await user.click(opener);
  const dialog = within(await screen.findByRole('dialog'));
  await chooseTransferOption(
    user,
    dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
    a.name,
  );
  const review = async () => {
    await user.click(
      await dialog.findByRole('button', { name: 'Profil ändern' }),
    );
    const select = dialog.getByRole('combobox', { name: 'Neues Profil' });
    expect(select).toHaveTextContent('Profil wählen');
    const options = await openTransferSelect(user, select);
    const suggestion = options.getByRole('option', {
      name: b.name + ' · Vorschlag',
    });
    expect(suggestion).toBeVisible();
    await user.click(suggestion);
    await user.click(
      dialog.getByRole('button', { name: 'Profilwechsel prüfen' }),
    );
    await dialog.findByText('Profil 0 → Profil 1');
  };
  await review();
  expect(api.preview).toHaveBeenCalledWith({
    id: row.id,
    revision: row.revision,
    profileId: b.id,
    profileRevision: b.revision,
    moveFrom: from,
  });
  return { api, dialog, user, review, opener, b };
}

it('T10 cancels a reviewed change, opens the same original after confirmation and returns to the inbox', async () => {
  const { api, dialog, user, review, opener, b } = await reviewMove();
  await user.click(dialog.getByRole('button', { name: 'Wechsel abbrechen' }));
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.undo).not.toHaveBeenCalled();
  await review();
  await user.click(dialog.getByRole('button', { name: 'Mail neu zuordnen' }));
  await dialog.findByText('Mail neu zugeordnet · Profil 1');
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(api.history).toHaveBeenLastCalledWith(b.id, true);
  await user.click(
    await dialog.findByRole('button', { name: 'Originalnachricht öffnen' }),
  );
  await dialog.findByText('Telefon: +49 123 456');
  expect(api.assignedMail).toHaveBeenCalledWith({
    account: row.account,
    revision: 'mail-r2',
    id: row.id,
    profileId: b.id,
  });
  expect(dialog.queryByRole('button', { name: 'Profil ändern' })).toBeNull();
  await user.click(dialog.getByRole('button', { name: 'Zurück' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(opener).toHaveFocus());
  expect(api.undo).not.toHaveBeenCalled();
});

it.each([403, 409])(
  'T10 drops the assignment review after HTTP %i without undo or retry',
  async (status) => {
    const { api, dialog, user } = await reviewMove();
    api.confirm.mockRejectedValueOnce({ status });
    await user.click(dialog.getByRole('button', { name: 'Mail neu zuordnen' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      status === 403 ? 'nicht verfügbar' : 'Stand hat sich geändert',
    );
    expect(
      dialog.queryByRole('button', { name: 'Mail neu zuordnen' }),
    ).toBeNull();
    expect(dialog.queryByText(row.subject)).toBeNull();
    expect(api.confirm).toHaveBeenCalledTimes(1);
    expect(api.undo).not.toHaveBeenCalled();
  },
);

it('T10 reopens a prior role pair for adjustment and rejects a substituted source role', async () => {
  const { api, profiles } = fixture();
  const [a, b] = profiles;
  const from = {
    account: row.account,
    operationId: 'op-2',
    profileId: b.id,
    profileRevision: b.revision,
    roleId: b.labels[0].id,
  };
  api.history.mockImplementation(async (id) =>
    id === b.id
      ? [
          {
            ...row,
            roleId: from.roleId,
            move: {
              from,
              previous: { profileId: a.id, roleId: a.labels[0].id },
              targets: [{ ...a, suggested: false }],
            },
          },
        ]
      : [],
  );
  const { user } = await setup(api);
  await user.click(
    await screen.findByRole('button', { name: 'Zugeordnete Mails' }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  await chooseTransferOption(
    user,
    dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
    b.name,
  );
  await user.click(
    await dialog.findByRole('button', { name: 'Profil ändern' }),
  );
  await user.click(
    dialog.getByRole('button', { name: /Vorherige Zuordnung auswählen/ }),
  );
  expect(api.preview).not.toHaveBeenCalled();
  await user.click(
    dialog.getByRole('button', { name: 'Profilwechsel prüfen' }),
  );
  await user.click(
    await dialog.findByRole('button', { name: 'Auswahl ändern' }),
  );
  await waitFor(() =>
    expect(
      dialog.getByRole('combobox', { name: 'Neues Profil' }),
    ).toHaveFocus(),
  );
  expect(api.confirm).not.toHaveBeenCalled();
  api.preview.mockImplementationOnce(async (selection) => ({
    selection: { ...selection, moveFrom: { ...from, roleId: 'different' } },
    token: 'wrong',
  }));
  await user.click(
    dialog.getByRole('button', { name: 'Profilwechsel prüfen' }),
  );
  await dialog.findByRole('alert');
  expect(api.confirm).not.toHaveBeenCalled();
  expect(dialog.queryByText(row.subject)).toBeNull();
});

it('T10 retries a lost reply using the same operation and forbids editing the pending review', async () => {
  const { api, dialog, user } = await reviewMove();
  api.confirm.mockRejectedValueOnce(new TypeError('offline'));
  await user.click(dialog.getByRole('button', { name: 'Mail neu zuordnen' }));
  await dialog.findByRole('alert');
  expect(dialog.queryByRole('button', { name: 'Auswahl ändern' })).toBeNull();
  await user.click(dialog.getByRole('button', { name: 'Mail neu zuordnen' }));
  await dialog.findByText('Mail neu zugeordnet · Profil 1');
  expect(api.confirm.mock.calls[0]).toEqual(api.confirm.mock.calls[1]);
  expect(api.preview).toHaveBeenCalledTimes(1);
});

it.each(['click', 'keyboard'])(
  'M05 %s files only one message without a contact',
  async (mode) => {
    const { api, page } = fixture();
    const { user, message } = await setup(api);
    await user.click(message);
    const card = await screen.findByRole('button', { name: firstProfileCard });
    api.list.mockResolvedValue(page([next]));
    if (mode === 'click') await user.click(card);
    else {
      card.focus();
      await user.keyboard('{Enter}');
    }
    expect(await screen.findByText('Profil 0 zugeordnet')).toBeVisible();
    expect(api.preview).toHaveBeenCalledExactlyOnceWith({
      id: row.id,
      revision: row.revision,
      profileId: 'profile-0-abcdef',
      profileRevision: 1,
    });
    expect(api.confirm).toHaveBeenCalledTimes(1);
    expect(api.confirm.mock.calls[0][0].selection).toEqual(
      api.preview.mock.calls[0][0],
    );
  },
);

async function filedPerson({
  personal = false,
  inProfile = true,
  liveType = true,
  one = false,
  matchingAddress = true,
} = {}) {
  const { api, profiles, result } = fixture(1);
  const [target] = profiles;
  const type = {
    ...target.labels[0],
    kind: 'contact' as const,
    id: 'existing-type',
    name: 'Fachkontakt',
    active: liveType,
  };
  target.labels.push(type);
  if (personal) target.personalOnly = true;
  const people = [
    {
      id: 'single-person',
      name: 'Lea Muster',
      scope: target.scope,
      companyId: '',
      email: row.address.toUpperCase(),
      contactType: type.id,
    },
    {
      id: 'company-person',
      name: 'Sascha Muster',
      scope: target.scope,
      companyId: 'company-1',
      email: row.address,
    },
    {
      id: 'wrong-sender',
      name: 'Falsche Adresse',
      scope: target.scope,
      companyId: '',
      email: 'other@synthetic.example',
      contactType: type.id,
    },
    {
      id: 'outside',
      name: 'Fremder Kontakt',
      scope: target.scope,
      companyId: '',
      email: row.address,
      contactType: type.id,
    },
  ];
  target.contacts = inProfile
    ? [people[0].id, ...(one ? [] : [people[1].id]), people[2].id]
    : [];
  target.companies = personal ? [] : ['company-1'];
  const catalog: Catalog = {
    profiles,
    accounts: [{ id: row.account, name: 'Persönlich' }],
    scopes: [{ id: target.scope, name: 'Prüfmandat' }],
    writeScopes: [target.scope],
    companies: [{ id: 'company-1', scope: target.scope, name: 'Studio A' }],
    contacts: matchingAddress ? people : [],
  };
  api.catalog.mockResolvedValue(catalog);
  api.history.mockResolvedValue([
    { ...row, operationId: 'filed-receipt', canAddContact: true },
  ]);
  api.detail.mockResolvedValue({ ...result, replyTo: row.address });
  api.confirm.mockImplementation(async ({ selection }) => ({
    id: 'filed-receipt',
    messageId: selection.id,
    profileId: selection.profileId,
    contactId: selection.contactId,
    companyId: selection.companyId,
  }));
  const { user } = await setup(api);
  const open = async () => {
    await user.click(
      await screen.findByRole('button', { name: 'Zugeordnete Mails' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
      target.name,
    );
    await user.click(
      await dialog.findByRole('button', { name: 'Person aufnehmen' }),
    );
    if (matchingAddress)
      await screen.findByRole('heading', {
        name: 'Vorhandene Person auswählen',
      });
  };
  await open();
  return { api, user, open, target, type };
}

it('requires choosing an exact-address private profile member, then links only that person', async () => {
  const { api, user, target, type } = await filedPerson({
    personal: true,
    one: true,
  });
  const picker = screen.getByRole('combobox', { name: 'Kontakt' });
  expect(picker).toHaveTextContent('Person auswählen …');
  expect(screen.queryByRole('textbox', { name: 'Kontakt anlegen' })).toBeNull();
  const review = screen.getByRole('button', { name: 'Kontakt prüfen' });
  expect(review).toBeDisabled();
  expect(api.preview).not.toHaveBeenCalled();
  const people = await openTransferSelect(user, picker);
  expect(people.getAllByRole('option')).toHaveLength(2);
  await user.click(
    people.getByRole('option', { name: 'Lea Muster · single-p' }),
  );
  expect(
    screen.getByText(
      'Lea Muster · Fachkontakt · Ohne Firma · Nur diese Nachricht',
    ),
  ).toBeVisible();
  await user.click(review);
  const expected = {
    id: row.id,
    revision: row.revision,
    profileId: target.id,
    profileRevision: target.revision,
    afterAssignment: 'filed-receipt',
    contactId: 'single-person',
    contactType: type.id,
  };
  expect(api.preview).toHaveBeenCalledExactlyOnceWith(expected);
  expect(api.confirm).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole('button', { name: 'Person verknüpfen' }),
  );
  expect(api.confirm).toHaveBeenCalledExactlyOnceWith(
    { token: 'preview-1', selection: expected },
    expect.any(String),
  );
});

it('shows two people sharing the sender address without choosing either and associates only the selected legacy company', async () => {
  const { api, user, target, type } = await filedPerson();
  const picker = screen.getByRole('combobox', { name: 'Kontakt' });
  expect(picker).toHaveTextContent('Person auswählen …');
  const people = await openTransferSelect(user, picker);
  expect(people.getAllByRole('option')).toHaveLength(3);
  expect(
    people.queryByRole('option', {
      name: /Fremder Kontakt|Falsche Adresse/u,
    }),
  ).toBeNull();
  await user.click(
    people.getByRole('option', { name: 'Sascha Muster · Studio A · company-' }),
  );
  expect(screen.getByRole('button', { name: 'Kontakt prüfen' })).toBeDisabled();
  const contactType = screen.getByRole('combobox', { name: 'Kontaktart' });
  expect(contactType).toHaveTextContent('Weiter ohne Auswahl');
  await chooseTransferOption(user, contactType, 'Fachkontakt · existing');
  expect(
    screen.getByText(
      'Sascha Muster · Fachkontakt · Studio A · Nur diese Nachricht',
    ),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Kontakt prüfen' }));
  expect(api.preview).toHaveBeenCalledExactlyOnceWith({
    id: row.id,
    revision: row.revision,
    profileId: target.id,
    profileRevision: target.revision,
    afterAssignment: 'filed-receipt',
    contactId: 'company-person',
    companyId: 'company-1',
    contactType: type.id,
  });
});

it.each([{ inProfile: false }, { liveType: false }])(
  'does not offer a new person for an existing sender with no eligible match (%j)',
  async (options) => {
    const { api } = await filedPerson(options);
    expect(
      screen.getByText(/Diese Absenderadresse ist bereits erfasst/u),
    ).toBeVisible();
    expect(
      screen.queryByRole('textbox', { name: 'Kontakt anlegen' }),
    ).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Kontakt' })).toBeNull();
    expect(api.preview).not.toHaveBeenCalled();
  },
);

it.each(['button', 'Escape'])(
  'cancels the filed-person decision and requires a fresh selection after %s',
  async (method) => {
    const { api, user, target } = await filedPerson({ one: true });
    const picker = screen.getByRole('combobox', { name: 'Kontakt' });
    await chooseTransferOption(user, picker, 'Lea Muster · single-p');
    await user.click(screen.getByRole('button', { name: 'Kontakt prüfen' }));
    await screen.findByRole('button', { name: 'Person verknüpfen' });
    if (method === 'Escape') await user.keyboard('{Escape}');
    else
      await user.click(
        screen.getByRole('button', { name: 'Personenwahl abbrechen' }),
      );
    expect(api.confirm).not.toHaveBeenCalled();
    const history = within(await screen.findByRole('dialog'));
    expect(
      history.getByRole('combobox', { name: 'Bisheriges Profil' }),
    ).toHaveTextContent(target.name);
    const origin = await history.findByRole('button', {
      name: 'Person aufnehmen',
    });
    await waitFor(() => expect(origin).toHaveFocus());
    await user.click(origin);
    await screen.findByRole('heading', { name: 'Vorhandene Person auswählen' });
    expect(screen.getByRole('combobox', { name: 'Kontakt' })).toHaveTextContent(
      'Person auswählen …',
    );
    expect(
      screen.getByRole('button', { name: 'Kontakt prüfen' }),
    ).toBeDisabled();
  },
);

it('retains the after-filing new-contact review for an address with no known match', async () => {
  const { api, user, target, type } = await filedPerson({
    personal: true,
    matchingAddress: false,
  });
  const name = await screen.findByRole('textbox', { name: 'Kontakt anlegen' });
  expect(name).toHaveValue(row.sender);
  expect(
    screen.queryByRole('heading', { name: 'Vorhandene Person auswählen' }),
  ).toBeNull();
  const review = screen.getByRole('button', { name: 'Kontakt prüfen' });
  expect(review).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Fachkontakt' }));
  await user.click(review);
  expect(api.preview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      id: row.id,
      afterAssignment: 'filed-receipt',
      profileId: target.id,
      newContact: row.sender,
      contactType: type.id,
    }),
  );
  expect(api.confirm).not.toHaveBeenCalled();
});

it('offers Spam prüfen only for the personal scope and reloads the assignment list on a local review change', async () => {
  const { api, profiles } = fixture(1);
  api.catalog.mockResolvedValue({
    profiles,
    accounts: [
      { id: row.account, name: 'Persönlich' },
      { id: 'team-account', name: 'Team', team: true },
    ],
    scopes: [{ id: 'shape', name: 'Vertrieb' }],
    companies: [],
    contacts: [],
  });
  const entry = vi
    .spyOn(MailReview, 'ProfileMailReview')
    .mockImplementation(({ allowed, spamEntry }) => (
      <button type='button' title={allowed.join(',')}>
        {spamEntry ? 'Spam prüfen' : 'Absender prüfen'}
      </button>
    ));
  try {
    const { user } = await setup(api);
    expect(
      await screen.findByRole('button', { name: 'Spam prüfen' }),
    ).toHaveAttribute('title', row.account);
    const account = screen.getByRole('combobox', { name: 'Postfach' });
    expect(account).toHaveTextContent('Alle Postfächer');
    await chooseTransferOption(user, account, 'Team');
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ account: 'team-account' }),
      ),
    );
    expect(screen.queryByRole('button', { name: 'Spam prüfen' })).toBeNull();
    await chooseTransferOption(user, account, 'Persönlich');
    expect(
      await screen.findByRole('button', { name: 'Spam prüfen' }),
    ).toHaveAttribute('title', row.account);
    await chooseTransferOption(user, account, 'Alle Postfächer');
    expect(account).toHaveTextContent('Alle Postfächer');
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ account: undefined }),
      ),
    );
    const before = api.list.mock.calls.length;
    await act(async () =>
      announceDataChange({ scopes: ['workspace/profileDesk/mails'] }),
    );
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(before + 1));
  } finally {
    entry.mockRestore();
  }
});

it('requires a new queue snapshot before assigning a mail whose revision changed', async () => {
  const { api, page, result } = fixture();
  const updated = { ...row, revision: 'mail-r2' };
  api.detail.mockResolvedValue({ ...result, ...updated });
  const { user, message } = await setup(api);
  await user.click(message);

  const conflict = await screen.findByRole('alert');
  expect(conflict).toHaveTextContent('Auswahl erneut prüfen');
  expect(screen.queryByRole('button', { name: firstProfileCard })).toBeNull();
  expect(api.preview).not.toHaveBeenCalled();

  api.list.mockResolvedValue(page([updated, next]));
  await user.click(
    within(conflict).getByRole('button', { name: 'Erneut versuchen' }),
  );
  await user.click(
    await screen.findByRole('button', { name: firstProfileCard }),
  );
  expect(api.preview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: row.id, revision: updated.revision }),
  );
});

it('requires choosing the updated profile before rebuilding the decision', async () => {
  const { api, profiles, result } = fixture();
  const updated = { ...profiles[0], revision: profiles[0].revision + 1 };
  api.detail.mockImplementation(async (_id, revision?: string) =>
    revision
      ? { ...result, profiles: [updated, ...profiles.slice(1)] }
      : result,
  );
  const { user, message } = await setup(api);
  await user.click(message);
  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  await user.click(screen.getByRole('button', { name: firstProfileCard }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Bitte erneut auswählen',
  );
  expect(screen.queryByRole('button', { name: 'Zuordnung prüfen' })).toBeNull();
  expect(api.preview).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: firstProfileCard }));
  await user.click(
    await screen.findByRole('button', { name: 'Nur Mail zuordnen' }),
  );
  await user.click(screen.getByRole('button', { name: 'Zuordnung prüfen' }));
  expect(api.preview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      profileId: updated.id,
      profileRevision: updated.revision,
    }),
  );
});

it('does not confirm a late quick preview after profile access is withdrawn', async () => {
  const { api, page, profiles } = fixture();
  const pending = Promise.withResolvers<Decision>();
  api.preview.mockReturnValue(pending.promise);
  const { user, message } = await setup(api, true);
  await user.click(message);
  await user.click(
    await screen.findByRole('button', { name: firstProfileCard }),
  );
  expect(api.preview).toHaveBeenCalledTimes(1);

  api.list.mockResolvedValue(page([]));
  act(() => withdrawTrialAccess(profiles[0].id));
  await act(async () =>
    pending.resolve({
      token: 'superseded-preview',
      selection: api.preview.mock.calls[0][0],
    }),
  );

  expect(await screen.findByText('Alles zugeordnet')).toBeVisible();
  expect(screen.queryByRole('button', { name: firstProfileCard })).toBeNull();
  expect(api.confirm).not.toHaveBeenCalled();
});

it('restores keyboard focus from the decision to the chosen profile and queue', async () => {
  const { api } = fixture();
  const { user, message } = await setup(api, true);
  message.focus();
  await user.keyboard('{Enter}');
  const reader = within(await screen.findByRole('dialog'));
  await user.click(
    reader.getByRole('button', { name: 'Profil wählen' }),
  );
  await user.click(
    await screen.findByRole('button', {
      name: 'Weitere Optionen vor der Zuordnung',
    }),
  );
  const card = screen.getByRole('button', { name: firstProfileCard });
  card.focus();
  await user.keyboard('{Enter}');
  await user.click(
    await screen.findByRole('button', { name: 'Nur Mail zuordnen' }),
  );
  await user.click(screen.getByRole('button', { name: 'Zuordnung prüfen' }));
  const confirm = await screen.findByRole('button', {
    name: /^Mail zuordnen$/u,
  });
  await waitFor(() => expect(confirm).toHaveFocus());

  await user.keyboard('{Escape}');
  await waitFor(() => expect(card).toHaveFocus());
  await user.keyboard('{Escape}');
  await waitFor(() => expect(message).toHaveFocus());
  expect(api.confirm).not.toHaveBeenCalled();
});

it('returns from a cancelled undo to the same history entry and retains the profile', async () => {
  const { api, profiles } = fixture(1);
  api.history.mockResolvedValue([
    { ...row, operationId: 'receipt-1', groupSize: 1 },
  ]);
  const { user } = await setup(api, true);
  await user.click(screen.getByRole('button', { name: 'Zugeordnete Mails' }));
  const history = within(await screen.findByRole('dialog'));
  const profile = history.getByRole('combobox', { name: 'Bisheriges Profil' });
  await chooseTransferOption(user, profile, profiles[0].name);
  await user.click(await history.findByRole('button', { name: 'Rückgängig' }));
  const confirm = within(await screen.findByRole('dialog'));
  expect(
    confirm.getByRole('heading', { name: 'Zuordnung zurücknehmen?' }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  const origin = await history.findByRole('button', { name: 'Rückgängig' });
  await waitFor(() => expect(origin).toHaveFocus());
  expect(
    history.getByRole('combobox', { name: 'Bisheriges Profil' }),
  ).toHaveTextContent(profiles[0].name);
  expect(api.undo).not.toHaveBeenCalled();
});

it('retries the same assigned original after a temporary failure and discards a late result on withdrawal', async () => {
  const { api, profiles } = fixture(1);
  const load = api.assignedMail.getMockImplementation()!;
  const late = Promise.withResolvers<Awaited<ReturnType<typeof load>>>();
  api.assignedMail
    .mockRejectedValueOnce({ status: 503 })
    .mockReturnValueOnce(late.promise);
  const { user } = await setup(api, true);
  await user.click(screen.getByRole('button', { name: 'Zugeordnete Mails' }));
  const history = within(await screen.findByRole('dialog'));
  await chooseTransferOption(
    user,
    history.getByRole('combobox', { name: 'Bisheriges Profil' }),
    profiles[0].name,
  );
  await user.click(
    await history.findByRole('button', { name: 'Originalnachricht öffnen' }),
  );
  const retry = await history.findByRole('button', {
    name: 'Erneut versuchen',
  });
  await user.click(retry);
  const [first, second] = api.assignedMail.mock.calls;
  expect(second).toEqual(first);
  act(() => withdrawTrialAccess(profiles[0].id));
  const mail = await load(first[0]);
  await act(async () => late.resolve(mail));
  expect(screen.queryByText(mail.body)).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('hides obsolete matches while searching and restores focus to search when filters are cleared', async () => {
  const { api, page } = fixture();
  api.list.mockImplementation(async ({ search }) =>
    page(search ? [] : [row, next]),
  );
  const { user, message } = await setup(api, true);
  const search = screen.getByRole('textbox');
  await user.type(search, 'unbekannt');
  expect(message).not.toBeVisible();
  expect(search).toHaveFocus();
  await waitFor(() =>
    expect(api.list).toHaveBeenLastCalledWith({
      account: undefined,
      search: 'unbekannt',
      filter: 'open',
    }),
  );
  await user.click(screen.getByRole('button', { name: 'Zurücksetzen' }));
  expect(search).toHaveFocus();
  expect(
    await screen.findByRole('button', { name: /Stoffmuster im Dezember/u }),
  ).toBeVisible();
});

it('T10 keeps duplicate firm types distinct and rejects a different original in the receipt', async () => {
  const { api, profiles } = fixture(2);
  const [a, b] = profiles;
  const companyId = 'original-company';
  for (const item of profiles) item.companies = [companyId];
  const kind = {
    ...a.labels[0],
    kind: 'company' as const,
    name: 'Betrieb',
    id: 'source-type',
  };
  a.labels.push(kind);
  b.labels.push({ ...kind, id: 'abcdefgh1-1' }, { ...kind, id: 'abcdefgh2-2' });
  const from = {
    account: row.account,
    operationId: 'op-2',
    profileId: a.id,
    profileRevision: a.revision,
    companyId,
    companyType: kind.id,
    linkVersion: 'original',
  };
  api.history.mockResolvedValue([
    {
      ...row,
      move: {
        from,
        originals: { company: 'Druckerei Nord' },
        targets: [{ ...b, suggested: false }],
      },
    },
  ]);
  const { user } = await setup(api);
  await user.click(
    await screen.findByRole('button', { name: 'Zugeordnete Mails' }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  await chooseTransferOption(
    user,
    dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
    a.name,
  );
  await user.click(
    await dialog.findByRole('button', { name: 'Profil ändern' }),
  );
  await chooseTransferOption(
    user,
    dialog.getByRole('combobox', { name: 'Neues Profil' }),
    b.name,
  );
  const check = dialog.getByRole('button', { name: 'Profilwechsel prüfen' });
  expect(check).toBeDisabled();
  await chooseTransferOption(
    user,
    dialog.getByRole('combobox', { name: 'Firmenart im neuen Profil' }),
    'Betrieb · abcdefgh2',
  );
  await user.click(check);
  const confirm = await dialog.findByRole('button', {
    name: 'Mail neu zuordnen',
  });
  expect(dialog.getByText('Firmenart · Betrieb · abcdefgh2')).toBeVisible();
  expect(api.preview).toHaveBeenCalledWith(
    expect.objectContaining({
      companyId,
      moveFrom: from,
      companyType: 'abcdefgh2-2',
    }),
  );
  api.confirm.mockResolvedValueOnce({
    profileId: b.id,
    id: 'receipt',
    messageId: row.id,
    companyId: 'other',
  });
  await user.click(confirm);
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'Stand hat sich geändert',
  );
  expect(dialog.queryByText(/Druckerei Nord/)).toBeNull();
  expect(dialog.queryByText(/Mail neu zugeordnet/)).toBeNull();
});

it('T10 reloads an interrupted history in place and never offers retry on permission loss', async () => {
  const { api, profiles } = fixture();
  const [a, b] = profiles;
  api.history
    .mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce([row])
    .mockRejectedValueOnce({ status: 403 });
  const { user } = await setup(api);
  await user.click(
    await screen.findByRole('button', { name: 'Zugeordnete Mails' }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  const choose = (profile: Profile) =>
    chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
      profile.name,
    );
  await choose(a);
  const retry = await dialog.findByRole('button', { name: 'Erneut versuchen' });
  expect(dialog.queryByText('Kein Eintrag verfügbar.')).toBeNull();
  await user.click(retry);
  expect(await dialog.findByText(row.subject)).toBeVisible();
  expect(api.history).toHaveBeenLastCalledWith(a.id, true);
  await choose(b);
  expect(await dialog.findByRole('alert')).toHaveTextContent('nicht verfügbar');
  expect(dialog.queryByText(row.subject)).toBeNull();
  expect(dialog.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
});

it.each(['partial', 'preview', 'receipt'])(
  'T10 batch rejects incomplete group at %s',
  async (phase) => {
    const { api, profiles } = fixture(2);
    const [a, b] = profiles;
    const operationId = 'group-1';
    const from = {
      operationId,
      profileId: a.id,
      profileRevision: a.revision,
      groupVersion: 'v1',
      account: row.account,
    };
    const rows = [row, next].map((r) => ({
      ...r,
      operationId,
      groupSize: 2,
      move: { from, targets: [{ ...b, suggested: false }] },
    }));
    api.history.mockResolvedValue(
      phase === 'partial' ? rows.slice(0, 1) : rows,
    );
    if (phase === 'preview')
      api.preview.mockImplementationOnce(async (selection) => ({
        token: 'other',
        selection: { ...selection, more: ['other'] },
      }));
    const { user } = await setup(api);
    await user.click(
      await screen.findByRole('button', { name: 'Zugeordnete Mails' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
      a.name,
    );
    await dialog.findByText(row.subject);
    if (phase === 'partial') {
      expect(
        dialog.queryByRole('button', { name: /Gruppe wechseln|Profil ändern/ }),
      ).toBeNull();
      return;
    }
    await user.click(
      dialog.getByRole('button', { name: 'Gruppe wechseln · 2 Mails' }),
    );
    await chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: 'Neues Profil' }),
      b.name,
    );
    await user.click(
      dialog.getByRole('button', { name: 'Profilwechsel prüfen' }),
    );
    expect(api.preview).toHaveBeenCalledWith(
      expect.objectContaining({ id: row.id, more: [next.id], moveFrom: from }),
    );
    if (phase === 'receipt')
      await user.click(
        await dialog.findByRole('button', {
          name: 'Alle 2 Mails neu zuordnen',
        }),
      );
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Stand hat sich geändert',
    );
    expect(api.confirm).toHaveBeenCalledTimes(phase === 'receipt' ? 1 : 0);
    expect(dialog.queryByText(/Gruppe neu zugeordnet/)).toBeNull();
  },
);

it.each(['preview', 'receipt'])(
  'T10 rule asks again on adjustment and rejects a substituted %s',
  async (phase) => {
    const { api, profiles } = fixture(2);
    const [a, b] = profiles;
    const operationId = 'single-rule';
    const from = {
      operationId,
      profileId: a.id,
      profileRevision: a.revision,
      ruleSince: '2026-11-20T14:00:00.000Z',
      account: row.account,
    };
    api.history.mockResolvedValue([
      {
        ...row,
        operationId,
        groupSize: 1,
        hasRule: true,
        move: { from, targets: [{ ...b, suggested: false }] },
      },
    ]);
    const { user } = await setup(api);
    await user.click(
      await screen.findByRole('button', { name: 'Zugeordnete Mails' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
      a.name,
    );
    await user.click(
      await dialog.findByRole('button', { name: 'Profil ändern' }),
    );
    await chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: 'Neues Profil' }),
      b.name,
    );
    const review = async () => {
      const check = dialog.getByRole('checkbox', {
        name: 'Absenderregel ins Zielprofil übernehmen',
      });
      expect(check).not.toBeChecked();
      const action = dialog.getByRole('button', {
        name: 'Profilwechsel prüfen',
      });
      expect(action).toBeDisabled();
      await user.click(check);
      await user.click(action);
    };
    await review();
    expect(api.preview).toHaveBeenCalledWith(
      expect.objectContaining({ moveFrom: from, transferRule: true }),
    );
    await user.click(
      await dialog.findByRole('button', { name: 'Auswahl ändern' }),
    );
    if (phase === 'preview')
      api.preview.mockImplementationOnce(async (selection) => ({
        token: 'other',
        selection: { ...selection, transferRule: undefined },
      }));
    await review();
    if (phase === 'receipt')
      await user.click(
        await dialog.findByRole('button', {
          name: 'Mail und Regel übertragen',
        }),
      );
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Stand hat sich geändert',
    );
    expect(api.confirm).toHaveBeenCalledTimes(phase === 'receipt' ? 1 : 0);
    expect(dialog.queryByText(/Zuordnung und Regel übertragen/)).toBeNull();
  },
);

it.each(['recipient', 'preview', 'receipt'])(
  'T10 shared original rejects an inconsistent %s',
  async (phase) => {
    const { api, profiles } = fixture(3);
    const [a, b, c] = profiles;
    const operationId = 'shared';
    const from = {
      account: row.account,
      operationId,
      profileId: a.id,
      profileRevision: a.revision,
      shareVersion: 'set-A',
    };
    const share = {
      profileId: c.id,
      revision: c.revision + (phase === 'recipient' ? 1 : 0),
      messageIds: [row.id],
      files: 1,
    };
    api.history.mockResolvedValue([
      {
        ...row,
        operationId,
        groupSize: 1,
        move: {
          from,
          shares: [share],
          targets: [b, c].map((p) => ({ ...p, suggested: false })),
        },
      },
    ]);
    const { user } = await setup(api);
    await user.click(
      await screen.findByRole('button', { name: 'Zugeordnete Mails' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await chooseTransferOption(
      user,
      dialog.getByRole('combobox', { name: 'Bisheriges Profil' }),
      a.name,
    );
    await user.click(
      await dialog.findByRole('button', { name: 'Profil ändern' }),
    );
    const check = dialog.getByRole('button', { name: 'Profilwechsel prüfen' });
    if (phase === 'recipient') {
      expect(check).toBeDisabled();
      expect(dialog.queryByText('Bestehende Freigaben beibehalten')).toBeNull();
      expect(api.preview).not.toHaveBeenCalled();
      return;
    }
    const list = await openTransferSelect(
      user,
      dialog.getByRole('combobox', { name: 'Neues Profil' }),
    );
    expect(list.queryByRole('option', { name: c.name })).toBeNull();
    await user.click(list.getByRole('option', { name: b.name }));
    expect(check).toBeDisabled();
    await user.click(
      dialog.getByRole('checkbox', {
        name: 'Bestehende Freigaben beibehalten',
      }),
    );
    if (phase === 'preview')
      api.preview.mockImplementationOnce(async (selection) => ({
        token: 'stale',
        selection: {
          ...selection,
          moveFrom: { ...from, shareVersion: 'set-B' },
        },
      }));
    await user.click(check);
    expect(api.preview).toHaveBeenCalledWith(
      expect.objectContaining({ retainShares: true, moveFrom: from }),
    );
    if (phase === 'receipt')
      await user.click(
        await dialog.findByRole('button', {
          name: 'Wechsel mit Freigaben bestätigen',
        }),
      );
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Stand hat sich geändert',
    );
    expect(api.confirm).toHaveBeenCalledTimes(phase === 'receipt' ? 1 : 0);
    expect(dialog.queryByText(/Freigaben erhalten/)).toBeNull();
  },
);

it('keeps focus in the queue while retrying a failed filter and announces its empty result', async () => {
  const { api, page } = fixture();
  api.list.mockImplementation(async ({ filter }) => {
    if (filter === 'later') throw Error('Synthetic transport failure');
    return page([row, next]);
  });
  const { user, message } = await setup(api);
  const filters = screen.getByRole('group', { name: 'Nachrichtenstatus' });
  await user.click(within(filters).getByRole('button', { name: 'Später' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(
    'Der Eingang konnte nicht vollständig geladen werden.',
  );
  expect(message).not.toBeInTheDocument();

  const delayed = Promise.withResolvers<MailPage>();
  api.list.mockReturnValueOnce(delayed.promise);
  await user.click(
    within(alert).getByRole('button', { name: 'Erneut versuchen' }),
  );
  const queue = screen.getByRole('region', { name: 'Noch zuordnen' });
  expect(queue).toHaveFocus();
  await act(async () => delayed.resolve(page([])));
  expect(await within(queue).findByRole('status')).toHaveTextContent(
    'Keine späteren Nachrichten',
  );
  expect(within(queue).queryByRole('list')).toBeNull();
  expect(
    within(filters).getByRole('button', { name: 'Später' }),
  ).toHaveAttribute('aria-pressed', 'true');
});
