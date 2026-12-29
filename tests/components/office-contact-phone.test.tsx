import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { ContactPhoneClient, Profile } from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { contactPhoneText } from '../../client/locales/contact-phone.js';
import { ContactPhone } from '../../client/pages/profile-preview/ContactPhone.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

const profile: Profile = {
  ...blankProfile,
  id: 'a-profile',
  scope: 'a-scope',
  revision: 3,
};
const first = {
  ref: 'a'.repeat(58) + '001001',
  name: 'Synthetische Musterperson',
  company: 'Synthetische Musterfirma',
};
const second = { ...first, ref: 'a'.repeat(58) + '001002' };
const stored = '+49111222';
const input = '+49 (123) 456';
const next = '+49123456';

type Results = Awaited<ReturnType<ContactPhoneClient['findPhone']>>;
type Details = Awaited<ReturnType<ContactPhoneClient['reviewPhone']>>;

async function setup({
  locale = 'de-DE',
  width = 320,
  contactId,
  initialMatch,
}: {
  locale?: string;
  width?: number;
  contactId?: string;
  initialMatch?: Promise<Results>;
} = {}) {
  const t = contactPhoneText(locale).label;
  const user = userEvent.setup();
  const findPhone = vi.fn<ContactPhoneClient['findPhone']>(async () => ({
    rows: [first],
    total: 1,
  }));
  if (initialMatch) findPhone.mockReturnValueOnce(initialMatch);
  const reviewPhone = vi.fn<ContactPhoneClient['reviewPhone']>(
    async ({ value }) => ({
      name: first.name,
      company: first.company,
      current: stored,
      ...(value && { next, proof: 'preview-proof' }),
    }),
  );
  const savePhone = vi.fn<ContactPhoneClient['savePhone']>(async () => ({
    id: 'synthetic-receipt',
  }));
  const api = { findPhone, reviewPhone, savePhone };
  const viewport = (
    active = profile,
    service: ContactPhoneClient = api,
    target = contactId,
  ) => (
    <div style={{ width }}>
      <ContactPhone api={service} profile={active} contactId={target} />
    </div>
  );
  const app = await renderWithApp(viewport(), { locale });
  const button = (label: string) =>
    screen.getByRole('button', { name: label, exact: true });
  const field = (label: string) =>
    screen.getByRole('textbox', { name: label, exact: true });
  const search = async (term: string) => {
    await user.clear(field(t('nameSearch')));
    await user.type(field(t('nameSearch')), term);
    await user.keyboard('{Enter}');
  };
  const choose = async (candidate = first) =>
    user.click(
      await screen.findByRole('button', {
        name: new RegExp(candidate.ref.slice(-6)),
      }),
    );
  const enter = async (number = input) => {
    const value = field(t('newNumber'));
    await user.clear(value);
    await user.type(value, number);
  };
  const preview = async () => {
    await user.click(button(t('preview')));
    await screen.findByRole('heading', { name: t('reviewTitle') });
  };
  const openConfirmation = async () => {
    await user.click(button(t('confirmTitle')));
    return within(await screen.findByRole('alertdialog'));
  };
  return {
    t,
    user,
    button,
    field,
    search,
    choose,
    enter,
    preview,
    openConfirmation,
    findPhone,
    reviewPhone,
    savePhone,
    api,
    rerender: (active: Profile, service = api, target = contactId) =>
      app.rerender(viewport(active, service, target)),
  };
}

it('requires choosing even a single match and submits exactly the reviewed phone and proof after explicit confirmation', async () => {
  const {
    t,
    user,
    search,
    choose,
    enter,
    preview,
    openConfirmation,
    findPhone,
    reviewPhone,
    savePhone,
  } = await setup();
  await search(' Muster ');
  const request = findPhone.mock.calls[0][0];
  expect(request).toMatchObject({
    profileId: profile.id,
    profileRevision: 3,
    search: 'Muster',
    page: 1,
    operation: expect.stringMatching(/^[\da-f-]{36}$/u),
  });
  expect(reviewPhone).not.toHaveBeenCalled();
  expect(
    screen.queryByRole('textbox', { name: 'Neue Telefonnummer' }),
  ).toBeNull();
  await choose();
  const { profileId, profileRevision, operation } = request;
  const target = { profileId, profileRevision, operation, ref: first.ref };
  expect(reviewPhone).toHaveBeenCalledExactlyOnceWith(target);
  expect(await screen.findByText(stored)).toBeVisible();
  await enter();
  await preview();
  expect(reviewPhone.mock.lastCall).toEqual([{ ...target, value: input }]);
  expect(savePhone).not.toHaveBeenCalled();
  let dialog = await openConfirmation();
  expect(
    dialog.getByText('Synthetische Musterperson · Kennung …001001'),
  ).toBeVisible();
  expect(dialog.getByText(first.company)).toBeVisible();
  expect(dialog.getByText(stored)).toBeVisible();
  expect(dialog.getByText(next)).toBeVisible();
  await user.keyboard('{Escape}');
  expect(savePhone).not.toHaveBeenCalled();
  dialog = await openConfirmation();
  await user.click(dialog.getByRole('button', { name: t('confirm') }));
  expect(savePhone).toHaveBeenCalledExactlyOnceWith({
    ...target,
    value: input,
    proof: 'preview-proof',
  });
  expect(
    await screen.findByText(
      'Telefonänderung gespeichert · Beleg synthetic-receipt',
    ),
  ).toBeVisible();
  expect(screen.queryByText(stored)).toBeNull();
  await search('Muster');
  expect(findPhone.mock.lastCall?.[0].operation).not.toBe(operation);
});

