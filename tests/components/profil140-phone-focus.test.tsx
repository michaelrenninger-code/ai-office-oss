import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { ContactPhoneClient } from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { contactPhoneText } from '../../client/locales/contact-phone.js';
import { ContactPhone } from '../../client/pages/profile-preview/ContactPhone.js';

it('takes keyboard focus from the match to the number, review and confirmation, and returns it on dismissal', async () => {
  const t = contactPhoneText('de-DE').label;
  const row = {
    ref: 'a'.repeat(64),
    name: 'Familienname'.repeat(14),
    company: 'Firmenname'.repeat(12),
  };
  const api: ContactPhoneClient = {
    findPhone: async () => ({ rows: [row], page: 1, total: 1 }),
    reviewPhone: async ({ value }) => ({
      name: row.name,
      company: row.company,
      current: '+49555123',
      ...(value ? { next: '+49555678', proof: 'synthetic-proof' } : {}),
    }),
    savePhone: vi.fn(async () => ({ id: 'synthetic-receipt' })),
  };
  await renderWithApp(
    <ContactPhone api={api} profile={{ ...blankProfile, id: 'fixture' }} />,
    { locale: 'de-DE' },
  );
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole('button', { name });
  await user.type(
    screen.getByRole('textbox', { name: t('nameSearch') }),
    'Familienname{Enter}',
  );
  const results = await screen.findByRole('group', { name: t('results') });
  expect(results).toHaveFocus();
  await user.tab();
  expect(
    within(results).getByRole('button', { name: new RegExp(row.name) }),
  ).toHaveFocus();
  await user.keyboard('{Enter}');
  const number = await screen.findByRole('textbox', { name: t('newNumber') });
  expect(number).toHaveFocus();
  await user.type(number, '+49 555 678{Enter}');
  expect(
    await screen.findByRole('heading', { name: t('reviewTitle') }),
  ).toHaveFocus();
  const opener = button(t('confirmTitle'));
  await user.click(opener);
  const dialog = within(await screen.findByRole('alertdialog'));
  await waitFor(() =>
    expect(dialog.getByRole('button', { name: t('cancel') })).toHaveFocus(),
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(opener).toHaveFocus());
  await user.click(button(t('edit')));
  const restored = await screen.findByRole('textbox', { name: t('newNumber') });
  expect(restored).toHaveValue('+49 555 678');
  expect(restored).toHaveFocus();
  expect(api.savePhone).not.toHaveBeenCalled();
});
