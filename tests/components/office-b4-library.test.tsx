import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import { Library } from '../../client/pages/settings/office-library.js';

it('guides actual recipe controls, keeps the same draft and checks it after returning to the form', async () => {
  const user = userEvent.setup();
  const edit = vi.fn();
  await renderWithApp(
    <Library
      kind='automation'
      select={vi.fn()}
      permissions={{}}
      mode='example'
      history={[]}
      profileId='personal'
      profileName=''
      close={vi.fn()}
      edit={edit}
    />,
    {
      locale: 'de-DE',
      application: { namespace: 'crm', resources: deDE },
      fetch: answerApi(() => new Response(null, { status: 404 })),
    },
  );
  const button = (name: string) =>
    screen.getByRole('button', { name, exact: true });
  const input = (key: string) => {
    const node = document.querySelector<HTMLInputElement>(
      `input[data-control-id="value.${key}"]`,
    );
    if (!node) throw new Error('Missing recipe input: ' + key);
    return node;
  };
  await user.click(button('Geführt bearbeiten'));
  const progress = document.querySelector('[data-recipe-progress]');
  expect(progress).toHaveTextContent(/^Frage 1 von \d+$/u);
  await user.clear(input('name'));
  await user.click(button('Nächste Frage'));
  expect(progress).toHaveTextContent(/^Frage 1 von/u);
  expect(screen.getByText('Name fehlt.')).toBeVisible();
  await user.type(input('name'), 'Gemeinsamer Entwurf');
  await user.click(button('Nächste Frage'));
  expect(progress).toHaveTextContent(/^Frage 2 von/u);
  const existing = document.querySelector('[data-field-key="startKind"]');
  expect(existing).toBeVisible();
  await user.click(button('Zeitplan'));
  const confirmation = screen.getByRole('alertdialog', {
    name: 'Start ändern?',
  });
  await user.click(
    within(confirmation).getByRole('button', { name: 'Start ändern' }),
  );
  await user.click(button('Nächste Frage'));
  expect(document.querySelector('[data-field-key="zone"]')).toBeVisible();
  expect(document.querySelector('[data-field-key="date"]')).not.toBeVisible();
  await user.click(button('Zum Formular'));
  expect(
    document.querySelector('[data-recipe-progress]'),
  ).not.toBeInTheDocument();
  expect(document.querySelector('[data-field-key="date"]')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '1 · Name' }));
  expect(input('name')).toHaveValue('Gemeinsamer Entwurf');
  await user.click(button('Mit Musterdaten testen'));
  expect(document.querySelector('[data-recipe-result]')).toBeVisible();
  expect(edit).not.toHaveBeenCalled();
});