it('loads the selected contact ID directly and keeps preview and save bound to its operation', async () => {
  const contactId = 'synthetic-selected-contact';
  const {
    t,
    user,
    enter,
    preview,
    openConfirmation,
    findPhone,
    reviewPhone,
    savePhone,
  } = await setup({ contactId });
  expect(await screen.findByText(stored)).toBeVisible();
  expect(screen.queryByRole('textbox', { name: t('nameSearch') })).toBeNull();
  expect(screen.queryByRole('list', { name: t('results') })).toBeNull();
  const operation = findPhone.mock.calls[0][0].operation;
  const context = {
    profileId: profile.id,
    profileRevision: profile.revision,
    operation,
  };
  const target = { ...context, ref: first.ref };
  expect(findPhone).toHaveBeenCalledExactlyOnceWith({ ...context, contactId });
  expect(reviewPhone).toHaveBeenCalledExactlyOnceWith(target);
  expect(savePhone).not.toHaveBeenCalled();
  await enter();
  await preview();
  expect(reviewPhone).toHaveBeenLastCalledWith({ ...target, value: input });
  expect(savePhone).not.toHaveBeenCalled();
  const dialog = await openConfirmation();
  await user.click(dialog.getByRole('button', { name: t('confirm') }));
  expect(savePhone).toHaveBeenCalledExactlyOnceWith({
    ...target,
    value: input,
    proof: 'preview-proof',
  });
  expect(await screen.findByText(/Telefonänderung gespeichert/u)).toBeVisible();
  expect(findPhone).toHaveBeenCalledTimes(1);
});

it('rejects a multiple-candidate response to a direct lookup without starting a review', async () => {
  const { reviewPhone, savePhone, findPhone, t } = await setup({
    contactId: 'synthetic-selected-contact',
    initialMatch: Promise.resolve({ rows: [first, second], total: 2 }),
  });
  expect(await screen.findByRole('alert')).toHaveTextContent(t('denied'));
  expect(reviewPhone).not.toHaveBeenCalled();
  expect(savePhone).not.toHaveBeenCalled();
  expect(findPhone).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('textbox', { name: t('nameSearch') })).toBeNull();
});

it('does not open a stale reference after the selected contact changes', async () => {
  const late = Promise.withResolvers<Results>();
  const { api, rerender, findPhone, reviewPhone } = await setup({
    contactId: 'older-contact',
    initialMatch: late.promise,
  });
  findPhone.mockResolvedValueOnce({ rows: [second], total: 1 });
  rerender(profile, api, 'new-contact');
  expect(await screen.findByText(stored)).toBeVisible();
  await act(async () => late.resolve({ rows: [first], total: 1 }));
  expect(reviewPhone).toHaveBeenCalledExactlyOnceWith({
    profileId: profile.id,
    profileRevision: profile.revision,
    operation: findPhone.mock.calls[1][0].operation,
    ref: second.ref,
  });
  expect(screen.queryByText(/…001001/u)).toBeNull();
});

