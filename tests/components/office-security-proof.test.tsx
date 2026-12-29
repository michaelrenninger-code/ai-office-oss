import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { SecurityProofPanel } from '../../client/pages/settings/office-security-proof.js';

const endpoint = 'systemSettings/officeSecurityProof';
const panel = () => <SecurityProofPanel userId='proof-manager' />;

it('runs only on keyboard activation, coordinates retries and removes expired evidence', async () => {
  const operationKeys: (string | null)[] = [];
  const input: unknown[] = [];
  const lostResponse = Promise.withResolvers<Response>();
  const fetch = answerApi(({ method, path, json }) => {
    if (path !== endpoint) return new Response(null, { status: 404 });
    if (method === 'GET') return { data: null };
    input.push(json);
    if (input.length === 1) return lostResponse.promise;
    const now = new Date();
    const journal = {
      retentionDays: 2,
      retention: 'passed',
      writeFailureAndRecovery: 'failed',
      redaction: 'unavailable',
    };
    return {
      data: {
        scope: 'isolated',
        probeVersion: 1,
        startedAt: now.toISOString(),
        completedAt: now.toISOString(),
        validUntil: new Date(now.getTime() + 1_000).toISOString(),
        memorySession: { absoluteMs: 120000, expiry: 'passed' },
        technicalJournal: journal,
        auditFile: journal,
      },
    };
  });

  await renderWithApp(panel(), {
    locale: 'de-DE',
    fetch(request) {
      if (request.method === 'POST')
        operationKeys.push(request.headers.get('Idempotency-Key'));
      return fetch(request);
    },
  });
  const button = await screen.findByRole('button', {
    name: 'Isolierte Prüfung starten',
  });
  expect(operationKeys).toEqual([]);
  expect(
    screen.getByText('Kein aktuelles Prüfergebnis vorhanden.'),
  ).toBeTruthy();
  const user = userEvent.setup();
  await user.tab();
  expect(document.activeElement).toBe(button);
  await user.keyboard('{Enter}{Enter}');
  expect(operationKeys).toHaveLength(1);
  expect(operationKeys[0]).toMatch(/^\d{13}\.[\da-f-]{36}$/i);
  expect(screen.getByRole('status').textContent).toContain(
    'Isolierte Prüfung läuft',
  );
  expect(button).toBeDisabled();

  await act(async () =>
    lostResponse.resolve(new Response(null, { status: 500 })),
  );
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Die Prüfung konnte nicht bestätigt werden.',
  );
  await user.click(
    screen.getByRole('button', { name: 'Dieselbe Prüfung erneut abrufen' }),
  );
  expect(operationKeys).toEqual([operationKeys[0], operationKeys[0]]);
  expect(input).toEqual([{ confirm: true }, { confirm: true }]);
  expect(await screen.findByText('Audit-Testprotokoll')).toBeTruthy();
  expect(screen.getAllByText('Fehlgeschlagen')).toHaveLength(2);
  expect(screen.getAllByText('Nicht prüfbar')).toHaveLength(2);
  expect(screen.getByText('Fassung des Prüfverfahrens')).toBeTruthy();
  expect(
    screen.getAllByText(/Fehleranzeige, Schreibzugriff und Wiederanlauf/),
  ).toHaveLength(2);
  expect(screen.getByText(/Temporären Speicher und Zugriff/)).toBeTruthy();
  expect(
    await screen.findByText(
      'Das Prüfergebnis ist abgelaufen.',
      {},
      { timeout: 2_500 },
    ),
  ).toBeTruthy();
  expect(screen.queryByText('Audit-Testprotokoll')).toBeNull();
});

it('hides the action when the result is refused', async () => {
  await renderWithApp(<SecurityProofPanel userId='reader' />, {
    fetch: answerApi(() => new Response(null, { status: 403 })),
  });
  expect(
    await screen.findByText(
      'The proof view is unavailable for this session. Check the sign-in and the settings permission.',
    ),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Run isolated check' }),
  ).toBeNull();
});

it('withholds unknown evidence versions and clears the action if the POST loses access', async () => {
  let posted = false;
  await renderWithApp(panel(), {
    fetch: answerApi(({ method }) => {
      if (method === 'POST') {
        posted = true;
        return new Response(null, { status: 401 });
      }
      return { data: { scope: 'isolated', probeVersion: 999 } };
    }),
  });
  const button = await screen.findByRole('button', {
    name: 'Run isolated check',
  });
  expect(
    screen.getByText(
      'The check result uses an unknown version. Reload the view.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText('Passed')).toBeNull();
  expect(posted).toBe(false);
  await userEvent.setup().click(button);
  await screen.findByText(
    'The proof view is unavailable for this session. Check the sign-in and the settings permission.',
  );
  expect(posted).toBe(true);
  expect(
    screen.queryByRole('button', { name: 'Run isolated check' }),
  ).toBeNull();
});
