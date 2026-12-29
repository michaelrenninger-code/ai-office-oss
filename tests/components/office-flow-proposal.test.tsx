import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import deDE from '../../client/locales/de-DE.js';
import {
  fresh,
  outputDefaults,
  sourceDefaults,
  step,
  type FlowProposalInput,
  type FlowProposalResult,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import { PreviewCheck } from '../../client/pages/settings/office-preview-check.js';
import { workflowRows } from '../../client/pages/settings/office-kompakt-agent.js';
import {
  applyFlowChanges,
  flowProposalInput,
} from '../../server/providers/crm/office-flow-proposal.js';
import { Designer } from '../../client/pages/settings/office-tools.js';

const proof = 'a'.repeat(64);
const preview = {
  ok: true,
  reason: 'Synthetische Prüfung',
  foreign: true,
  ambiguous: true,
  duplicate: true,
  empty: false,
  revoked: false,
  channels: [],
};

const renderOffice = (
  component: React.ReactElement,
  fetch: ReturnType<typeof answerApi>,
) =>
  renderWithApp(component, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
    fetch,
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => ({
          data: { user: { id: 'synthetic-person' } },
        }),
        useSession: {
          get: () => ({ data: { user: { id: 'synthetic-person' } } }),
          subscribe: () => () => {},
        },
      }),
  });

it('requires a separate human save confirmation after the developer draft gets a server proof', async () => {
  const basis = fresh('chat');
  const draft = { ...basis.definition, name: 'Synthetischer Fachchat' };
  const proposal: FlowProposalInput = {
    flowId: basis.flowId,
    expectedRevision: 0,
    definition: basis.definition,
    changes: { name: draft.name },
  };
  const saved = { ...basis, revision: 1, definition: draft };
  const onSaved = vi.fn();
  const refresh = vi.fn(async () => undefined);
  const calls: unknown[] = [];
  const fetch = answerApi((request) => {
    calls.push(request.json);
    if (request.path.endsWith('/proposal'))
      return {
        data: { definition: draft, preview, proof, schema: {}, sources: [] },
      };
    if (request.path.endsWith('/proposal/save')) return { data: saved };
    return new Response(null, { status: 404 });
  });
  const user = userEvent.setup();
  await renderOffice(
    <PreviewCheck
      draft={draft}
      plan={basis}
      proposal={proposal}
      blocked={false}
      onSaved={onSaved}
      refresh={refresh}
    />,
    fetch,
  );
  expect(
    screen.queryByRole('button', { name: 'Geprüfte Version speichern' }),
  ).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Mit Musterdaten testen' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Geprüfte Version speichern' }),
  );
  expect(calls).toEqual([proposal]);
  expect(onSaved).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'Speichern bestätigen' }),
  );
  await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved));
  expect(calls).toEqual([proposal, { ...proposal, proof, confirm: true }]);
  expect(refresh).toHaveBeenCalledOnce();
});

it('blocks saving and displays the precise mismatch even when the preview returned a proof', async () => {
  const basis = fresh('automation');
  const original = {
    ...basis.definition,
    sourceSettings: {
      ...sourceDefaults,
      filter: 'Bestellung',
      except: 'Intern',
    },
  };
  const draft = {
    ...original,
    sourceSettings: { ...original.sourceSettings, filter: 'Rechnung' },
  };
  const response: FlowProposalResult = {
    definition: {
      ...draft,
      sourceSettings: { ...draft.sourceSettings, except: 'Extern' },
    },
    preview,
    proof,
    schema: {},
    sources: [],
  };
  const fetch = answerApi((request) =>
    request.path.endsWith('/proposal')
      ? { data: response }
      : new Response(null, { status: 404 }),
  );
  const proposal = reviewedFlowProposal(
    original,
    { ...basis, definition: draft },
    draft,
  );
  const onSaved = vi.fn();
  await renderOffice(
    <PreviewCheck
      draft={draft}
      plan={basis}
      proposal={proposal}
      blocked={false}
      onSaved={onSaved}
      refresh={vi.fn()}
    />,
    fetch,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Mit Musterdaten testen' }),
  );
  const alert = await screen.findByRole('alert');
  expect(within(alert).getByText('Bestätigter Wert · Intern')).toBeTruthy();
  expect(
    within(alert).getByText('Wert in der Servervorschau · Extern'),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Geprüfte Version speichern' }),
  ).toBeNull();
  expect(onSaved).not.toHaveBeenCalled();
});