it('clears direct-mode details, preview and dialog if the save right is withdrawn', async () => {
  const { t, user, enter, preview, openConfirmation, savePhone, findPhone } =
    await setup({ contactId: 'synthetic-selected-contact' });
  expect(await screen.findByText(stored)).toBeVisible();
  await enter();
  await preview();
  savePhone.mockRejectedValueOnce({ status: 403 });
  const dialog = await openConfirmation();
  await user.click(dialog.getByRole('button', { name: t('confirm') }));
  expect(await screen.findByRole('alert')).toHaveTextContent(t('denied'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByText(stored)).toBeNull();
  expect(screen.queryByText(next)).toBeNull();
  expect(screen.queryByRole('textbox', { name: t('nameSearch') })).toBeNull();
  expect(findPhone).toHaveBeenCalledTimes(1);
});

it('shows twenty results per page and distinguishes identical names and companies with explicit references', async () => {
  const { search, user, button, choose, findPhone, reviewPhone } =
    await setup();
  const other = Array.from({ length: 18 }, (_, i) => ({
    ref: 'b'.repeat(60) + String(i).padStart(4, '0'),
    name: `Synthetische Person ${i}`,
    company: first.company,
  }));
  findPhone
    .mockResolvedValueOnce({ rows: [first, second, ...other], total: 21 })
    .mockResolvedValueOnce({ rows: [other[0]], total: 21 });
  await search('Muster');
  const list = within(
    await screen.findByRole('list', { name: 'Zugeordnete Personen' }),
  );
  expect(list.getAllByRole('listitem')).toHaveLength(20);
  expect(
    list.getByRole('button', { name: /Musterfirma · Kennung …001001/ }),
  ).toBeVisible();
  expect(
    list.getByRole('button', { name: /Musterfirma · Kennung …001002/ }),
  ).toBeVisible();
  await choose(second);
  expect(reviewPhone.mock.lastCall?.[0].ref).toBe(second.ref);
  await user.click(button('Nächste Seite'));
  expect(await screen.findByText('Seite 2 von 2 · 21 Treffer')).toBeVisible();
  expect(
    screen.getByRole('list', { name: 'Zugeordnete Personen' }).children,
  ).toHaveLength(1);
  expect(findPhone.mock.calls[1][0]).toEqual({
    ...findPhone.mock.calls[0][0],
    page: 2,
  });
  expect(screen.queryByText(stored)).toBeNull();
});

it('clears a stale preview on conflict, refreshes the same target, then discards all protected state on denial', async () => {
  const {
    t,
    user,
    button,
    field,
    search,
    choose,
    enter,
    preview,
    openConfirmation,
    findPhone,
    reviewPhone,
    savePhone,
  } = await setup();
  await search('Muster');
  await choose();
  await enter();
  await preview();
  savePhone
    .mockRejectedValueOnce({ status: 409 })
    .mockRejectedValueOnce({ status: 403 });
  let dialog = await openConfirmation();
  await user.click(dialog.getByRole('button', { name: t('confirm') }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Der Stand hat sich geändert',
  );
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByText(stored)).toBeNull();
  expect(screen.queryByText(/Beleg/)).toBeNull();
  reviewPhone
    .mockResolvedValueOnce({ ...first, current: '+49000000' })
    .mockResolvedValueOnce({
      ...first,
      current: '+49000000',
      next,
      proof: 'renewed-proof',
    });
  await user.click(button('Aktuellen Stand erneut prüfen'));
  expect(await screen.findByText('+49000000')).toBeVisible();
  expect(field(t('newNumber'))).toHaveValue(input);
  expect(reviewPhone.mock.lastCall?.[0]).toMatchObject({
    ref: first.ref,
    operation: findPhone.mock.calls[0][0].operation,
  });
  expect(reviewPhone.mock.lastCall?.[0]).not.toHaveProperty('value');
  await preview();
  dialog = await openConfirmation();
  expect(dialog.getByText('+49000000')).toBeVisible();
  await user.click(dialog.getByRole('button', { name: t('confirm') }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'fehlt die Berechtigung',
  );
  expect(savePhone.mock.lastCall?.[0].proof).toBe('renewed-proof');
  expect(
    screen.queryByRole('list', { name: 'Zugeordnete Personen' }),
  ).toBeNull();
  expect(screen.queryByText('+49000000')).toBeNull();
  expect(screen.queryByText(/Beleg/)).toBeNull();
  expect(field(t('nameSearch'))).toHaveValue('');
});

it('ignores a delayed search and a delayed preview after the user changes the selected person', async () => {
  const {
    user,
    button,
    search,
    choose,
    enter,
    findPhone,
    reviewPhone,
    savePhone,
  } = await setup();
  const older = Promise.withResolvers<Results>();
  const pending = Promise.withResolvers<Details>();
  const newest = { ...first, name: 'Nur neuer Treffer' };
  findPhone
    .mockReturnValueOnce(older.promise)
    .mockResolvedValueOnce({ rows: [newest, second], total: 2 });
  await search('Ältere Suche');
  await search('Neue Suche');
  expect(
    await screen.findByRole('button', { name: /Nur neuer Treffer/ }),
  ).toBeVisible();
  await act(async () =>
    older.resolve({
      rows: [{ ...first, name: 'Veralteter Treffer' }],
      total: 1,
    }),
  );
  expect(screen.queryByText(/Veralteter Treffer/)).toBeNull();
  await choose(newest);
  await enter();
  reviewPhone.mockReturnValueOnce(pending.promise);
  await user.click(button('Änderung prüfen'));
  const otherNumber = '+49333333';
  reviewPhone.mockResolvedValueOnce({ ...second, current: otherNumber });
  await choose(second);
  expect(await screen.findByText(otherNumber)).toBeVisible();
  await act(async () =>
    pending.resolve({ ...newest, current: stored, next, proof: 'stale-proof' }),
  );
  expect(screen.queryByText(next)).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Telefonänderung bestätigen' }),
  ).toBeNull();
  expect(savePhone).not.toHaveBeenCalled();
});

it('enforces value shape and clears the old target on profile revision change', async () => {
  const { search, choose, enter, button, reviewPhone, rerender } =
    await setup();
  await search('Muster');
  await choose();
  await enter('Handy: +49 123');
  expect(button('Änderung prüfen')).toBeDisabled();
  await enter('1234');
  expect(button('Änderung prüfen')).toBeDisabled();
  await enter('1 2345 6789 1234 567');
  expect(button('Änderung prüfen')).toBeDisabled();
  await enter('+49 (123) 456');
  expect(button('Änderung prüfen')).toBeEnabled();
  expect(reviewPhone).toHaveBeenCalledTimes(1);
  rerender({ ...profile, revision: profile.revision + 1 });
  expect(screen.queryByText(stored)).toBeNull();
  expect(
    screen.queryByRole('list', { name: 'Zugeordnete Personen' }),
  ).toBeNull();
});

it.each([
  ['en-US', 'Search by name', 'Current phone number', 'Confirm phone change'],
  ['zh-CN', '按姓名搜索', '当前电话号码', '确认电话号码更改'],
])(
  'localizes the explicit search and confirmation in %s',
  async (locale, name, current, confirm) => {
    const { field, search, choose, enter, preview, openConfirmation } =
      await setup({ locale });
    expect(field(name)).toBeVisible();
    await search('Muster');
    await choose();
    await enter();
    await preview();
    const dialog = await openConfirmation();
    expect(dialog.getByRole('heading', { name: confirm })).toBeVisible();
    expect(dialog.getByText(current)).toBeVisible();
  },
);

it('offers no confirmation when the server reports the same canonical phone number', async () => {
  const { user, button, search, choose, enter, reviewPhone, savePhone } =
    await setup();
  await search('Muster');
  await choose();
  await enter('+49 (111) 222');
  reviewPhone.mockResolvedValueOnce({
    ...first,
    current: stored,
    next: stored,
  });
  await user.click(button('Änderung prüfen'));
  expect(
    await screen.findByText('Die Telefonnummer ist bereits so gespeichert.'),
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Telefonänderung bestätigen' }),
  ).toBeNull();
  expect(savePhone).not.toHaveBeenCalled();
});

it('withdraws a pending telephone preview immediately and requires a new lookup', async () => {
  const { t, user, button, enter, reviewPhone, findPhone, savePhone } =
    await setup({ contactId: 'original-contact' });
  await screen.findByText(stored);
  await enter();
  const old = Promise.withResolvers<Details>();
  reviewPhone.mockReturnValueOnce(old.promise);
  await user.click(button(t('preview')));
  act(() => withdrawTrialAccess('different-profile'));
  expect(screen.getByText(stored)).toBeVisible();

  act(() => withdrawTrialAccess(profile.id));
  expect(screen.queryByText(stored)).toBeNull();
  expect(screen.queryByRole('textbox', { name: t('newNumber') })).toBeNull();
  await act(async () =>
    old.resolve({
      name: first.name,
      company: first.company,
      current: stored,
      next,
      proof: 'withdrawn-preview',
    }),
  );
  expect(screen.queryByText(next)).toBeNull();
  expect(savePhone).not.toHaveBeenCalled();
  findPhone.mockRejectedValueOnce({ status: 403 });
  await user.click(button(t('reload')));
  expect(await screen.findByRole('alert')).toHaveTextContent(t('denied'));
  expect(findPhone.mock.lastCall?.[0].contactId).toBe('original-contact');
});
