import deDE from '../../client/locales/de-DE.js';
import { ActionPreviewFields } from '../../client/pages/settings/office-preview-action.js';
import { actionPreviewInput } from '../../server/providers/crm/office-preview-action-schema.js';
import { useState } from 'react';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { OfficeBStartCatalog } from '../../client/pages/settings/office-b-start.js';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';

const flowPath = 'systemSettings/officeFlows';
const flowId = 'c2132936-578b-4e8d-a5a2-f147caa39536';
const profileId = 'd2132936-578b-4e8d-a5a2-f147caa39536';
const sample = 'Synthetische Eingabe für den Einzeltest';

async function setup({ deferReceipt = false } = {}) {
  const submitted: Readonly<Record<string, unknown>>[] = [];
  let sequence = 8;
  let receiptReleased = !deferReceipt;
  const fetch = answerApi(({ method, path, query, json }) => {
    switch (path) {
      case 'workspace/accessRevision':
        return { data: 'secret-fixture-revision' };
      case 'workspace':
        return { data: { sampleRound: false, settingsAccess: true } };
      case flowPath:
        return {
          data: [
            {
              flowId,
              active: true,
              sequence,
              revision: 3,
              definition: {
                name: 'Fachworkflow',
                profileId,
                profileName: 'Vertrieb',
                kind: 'workflow',
                start: 'both',
                event: 'Zeitplan',
                instructions: 'Belege prüfen.',
                goals: ['O1', 'O4'],
                mapping: [],
                sourceSettings: {
                  ...sourceDefaults,
                  akView: '11',
                  origin: 'Bericht',
                },
              },
            },
          ],
        };
      case flowPath + '/dispatch':
        expect(method).toBe('POST');
        submitted.push(json as Record<string, unknown>);
        // The server can finish even when the response is lost.
        return new Response(null, { status: 503 });
      case flowPath + '/trial':
        expect(method).toBe('GET');
        expect(query).toMatchObject({ flowId, profileId, revision: '3' });
        return {
          data: receiptReleased
            ? submitted.map(({ eventId }) => ({
                eventId,
                status: 'completed',
                reason: 'Lokale Probe ohne Versand',
                at: '2026-12-26T14:00:00.000Z',
                outputs: [
                  {
                    goal: 'O4',
                    channel: 'E-Mail-Entwurf',
                    text: 'Rückgelesene Testausgabe',
                  },
                ],
              }))
            : [],
        };
      default:
        return new Response(null, { status: 404 });
    }
  });
  const user = userEvent.setup();
  await renderWithApp(<OfficeBStartCatalog />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: { crm: {} } },
    fetch,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({
            data: { user: { id: 'b2-trial-fixture-' + deferReceipt } },
          }),
          subscribe: () => () => undefined,
        },
      });
    },
  });
  await user.click(screen.getByRole('button', { name: 'Aufträge starten' }));
  const start = () =>
    user.click(screen.getByRole('button', { name: 'Jetzt ausführen' }));
  async function preview() {
    await screen.findByText('Fachworkflow');
    await start();
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Einzelstart · Fachworkflow' }),
    );
    await user.type(
      dialog.getByRole('textbox', { name: 'Synthetische Quelle · Bericht' }),
      sample,
    );
    await user.type(
      dialog.getByRole('textbox', { name: 'Simulierte Modellantwort' }),
      'Eingereichte Probeantwort',
    );
    await user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
    return dialog;
  }
  return {
    user,
    preview,
    start,
    submitted,
    advanceSequence: () => {
      sequence++;
    },
    releaseReceipt: () => {
      receiptReleased = true;
    },
  };
}