it.each(['automation', 'workflow', 'chat'] as const)(
  'builds a targeted %s patch from the same definition used by the manual controls',
  (kind) => {
    const basis = fresh(kind);
    const branch = step('Entscheidung', 'Ergebnis prüfen');
    const chosen = step(
      kind === 'automation' ? 'Regel' : 'Agent',
      'Auftrag lesen',
      'A',
    );
    const source = { ...sourceDefaults, filter: 'Alt', except: 'Intern' };
    const original = {
      ...basis.definition,
      sourceSettings: source,
      outputSettings: outputDefaults,
      steps: [chosen, branch, step('Zielaktion', 'Anzeigen')],
    };
    const start = kind === 'chat' ? {} : { start: 'event', event: 'Zeitplan' };
    const next = {
      ...original,
      ...start,
      sourceSettings: {
        ...source,
        filter: '',
        readTables: ['crm:crmTasks'],
        time: '10:10',
      },
      outputSettings: { ...outputDefaults, format: 'Detailansicht' },
      steps: [
        chosen,
        { ...branch, no: 'Stopp', unknown: 'Rückfrage' },
        original.steps[2],
      ],
    };
    expect(
      reviewedFlowProposal(original, { ...basis, definition: next }, next),
    ).toEqual({
      flowId: basis.flowId,
      expectedRevision: 0,
      definition: original,
      changes: {
        ...start,
        sourceSettings: {
          filter: '',
          readTables: ['crm:crmTasks'],
          time: '10:10',
        },
        outputSettings: { format: 'Detailansicht' },
        steps: [
          { id: branch.id, changes: { no: 'Stopp', unknown: 'Rückfrage' } },
        ],
      },
    });
  },
);

function savedWorkflow(): Version {
  const version = fresh('workflow');
  return {
    ...version,
    revision: 3,
    definition: {
      ...version.definition,
      profileName: 'Testprofil',
      name: 'Gespeicherte Prüffassung',
      instructions: 'Nur freigegebene Fälle prüfen',
      agent: 'Zweite Fachrolle',
      sourceSettings: {
        ...sourceDefaults,
        filter: 'Prüfbestellung',
        except: 'Intern',
      },
      outputSettings: { ...outputDefaults, format: 'Detailansicht' },
      steps: [
        step('Agent', 'Geprüfte Fälle lesen', 'Zweite Fachrolle'),
        step('Zielaktion', 'Anzeigen'),
      ],
    },
  };
}

it('opens the actual saved workflow and sends only the explicitly changed fields', async () => {
  const saved = savedWorkflow();
  const calls: unknown[] = [];
  const source = saved.definition.sourceSettings!;
  const next = {
    ...saved.definition,
    name: 'Prüffassung angepasst',
    sourceSettings: { ...source, filter: 'Rechnung' },
  };
  const fetch = answerApi((request) => {
    if (request.path.endsWith('/audit')) return { data: [] };
    if (request.path.endsWith('/proposal')) {
      calls.push(request.json);
      return {
        data: { definition: next, preview, proof, schema: {}, sources: [] },
      };
    }
    return new Response(null, { status: 404 });
  });
  const user = userEvent.setup();
  await renderOffice(
    <Designer
      tables={[]}
      custom={[]}
      agents={['Erste Fachrolle', 'Zweite Fachrolle']}
      versions={[saved]}
      profileId={saved.definition.profileId}
      profileName={saved.definition.profileName}
      proof={false}
      refresh={vi.fn()}
      open={vi.fn()}
    />,
    fetch,
  );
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
    screen.getByRole('button', { name: 'Start & Datenzugriff' }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Bedingungen & Ausnahmen' }),
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Enthält' }), {
    target: { value: next.sourceSettings.filter },
  });
  const release = within(screen.getByRole('region', { name: /Entwickler/ }));
  fireEvent.change(release.getByRole('textbox', { name: 'Name des Ablaufs' }), {
    target: { value: next.name },
  });
  const rows = workflowRows(next, ['Erste Fachrolle', 'Zweite Fachrolle']);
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
  await waitFor(() =>
    expect(calls).toEqual([
      {
        flowId: saved.flowId,
        expectedRevision: 3,
        definition: JSON.parse(JSON.stringify(saved.definition)),
        changes: { name: next.name, sourceSettings: { filter: 'Rechnung' } },
      },
    ]),
  );
});

