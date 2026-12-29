import { renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PersonalCampaignEntry } from '../../client/pages/settings/personal-campaign-entry.js';

const access = vi.hoisted(() => ({ allowed: false }));
vi.mock('@nocobase/app-plugin-authorization/client', async (load) => ({
  ...(await load<typeof import('@nocobase/app-plugin-authorization/client')>()),
  useCan: ({
    resource,
    action,
  }: {
    resource: { id: string };
    action: string;
  }) => ({
    can:
      access.allowed && resource.id === 'mail.workspace' && action === 'access',
  }),
}));

it('hides campaign controls without mailbox access', async () => {
  access.allowed = false;
  await renderWithApp(<PersonalCampaignEntry userId='user' />, {
    locale: 'de-DE',
  });
  expect(screen.queryByText('Manuelle CRM-Kampagnen')).toBeNull();
});
it('opens the personal campaign controls only on request', async () => {
  access.allowed = true;
  const user = userEvent.setup();
  await renderWithApp(<PersonalCampaignEntry userId='user' />, {
    locale: 'de-DE',
  });
  expect(screen.queryByRole('button', { name: 'Kampagnen laden' })).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Manuelle CRM-Kampagnen' }),
  );
  expect(
    await screen.findByRole('button', { name: 'Kampagnen laden' }),
  ).toBeVisible();
  expect(screen.getByText(/Es wird keine E-Mail versendet/)).toBeVisible();
});
