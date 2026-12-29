import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import '@testing-library/jest-dom/vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OfficeModelReadinessPanel } from '../../client/pages/settings/office-model-readiness.js';
import type { OfficeModelReadinessRequest } from '../../server/providers/crm/office-model-readiness.js';

const person = 'synthetic-person';
const target = '905c9d90-c114-4f3d-b8b5-634c25ccb043';
const command: OfficeModelReadinessRequest = {
  action: 'propose',
  request: {
    flowId: '4bef5ba6-1f54-46c9-982d-069c914f0a3b',
    profileId: '84dbd02a-698d-41db-9be9-3d4d69958b42',
    revision: 1,
    sequence: 1,
    start: 'manual',
    startView: 9,
    context: { entity: 'companies', id: target },
    goals: ['O1'],
    fields: ['name'],
    selection: { mode: 'marked', ids: [target] },
    payload: 'Synthetic prompt',
    operationId: '18d4cd95-23df-4cee-ad34-9b99b036026b',
  },
  runId: 'a'.repeat(64),
  expectedRevision: 1,
};
const result = {
  status: 'configured',
  checkedAt: '2026-12-26T14:00:00.000Z',
  declaredRegion: 'local-test',
  priceVersion: 'v1',
  dataTypes: ['crm', 'text'],
  tools: [],
  budget: 'withinLimitsAtCheck',
  providerProof: 'unverified',
};

function sessionFixture() {
  let id = person;
  const listeners = new Set<() => void>();
  return {
    service: {
      useSession: {
        get: () => ({ data: { user: { id } } }),
        subscribe(listener: () => void) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    switchTo(next: string) {
      id = next;
      for (const listener of listeners) listener();
    },
  };
}

it('checks only on demand and shows a configuration snapshot without a live provider verdict', async () => {
  const session = sessionFixture();
  const reply = vi.fn(() => ({ data: result }));
  await renderWithApp(
    <OfficeModelReadinessPanel userId={person} command={command} />,
    {
      locale: 'de-DE',
      fetch: answerApi(reply),
      services(app) {
        app.container.instance(
          authenticationClientToken,
          session.service as never,
        );
      },
    },
  );
  const button = screen.getByRole('button', {
    name: 'Modellbereitschaft prüfen',
  });
  expect(reply).not.toHaveBeenCalled();
  await userEvent.setup().click(button);
  expect(await screen.findByText('Konfiguration geprüft')).toBeVisible();
  expect(screen.getByText('local-test')).toBeVisible();
  expect(screen.getByText('v1')).toBeVisible();
  expect(screen.getByText('CRM und Text')).toBeVisible();
  expect(
    screen.getByText('Keine Werkzeuge für diesen Textvorschlag'),
  ).toBeVisible();
  expect(screen.getByText('Reale Anbieterprüfung steht aus')).toBeVisible();
  expect(screen.queryByText(command.request.payload)).toBeNull();
  expect(reply).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      method: 'POST',
      path: 'systemSettings/officeModelReadiness',
      json: command,
    }),
  );
  act(() => session.switchTo('another-person'));
  expect(screen.queryByText('local-test')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('discards a late response from a previous person and displays a correction after a fresh refusal', async () => {
  const session = sessionFixture();
  let resolveFirst!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  const fetch = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockReturnValueOnce({
      data: {
        status: 'blocked',
        reason: 'connectionUnavailable',
        checkedAt: result.checkedAt,
      },
    })
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await renderWithApp(
    <OfficeModelReadinessPanel userId={person} command={command} />,
    {
      fetch: answerApi(fetch),
      services(app) {
        app.container.instance(
          authenticationClientToken,
          session.service as never,
        );
      },
    },
  );
  const buttonName = 'Check model readiness';
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: buttonName }));
  expect(screen.getByRole('button', { name: buttonName })).toBeDisabled();
  act(() => session.switchTo('another-person'));
  await act(async () => resolveFirst(Response.json({ data: result })));
  act(() => session.switchTo(person));
  expect(screen.queryByText('Configuration checked')).toBeNull();

  await user.click(screen.getByRole('button', { name: buttonName }));
  expect(await screen.findByText('Action required')).toBeVisible();
  expect(screen.getByText('Model not connected')).toBeVisible();
  expect(screen.getByText(/edit the details manually/)).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'Open model services' }),
  ).toHaveAttribute('href', '/settings/models');
  expect(screen.queryByText('local-test')).toBeNull();

  await user.click(screen.getByRole('button', { name: buttonName }));
  expect(
    await screen.findByText(
      'Check your sign-in and personal settings permission.',
    ),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: buttonName })).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(3);
});