it('requires an explicit agent choice for a new workflow when multiple agents are available', async () => {
  const saved = savedWorkflow();
  const user = userEvent.setup();
  const choices = [
    { id: 'agent:000000000001', label: 'Erste Fachrolle' },
    { id: 'agent:000000000002', label: 'Zweite Fachrolle' },
  ];
  const lookups: FlowProposalInput[] = [];
  const calls: FlowProposalInput[] = [];
  const fetch = answerApi((request) => {
    if (request.path.endsWith('/audit')) return { data: [] };
    if (!request.path.endsWith('/proposal'))
      return new Response(null, { status: 404 });
    const input = flowProposalInput.parse(request.json);
    const { flowId, expectedRevision, definition } = input;
    const { kind, profileId, steps } = definition;
    if (request.query?.sourceFor) {
      lookups.push(input);
      const field = 'steps.' + steps![0].id + '.agent';
      expect(request.query).toEqual({
        sourceFor: field,
        q: '',
        offset: '0',
        limit: '20',
      });
      return {
        data: {
          definition,
          preview,
          proof: null,
          sources: choices,
          schema: {
            'x-office-flow': {
              version: 1,
              subject: {
                flowId,
                expectedRevision,
                profileId,
                kind,
                profileRevision: 1,
              },
              operations: { readChoices: 'review' },
              unavailable: [],
              steps: steps?.map(({ id, type }) => ({ id, type })),
              choices: { field, q: '', offset: 0, limit: 20, nextOffset: null },
            },
          },
        },
      };
    }
    calls.push(input);
    return { data: { definition, preview, proof, sources: [], schema: {} } };
  });
  await renderOffice(
    <Designer
      tables={[]}
      custom={[]}
      agents={['Erste Fachrolle', 'Zweite Fachrolle']}
      versions={[]}
      profileId={saved.definition.profileId}
      profileName={saved.definition.profileName}
      proof={false}
      refresh={vi.fn()}
      open={vi.fn()}
    />,
    fetch,
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Dein Wunsch' }),
    'Workflow „Aufgaben ansehen“',
  );
  await user.click(screen.getByRole('button', { name: 'Ablauf entwerfen' }));
  expect(screen.getByText('1 · Agent · auswählen')).toBeTruthy();
  expect(screen.queryByText('1 · Agent · Erste Fachrolle')).toBeNull();
  expect(screen.queryByText('1 · Agent · Zweite Fachrolle')).toBeNull();
  expect(lookups).toHaveLength(0);
  await user.click(
    screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
  );
  const second = await screen.findByRole('button', {
    name: 'Auswählen Zweite Fachrolle (agent:000000000002)',
  });
  expect(
    screen.getByRole('button', {
      name: 'Auswählen Erste Fachrolle (agent:000000000001)',
    }),
  ).toBeTruthy();
  expect(screen.getByText('1 · Agent · auswählen')).toBeTruthy();
  expect(lookups).toHaveLength(1);
  const lookup = lookups[0];
  expect(lookup.changes).toBeNull();
  const agent = lookup.definition.steps![0];
  expect(agent.agent).toBe('agent:');
  expect(calls).toHaveLength(0);
  await user.click(second);
  expect(screen.getByText('1 · Agent · Zweite Fachrolle')).toBeTruthy();
  const release = within(screen.getByRole('region', { name: /Entwickler/ }));
  for (const _row of workflowRows(lookup.definition, [], false))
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
  const command = calls[0];
  expect(command.flowId).toBe(lookup.flowId);
  expect(command.definition.profileId).toBe(saved.definition.profileId);
  expect(command.expectedRevision).toBe(0);
  expect(command.definition).not.toHaveProperty('agent');
  expect(command.definition.steps?.[0].agent).toBe('Zweite Fachrolle');
  expect(command.changes).toEqual({
    steps: [{ id: agent.id, changes: { agent: choices[1].id } }],
  });
});

