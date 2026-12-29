// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProviderProbe } from '../../client/pages/settings/office-editor-provider.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmApi: () => api,
}));

afterEach(cleanup);

it('A-212 shows the current binding independently of a probe and rereads replacement and revocation', async () => {
  const profileId = 'synthetic-profile';
  const selection = (modelService: string) => ({
    modelService,
    models: [{ alias: 'Lokal', model: 'text' }],
    tasks: ['Chat'],
  });
  const bound = (revision: number, modelService: string) => ({
    revision,
    valid: true,
    available: true,
    bound: true,
    bindingStatus: 'current',
    selection: selection(modelService),
  });
  let current = bound(1, 'local-first');
  api.mockImplementation(
    async (path: string, _method: string, command: { action: string }) => {
      if (path === 'agents/services') {
        return {
          data: ['local-first', 'local-second'].map((name) => ({
            name,
            title: name,
            enabled: true,
            models: [{ kind: 'chat', value: 'text', label: 'Text' }],
          })),
        };
      }
      if (command.action === 'check') {
        return {
          data: {
            valid: true,
            available: true,
            evidence: 'candidate-proof',
            revision: 1,
          },
        };
      }
      return { data: current };
    },
  );
  const view = () => (
    <ProviderProbe
      profileId={profileId}
      slot=''
      values={{ Modelle: 'Lokal', Aufgaben: 'Chat' }}
    />
  );
  const first = render(view());
  fireEvent.click(screen.getByText('Native Modelldienste laden'));
  const currentStatus = () =>
    within(screen.getByRole('status', { name: 'Gespeicherte Modellreferenz' }));
  expect(await currentStatus().findByText('local-first')).toBeTruthy();

  fireEvent.click(screen.getByText('Modellreferenz prüfen'));
  await screen.findByText('Lokale Prüfung bestanden. Jetzt übernehmen.');
  expect(currentStatus().getByText('local-first')).toBeTruthy();

  current = bound(2, 'local-second');
  act(() => withdrawTrialAccess(profileId));
  expect(await currentStatus().findByText('local-second')).toBeTruthy();
  expect(screen.queryByText('Modellreferenz übernehmen')).toBeNull();

  current = {
    ...current,
    revision: 3,
    valid: false,
    available: false,
    bound: false,
    bindingStatus: 'revoked',
  };
  act(() => withdrawTrialAccess(profileId));
  expect(
    await currentStatus().findByText('Modellreferenz gesperrt.'),
  ).toBeTruthy();
  expect(currentStatus().queryByText('local-second')).toBeNull();
  first.unmount();

  render(view());
  fireEvent.click(screen.getByText('Native Modelldienste laden'));
  expect(
    await currentStatus().findByText('Modellreferenz gesperrt.'),
  ).toBeTruthy();
  expect(
    api.mock.calls.every(
      ([, , command]) => !command || ['read', 'check'].includes(command.action),
    ),
  ).toBe(true);
});

it('A-212 ignores an in-flight probe when the saved binding is revoked', async () => {
  const profileId = 'synthetic-profile-with-pending-probe';
  const selection = {
    modelService: 'local',
    models: [{ alias: 'Lokal', model: 'text' }],
    tasks: ['Chat'],
  };
  let releaseProbe: (result: unknown) => void = () => {};
  const pendingProbe = new Promise((resolve) => {
    releaseProbe = resolve;
  });
  let revoked = false;
  api.mockImplementation(
    async (path: string, _method: string, command: { action: string }) => {
      if (path === 'agents/services') {
        return {
          data: [
            {
              name: 'local',
              title: 'Synthetisch',
              enabled: true,
              models: [{ kind: 'chat', value: 'text', label: 'Text' }],
            },
          ],
        };
      }
      if (command.action === 'check') return pendingProbe;
      return {
        data: revoked
          ? {
              revision: 2,
              bound: false,
              available: false,
              bindingStatus: 'revoked',
            }
          : {
              revision: 1,
              bound: true,
              available: true,
              bindingStatus: 'current',
              selection,
            },
      };
    },
  );

  render(
    <ProviderProbe
      profileId={profileId}
      slot=''
      values={{ Modelle: 'Lokal', Aufgaben: 'Chat' }}
    />,
  );
  fireEvent.click(screen.getByText('Native Modelldienste laden'));
  fireEvent.click(await screen.findByText('Modellreferenz prüfen'));
  revoked = true;
  act(() => withdrawTrialAccess(profileId));
  await screen.findByText('Modellreferenz gesperrt.');
  await act(async () => {
    releaseProbe({
      data: { valid: true, evidence: 'late-proof', revision: 1 },
    });
    await pendingProbe;
  });
  expect(screen.queryByText('Modellreferenz übernehmen')).toBeNull();
  expect(screen.getByText('Modellreferenz gesperrt.')).toBeTruthy();
});

it('retires the initial directory response when the profile loses access during loading', async () => {
  const profileId = 'synthetic-initial-withdrawal';
  let releaseInitial: (result: unknown) => void = () => {};
  const initial = new Promise((resolve) => {
    releaseInitial = resolve;
  });
  const revoked = {
    data: {
      bound: false,
      revision: 2,
      available: false,
      bindingStatus: 'revoked',
    },
  };
  let reads = 0;
  api.mockImplementation(async (path: string) =>
    path === 'agents/services'
      ? { data: [] }
      : reads++ === 0
        ? initial
        : revoked,
  );
  render(
    <ProviderProbe
      profileId={profileId}
      slot=''
      values={{ Modelle: 'Lokal', Aufgaben: 'Chat' }}
    />,
  );
  fireEvent.click(screen.getByText('Native Modelldienste laden'));
  act(() => withdrawTrialAccess(profileId));
  await screen.findByText('Modellreferenz gesperrt.');
  await act(async () => {
    releaseInitial({
      data: {
        bound: true,
        available: true,
        bindingStatus: 'current',
        revision: 1,
        selection: {
          modelService: 'retired-service',
          models: [{ alias: 'Lokal', model: 'text' }],
          tasks: ['Chat'],
        },
      },
    });
    await initial;
  });
  expect(screen.queryByText('retired-service')).toBeNull();
  expect(screen.getByText('Modellreferenz gesperrt.')).toBeTruthy();
});