it('starts exactly one confirmed synthetic manual event and displays its stored result', async () => {
  const { preview, submitted, user } = await setup();
  const dialog = await preview();
  expect(dialog.getByText(sample)).toBeVisible();
  expect(dialog.getByText('Eingereichte Probeantwort')).toBeVisible();
  expect(submitted).toHaveLength(0);
  const confirm = dialog.getByRole('button', { name: 'Probe bestätigen' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(await dialog.findByText('Rückgelesene Testausgabe')).toBeVisible();
  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toEqual({
    flowId,
    profileId,
    revision: 3,
    sequence: 8,
    startView: 11,
    trigger: 'manual',
    source: sample,
    modelReply: 'Eingereichte Probeantwort',
    facts: { matches: 1, elapsed: 0, signal: 'Keines' },
    eventId: expect.any(String),
  });

  await user.click(dialog.getByRole('button', { name: 'Erneut ausführen' }));
  expect(dialog.getByRole('button', { name: 'Vorschau prüfen' })).toBeVisible();
  expect(submitted).toHaveLength(1);
  await user.click(dialog.getByRole('button', { name: 'Zurück zur Auswahl' }));
  await user.click(screen.getByRole('button', { name: 'Verlauf' }));
  const history = within(
    await screen.findByRole('dialog', { name: 'Testverlauf · Fachworkflow' }),
  );
  expect(await history.findByText('Rückgelesene Testausgabe')).toBeVisible();
  expect(submitted).toHaveLength(1);
});

it('does not start a saved test if the active sequence changed after preview', async () => {
  const { preview, submitted, advanceSequence, user } = await setup();
  const dialog = await preview();
  advanceSequence();
  await user.click(dialog.getByRole('button', { name: 'Probe bestätigen' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'Freigabe oder Zugriff haben sich geändert.',
  );
  expect(submitted).toHaveLength(0);
});

it('reopening an uncertain test checks the same receipt without dispatching', async () => {
  const { preview, submitted, user, start, releaseReceipt } = await setup({
    deferReceipt: true,
  });
  const dialog = await preview();
  await user.click(dialog.getByRole('button', { name: 'Probe bestätigen' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'noch keine bestätigte Quittung',
  );
  expect(dialog.queryByText('Rückgelesene Testausgabe')).toBeNull();
  expect(submitted).toHaveLength(1);
  await user.click(dialog.getByRole('button', { name: 'Zurück zur Auswahl' }));
  await start();
  const reopened = within(
    await screen.findByRole('dialog', { name: 'Einzelstart · Fachworkflow' }),
  );
  expect(reopened.getByText(String(submitted[0].eventId))).toBeVisible();
  expect(
    reopened.queryByRole('button', { name: 'Probe bestätigen' }),
  ).toBeNull();
  releaseReceipt();
  await user.click(
    reopened.getByRole('button', { name: 'Testprotokoll prüfen' }),
  );
  expect(await reopened.findByText('Rückgelesene Testausgabe')).toBeVisible();
  expect(submitted).toHaveLength(1);
});

it('B2-V reservation preview shows the same minute limits as the service', async () => {
  const initial = {
    action: 'reserve',
    day: '2026-03-30',
    time: '09:00',
    zone: 'Europe/Berlin',
    minutes: 30,
    availability: 'available',
    readback: 'missing',
    targetAccess: 'allowed',
  } as const;
  function Preview() {
    const [value, setValue] =
      useState<Parameters<typeof ActionPreviewFields>[0]['value']>(initial);
    return (
      <ActionPreviewFields
        value={value}
        onChange={setValue}
        goals={['O5']}
        language='de'
        facts={{ kind: 'mail', sourceId: 'local', direction: 'in' }}
        updateFacts={() => {}}
      />
    );
  }
  await renderWithApp(<Preview />, {
    locale: 'de-DE',
    namespaces: { crm: deDE },
    fetch: answerApi(() => new Response(null, { status: 404 })),
  });
  const input = screen.getByRole('spinbutton');
  for (const minutes of [0, 1, 480, 481]) {
    fireEvent.change(input, { target: { value: String(minutes) } });
    fireEvent.blur(input);
    const valid = actionPreviewInput.safeParse({ ...initial, minutes }).success;
    expect(valid).toBe(minutes === 1 || minutes === 480);
    if (valid) expect(input).not.toHaveAttribute('aria-invalid', 'true');
    else expect(input).toHaveAttribute('aria-invalid', 'true');
  }
});
