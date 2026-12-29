import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSearchParams } from 'react-router';
import { expect, it, vi } from 'vitest';
import { OfficeDesk } from '../../client/pages/settings/office-desk.js';

vi.mock('@nocobase/app-plugin-i18n/client', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@nocobase/app-plugin-i18n/client')
  >()),
  useAppLocale: () => ({ locales: [], locale: 'de-DE' }),
}));

const groups = [{ index: 3, title: 'Mein Profil', links: [] }];

function ProfileRoute() {
  const [params] = useSearchParams();
  return <OfficeDesk groups={groups} area={params.get('area')} allowed />;
}

const preferences = 'users/me/preferences';
const directory = 'systemSettings/officeDirectory';
const profile = 'systemSettings/officeProfile';

it.each([
  [preferences, directory, profile],
  [directory, profile, preferences],
] as const)(
  'keeps opening and returning clean with response order %s, %s, %s',
  async (...order) => {
    const responses = {
      [preferences]: Promise.withResolvers<unknown>(),
      [directory]: Promise.withResolvers<unknown>(),
      [profile]: Promise.withResolvers<unknown>(),
    };
    const fixtures = {
      [preferences]: {
        'office.r14.north.3.0': { Signatur: 'Gespeicherte Signatur' },
      },
      [directory]: [
        {
          profileId: 'north',
          name: 'Nord',
          revision: 1,
          kind: 0,
          private: true,
        },
      ],
      [profile]: {
        profileId: 'north',
        revision: 1,
        model: { tables: [], receipts: [] },
      },
    };
    const api = vi.fn(({ method, path }: ApiCall) => {
      if (method === 'GET') {
        if (path === 'systemSettings/officeFlows') return { data: [] };
        const response = responses[path as keyof typeof responses];
        if (response) return response.promise.then((data) => ({ data }));
      }
      return new Response(null, { status: 404 });
    });
    const actor = { id: 'editor', name: 'Musterperson' };
    const user = userEvent.setup();
    await renderWithApp(<ProfileRoute />, {
      route: '/settings?area=3&profile=north',
      locale: 'de-DE',
      strictTranslations: false,
      fetch: answerApi(api),
      services(app) {
        app.container.instance(authenticationClientToken, {
          useSession: {
            get: () => ({ data: { user: actor } }),
            subscribe: () => () => {},
          },
          getSession: async () => ({ data: { user: actor } }),
        });
      },
    });
    await screen.findByText(/Fachprofil wird geladen/);

    for (const path of order) {
      await waitFor(() =>
        expect(api).toHaveBeenCalledWith(
          expect.objectContaining({ method: 'GET', path }),
        ),
      );
      responses[path].resolve(fixtures[path]);
      expect(screen.queryByText('Ungespeicherter Entwurf')).toBeNull();
    }
    expect(
      await screen.findByDisplayValue('Gespeicherte Signatur'),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Entwurf übernehmen' }),
    ).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('button', { name: 'Zur Übersicht' }));
    await user.click(
      within(screen.getByRole('main')).getByRole('button', {
        name: /Mein Profil/,
      }),
    );
    expect(screen.queryByText('Ungespeicherter Entwurf')).toBeNull();

    const signature = await screen.findByRole('textbox', { name: 'Signatur' });
    await user.clear(signature);
    await user.type(signature, 'Neue Signatur');
    expect(screen.getByText('Ungespeicherter Entwurf')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Zur Übersicht' }));
    await user.click(
      within(screen.getByRole('main')).getByRole('button', {
        name: /Mein Profil/,
      }),
    );
    expect(screen.getByDisplayValue('Neue Signatur')).toBeTruthy();
    expect(screen.getByText('Ungespeicherter Entwurf')).toBeTruthy();
    expect(api.mock.calls.every(([call]) => call.method === 'GET')).toBe(true);
  },
);
