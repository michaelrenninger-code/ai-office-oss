import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  fresh,
  step,
  type FlowProposalInput,
} from '../../client/pages/settings/office-draft.js';
import { workflowRows } from '../../client/pages/settings/office-kompakt-agent.js';
import { Designer } from '../../client/pages/settings/office-tools.js';
import deDE from '../../client/locales/de-DE.js';

it('A-206 carries a new step and type change from the model-free developer dialog into preview and confirmed save', async () => {
  const rule = { ...step('Regel', 'Beleg prüfen'), scope: ['Wert'] };
  const end = step('Zielaktion', 'Anzeigen');
  const draft = fresh('automation');
  const definition = {
    ...draft.definition,
    name: 'Strukturentwurf',
    profileName: 'Prüfprofil',
    instructions: 'Beleg prüfen',
    steps: [rule, end],
  };
  const saved = { ...draft, revision: 3, definition };
  const calls: unknown[] = [];
  const proof = 'a'.repeat(64);
  const review = {
    ok: true,
    reason: 'Probe',
    foreign: true,
    ambiguous: true,
    duplicate: true,
    channels: [],
  };
  let resolved = definition;
  const fetch = answerApi((request) => {
    if (request.path.endsWith('/audit')) return { data: [] };
    if (request.path.endsWith('/proposal')) {
      calls.push(request.json);
      const input = request.json as FlowProposalInput;
      const id = input.changes?.addSteps?.[0]?.id;
      resolved = {
        ...definition,
        steps: [
          { ...rule, type: 'Warten' },
          { ...step('Warten', 'Nur ausgewählte Zeilen'), id: id ?? 'missing' },
          end,
        ],
      };
      return {
        data: {
          definition: resolved,
          preview: review,
          proof,
          schema: {},
          sources: [],
        },
      };
    }
    if (request.path.endsWith('/proposal/save')) {
      calls.push(request.json);
      return { data: { ...saved, revision: 4, definition: resolved } };
    }
    return new Response(null, { status: 404 });
  });
  const session = { data: { user: { id: 'synthetic-person' } } };
  await renderWithApp(
    <Designer
      tables={[]}
      custom={[]}
      agents={[]}
      versions={[saved]}
      profileId={definition.profileId}
      profileName={definition.profileName}
      proof={false}
      refresh={vi.fn(async () => undefined)}
      open={vi.fn()}
    />,
    {
      locale: 'de-DE',
      application: { namespace: 'crm', resources: deDE },
      fetch,
      services: (app) =>
        app.container.instance(authenticationClientToken, {
          getSession: async () => session,
          useSession: { get: () => session, subscribe: () => () => {} },
        }),
    },
  );
  const user = userEvent.setup();
  await user.click(
    screen.getByRole('button', { name: 'Gespeicherte Fassungen' }),
  );
  await user.click(
    screen.getByRole('button', { name: /Gespeicherte Fassung bearbeiten.*V3/ }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Bausteine bearbeiten' }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Schritte & Anweisungen' }),
  );
  await user.click(screen.getByRole('button', { name: '1 · Regel' }));
  await user.click(screen.getByRole('button', { name: /Art\s*Regel/ }));
  await user.click(screen.getByRole('button', { name: 'Warten' }));
  await user.click(screen.getByRole('button', { name: /Schritt einfügen/ }));
  expect(screen.getByRole('button', { name: '1 · Warten' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '2 · Warten' })).toBeTruthy();

  const release = within(screen.getByRole('region', { name: /Entwickler/ }));
  const rows = workflowRows(
    {
      ...definition,
      steps: [
        { ...rule, type: 'Warten' },
        step('Warten', 'Nur ausgewählte Zeilen'),
        end,
      ],
    },
    [],
  );
  for (const _row of rows)
    await user.click(release.getByRole('button', { name: 'Bestätigen' }));
  await user.click(release.getByRole('button', { name: 'Entwurf prüfen' }));
  await user.click(
    await release.findByRole('button', {
      name: 'Geprüften Entwurf übernehmen',
    }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Mit Musterdaten testen' }),
  );

  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toEqual({
    flowId: saved.flowId,
    expectedRevision: 3,
    definition,
    changes: {
      steps: [{ id: rule.id, changes: { type: 'Warten' } }],
      addSteps: [
        {
          id: expect.any(String),
          beforeId: end.id,
          changes: { type: 'Warten', instruction: 'Nur ausgewählte Zeilen' },
        },
      ],
    },
  });
  expect(
    screen.getByRole('group', { name: 'Änderungen am Entwurf' }),
  ).toHaveTextContent('Schrittart');
  await user.click(
    await screen.findByRole('button', { name: 'Geprüfte Version speichern' }),
  );
  expect(calls).toHaveLength(1);
  await user.click(
    screen.getByRole('button', { name: 'Speichern bestätigen' }),
  );
  await waitFor(() =>
    expect(calls[1]).toEqual({
      ...(calls[0] as FlowProposalInput),
      proof,
      confirm: true,
    }),
  );
});
