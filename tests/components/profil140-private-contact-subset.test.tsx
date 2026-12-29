import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import { privateContactStorageText } from '../../client/locales/private-contact-storage.js';
import { SmallerContactBatch } from '../../client/pages/profile-preview/ContactListStorage.js';

it('starts on cancellation and checks only explicitly selected private contact rows', async () => {
  const t = privateContactStorageText('de-DE').label;
  const rows = ['Alpha', 'Beta'].map((name, index) => ({
    key: String(index + 1),
    name: name.repeat(24),
    email: `${name}@fixture.example`,
    contactType: 'personal',
  }));
  const dismiss = vi.fn();
  const check = vi.fn();
  await renderWithApp(
    <SmallerContactBatch
      rows={rows}
      total={2}
      locale='de-DE'
      dismiss={dismiss}
      check={check}
    />,
    { locale: 'de-DE', namespace: 'crm', namespaces: { crm: deDE } },
  );
  const user = userEvent.setup();
  const dialog = within(screen.getByRole('dialog', { name: t('smaller') }));
  const cancel = dialog.getByRole('button', { name: t('cancel') });
  await waitFor(() => expect(cancel).toHaveFocus());
  const confirm = dialog.getByRole('button', { name: t('checkSubset') });
  expect(confirm).toBeDisabled();
  const choices = dialog.getAllByRole('checkbox');
  await user.click(choices[0]);
  expect(confirm).toBeEnabled();
  await user.click(choices[1]);
  expect(confirm).toBeDisabled();
  await user.click(choices[0]);
  await user.click(confirm);
  expect(check).toHaveBeenCalledExactlyOnceWith([rows[1]]);
  await user.keyboard('{Escape}');
  expect(dismiss).toHaveBeenCalledOnce();
});
