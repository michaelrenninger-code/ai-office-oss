import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { fresh, step } from '../../client/pages/settings/office-draft.js';
import { OfficeTrial } from '../../client/pages/settings/office-trial.js';

it('keeps test input, simulated reply, result and on-demand history distinguishable', async () => {
  const version = fresh('workflow');
  const fetch = answerApi((request) => {
    if (request.path === 'users/me/preferences') return { data: {} };
    return request.method === 'POST'
      ? {
          data: {
            status: 'completed',
            reason: 'Probe abgeschlossen.',
            at: '2026-03-30T09:00:00Z',
            outputs: [{ goal: 'O1', channel: 'Hinweis', text: 'Nummer 713.' }],
          },
        }
      : { data: [] };
  });
  const user = userEvent.setup();
  await renderWithApp(
    <OfficeTrial expanded version={{ ...version, revision: 1 }} />,
    { locale: 'de-DE', fetch },
  );
  const run = screen.getByRole('button', { name: 'Test auslösen' });
  expect(run.hasAttribute('disabled')).toBe(true);
  fireEvent.change(
    within(screen.getByRole('region', { name: 'Testeingabe' })).getByLabelText(
      'Musterereignis',
    ),
    { target: { value: 'Werkstattauftrag 713.' } },
  );
  expect(
    await screen.findByText('Für den Test die simulierte Antwort ergänzen.'),
  ).toBeTruthy();
  fireEvent.change(
    within(
      screen.getByRole('region', { name: 'Modellsimulation' }),
    ).getByLabelText('Simulierte Modellantwort'),
    { target: { value: '{"text":"Nummer 713."}' } },
  );
  run.focus();
  await user.keyboard('{Enter}');
  expect(
    await within(
      await screen.findByRole('region', { name: 'Testergebnis' }),
    ).findByText('Nummer 713.'),
  ).toBeTruthy();
  const history = within(screen.getByRole('region', { name: 'Verlauf' }));
  await user.click(
    history.getByRole('button', { name: 'Testprotokoll öffnen' }),
  );
  expect(await history.findByText('Noch keine Testläufe.')).toBeTruthy();
});
it('indicates the current walkthrough step after advancing and returning with the keyboard', async () => {
  const version = fresh('workflow');
  const first = step('Agent', 'Seriennummer lesen.', 'Prüfer');
  const end = step('Zielaktion', 'Ergebnis ablegen.');
  await renderWithApp(
    <OfficeTrial
      expanded
      version={{
        ...version,
        revision: 1,
        definition: {
          ...version.definition,
          steps: [
            {
              ...first,
              action: 'Lesen',
              resultRules: { categories: [], fields: ['Nummer'] },
            },
            end,
          ],
        },
      }}
    />,
    { locale: 'de-DE' },
  );
  const user = userEvent.setup();
  const trail = within(screen.getByRole('region', { name: 'Prüfpfad' }));
  expect(
    trail.getByRole('listitem', { current: 'step' }).textContent,
  ).toContain(first.instruction);
  screen.getByRole('button', { name: 'Weiter zum Folgeschritt' }).focus();
  await user.keyboard('{Enter}');
  expect(
    trail.getByRole('listitem', { current: 'step' }).textContent,
  ).toContain(end.instruction);
  expect(trail.getByText('Ziel des Prüfpfads erreicht.')).toBeTruthy();
  screen.getByRole('button', { name: 'Einen Schritt zurück' }).focus();
  await user.keyboard('{Enter}');
  expect(trail.queryByText(end.instruction)).toBeNull();
});

it('keeps the open history and selected receipt when another test finishes', async () => {
  const version = { ...fresh('workflow'), revision: 1 };
  const old = {
    eventId: 'older',
    status: 'completed',
    reason: 'Saved earlier',
    at: '2026-03-30T09:00:00Z',
    outputs: [],
  };
  const updated = { ...old, eventId: 'newer', reason: 'Saved now' };
  const user = userEvent.setup();
  let tests = 0;
  await renderWithApp(<OfficeTrial expanded version={version} />, {
    locale: 'de-DE',
    fetch: answerApi(({ method, path }) => {
      if (path === 'users/me/preferences') return { data: {} };
      if (method === 'POST') {
        tests++;
        return { data: updated };
      }
      return { data: tests ? [updated, old] : [old] };
    }),
  });
  await user.click(
    screen.getByRole('button', { name: 'Testprotokoll öffnen' }),
  );
  const detail = await screen.findByRole('button', { name: /Saved earlier/ });
  await user.click(detail);
  fireEvent.change(screen.getByLabelText('Musterereignis'), {
    target: { value: 'Werkstattauftrag 713.' },
  });
  fireEvent.change(screen.getByLabelText('Simulierte Modellantwort'), {
    target: { value: '{"text":"Nummer 713."}' },
  });
  await user.click(screen.getByRole('button', { name: 'Test auslösen' }));
  expect(
    await screen.findByRole('button', { name: /Saved now/ }),
  ).toBeVisible();
  expect(detail).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Ereignis-ID · older')).toBeVisible();
  expect(tests).toBe(1);
});

it('simulates both outcomes of a legacy decision and focuses the current step', async () => {
  const version = fresh('workflow');
  const first = step('Agent', 'Seriennummer lesen.', 'Prüfer');
  const choice = step('Entscheidung', 'Treffer auswerten.');
  const end = step('Zielaktion', 'Ergebnis ablegen.');
  await renderWithApp(
    <OfficeTrial
      expanded
      version={{
        ...version,
        revision: 1,
        definition: {
          ...version.definition,
          steps: [
            {
              ...first,
              action: 'Lesen',
              resultRules: { categories: [], fields: ['Nummer'] },
            },
            {
              ...choice,
              rule: 'Eindeutiger Treffer',
              yes: 'Weiter',
              no: 'Stopp',
              many: 'Stopp',
            },
            end,
          ],
        },
      }}
    />,
    { locale: 'de-DE' },
  );
  const user = userEvent.setup();
  const trail = within(screen.getByRole('region', { name: 'Prüfpfad' }));
  screen.getByRole('button', { name: 'Weiter zum Folgeschritt' }).focus();
  await user.keyboard('{Enter}');
  expect(trail.getByRole('listitem', { current: 'step' })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Kein Treffer' }));
  expect(trail.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    'Angehalten',
  );
  await user.click(
    screen.getByRole('button', { name: 'Einen Schritt zurück' }),
  );
  expect(trail.getByRole('listitem', { current: 'step' })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Ein Treffer' }));
  expect(trail.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    end.instruction,
  );
});