it('discards the proof after a save conflict and shows changes from the refreshed revision', async () => {
  const basis = savedWorkflow();
  const draft = { ...basis.definition, name: 'Eigener Vorschlag' };
  const proposal = reviewedFlowProposal(basis.definition, basis, draft);
  const latest = {
    ...basis,
    revision: 4,
    definition: { ...basis.definition, name: 'Anderer Entwurf' },
  };
  const onSaved = vi.fn();
  const reopen = vi.fn();
  const fetch = answerApi((request) => {
    if (request.path.endsWith('/proposal'))
      return {
        data: { definition: draft, preview, proof, schema: {}, sources: [] },
      };
    return Response.json(
      { error: { status: 'CONFLICT', message: 'Conflict' } },
      { status: 409 },
    );
  });
  function Harness() {
    const [current, setCurrent] = useState(basis);
    return (
      <PreviewCheck
        draft={draft}
        plan={basis}
        proposal={proposal}
        latest={current}
        reopen={reopen}
        blocked={false}
        onSaved={onSaved}
        refresh={async () => setCurrent(latest)}
      />
    );
  }
  const user = userEvent.setup();
  await renderOffice(<Harness />, fetch);
  await user.click(
    screen.getByRole('button', { name: 'Mit Musterdaten testen' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Geprüfte Version speichern' }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Speichern bestätigen' }),
  );
  const difference = await screen.findByRole('group', {
    name: /aktuellen Version V4/,
  });
  expect(
    within(difference).getByText('Aktueller Wert · Anderer Entwurf'),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Geprüfte Version speichern' }),
  ).toBeNull();
  expect(onSaved).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'Gespeicherte Fassung bearbeiten' }),
  );
  expect(reopen).toHaveBeenCalledOnce();
});

it('keeps start and filter changes typed when explicitly removing a configured trigger', () => {
  const basis = fresh('automation');
  const original = {
    ...basis.definition,
    name: 'Synthetische Automatisierung',
    profileName: 'Testprofil',
    start: 'event',
    event: 'Datei',
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Dokument',
      fileSource: 'Testordner',
      trigger: { event: 'Datei' as const, sourceId: 'Testordner' },
      except: 'Intern',
    },
  };
  const draft = {
    ...original,
    start: 'manual',
    event: '',
    sourceSettings: {
      ...original.sourceSettings,
      trigger: undefined,
      filter: 'Rechnung',
    },
  };
  expect(
    reviewedFlowProposal(original, { ...basis, definition: draft }, draft),
  ).toEqual({
    flowId: basis.flowId,
    expectedRevision: 0,
    definition: original,
    changes: {
      start: 'manual',
      event: '',
      sourceSettings: { filter: 'Rechnung', trigger: null },
    },
  });
});

it('keeps existing steps targeted by UUID when adding and moving steps in the manual draft', () => {
  const basis = fresh('automation');
  const first = step('Regel', 'Zuerst prüfen');
  const branch = step('Entscheidung', 'Ergebnis prüfen');
  const final = step('Zielaktion', 'Anzeigen');
  const addition = step('Warten', 'Ergebnis abwarten');
  const original = {
    ...basis.definition,
    name: 'Test',
    profileName: 'Profil',
    steps: [first, branch, final],
  };
  const draft = {
    ...original,
    steps: [addition, { ...branch, no: 'Stopp' }, first, final],
  };
  const command = reviewedFlowProposal(
    original,
    { ...basis, definition: draft },
    draft,
  );
  expect(command).toEqual({
    flowId: basis.flowId,
    expectedRevision: 0,
    definition: { ...original, steps: [branch, first, final] },
    changes: {
      steps: [{ id: branch.id, changes: { no: 'Stopp' } }],
      addSteps: [
        {
          id: addition.id,
          beforeId: branch.id,
          changes: { type: 'Warten', instruction: 'Ergebnis abwarten' },
        },
      ],
    },
  });
  const parsed = flowProposalInput.parse(command);
  expect(applyFlowChanges(parsed.definition, parsed.changes)).toEqual(draft);
});
