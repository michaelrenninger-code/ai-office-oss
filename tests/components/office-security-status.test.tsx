import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SecurityStatus } from '../../client/pages/settings/office-security.js';
import deDE from '../../client/locales/de-DE.js';

it('shows configuration provenance and clears the previous operator’s result on account change', async () => {
  let user = { id: 'operator' };
  const subscribers = new Set<() => void>();
  const denial = Promise.withResolvers<Response>();
  await renderWithApp(<SecurityStatus />, {
    locale: 'de-DE',
    namespace: 'office-test',
    namespaces: { 'office-test': { officeSecurity: deDE.officeSecurity } },
    fetch: answerApi(({ method, path }) => {
      if (method === 'GET' && path === 'systemSettings/officeSecurityProof') {
        return { data: null };
      }
      if (method !== 'GET' || path !== 'systemSettings/officeSecurity')
        return new Response(null, { status: 404 });
      if (user.id === 'reader') return denial.promise;
      return {
        data: {
          checkedAt: '2026-12-25T13:15:00.000Z',
          passwordLogin: true,
          selfRegistration: false,
          resetEnabled: false,
          storedSessions: true,
          technicalDays: 7,
          audit: 'missing',
          fileDays: [],
          otherDestinations: false,
        },
      };
    }),
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user } }),
          subscribe(listener: () => void) {
            subscribers.add(listener);
            return () => subscribers.delete(listener);
          },
        },
      });
    },
  });
  expect(await screen.findByText(/Konfiguration gelesen am/)).toBeTruthy();
  expect(screen.getByText('auth.session.storeSessionInDatabase')).toBeTruthy();
  expect(screen.getByText('7 Tage')).toBeTruthy();
  expect(screen.getByText(/Speicherziel unter audit.transports/)).toBeTruthy();
  expect(
    screen.getByRole('region', { name: 'Betriebsnachweis' }),
  ).toHaveTextContent('Offen');
  expect(
    await screen.findByRole('button', { name: 'Isolierte Prüfung starten' }),
  ).toBeTruthy();

  act(() => {
    user = { id: 'reader' };
    for (const listener of subscribers) listener();
  });
  expect(screen.queryByText('7 Tage')).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Isolierte Prüfung starten' }),
  ).toBeNull();
  denial.resolve(new Response(null, { status: 403 }));
  expect(
    await screen.findByText('Serverkonfiguration konnte nicht gelesen werden.'),
  ).toBeTruthy();
  expect(screen.queryByText(/Konfiguration gelesen am/)).toBeNull();
});
