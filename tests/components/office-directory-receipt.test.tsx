import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Directory } from '../../client/pages/settings/office-directory.js';

it('retries the same directory operation after response loss without clearing the name', async () => {
  const reload = vi.fn(async () => {});
  const calls: { key: string | null; body: unknown }[] = [];
  const { container } = await renderWithApp(
    <Directory
      entries={[]}
      id='personal'
      owner='editor'
      logo={null}
      tools={null}
      account='Test'
      role='Editor'
      count={0}
      close={vi.fn()}
      select={vi.fn()}
      reload={reload}
    />,
    {
      locale: 'de-DE',
      strictTranslations: false,
      async fetch(request) {
        if (
          !request.url.endsWith('/systemSettings/officeDirectory') ||
          request.method !== 'POST'
        )
          return new Response(null, { status: 404 });
        const body = await request.json();
        calls.push({ key: request.headers.get('Idempotency-Key'), body });
        if (calls.length === 1) throw new TypeError('Synthetic response loss');
        return Response.json({
          data: {
            ...body,
            profileId: '2c9accd3-d731-49c7-8bb4-a34a86141d04',
            revision: 1,
          },
        });
      },
    },
  );
  const user = userEvent.setup();
  await user.click(
    container.querySelector<HTMLButtonElement>('[data-f7="profileNew"]')!,
  );
  const name = await screen.findByRole('textbox', { name: 'Name' });
  await user.type(name, 'Einmal');
  const save = screen.getByRole('button', { name: 'Übernehmen' });
  await user.click(save);
  await screen.findByText('Profilstand und Namen prüfen.');
  expect(reload).not.toHaveBeenCalled();
  expect(name).toHaveProperty('value', 'Einmal');
  await user.click(save);
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(calls).toHaveLength(2);
  expect(calls[0].key).toBeTruthy();
  expect(calls[0].body).toMatchObject({ expectedUserId: 'editor' });
  expect(calls[1]).toEqual(calls[0]);
});
