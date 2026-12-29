// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  bindFlowChoices,
  flowChoiceRequest,
  readTablesField,
  type ChoiceField,
  type FlowChoice,
  selectFlowChoice,
} from '../../client/pages/settings/office-kompakt-choices.js';
import { FlowChoicePicker } from '../../client/pages/settings/office-kompakt-choice-picker.js';
import { Designer } from '../../client/pages/settings/office-tools.js';
import {
  reviewWorkflow,
  workflowRows,
} from '../../client/pages/settings/office-kompakt-agent.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import {
  fresh,
  step,
  type FlowProposalInput,
  type FlowProposalResult,
  type Version,
} from '../../client/pages/settings/office-draft.js';

vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
  useSubmission: () => ({ run: vi.fn() }),
}));
const crm = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmApi: () => crm.api,
}));
afterEach(() => {
  cleanup();
  crm.api.mockReset();
});

it('binds only the explicitly selected step by ID and keeps other fields intact', () => {
  const plan = fresh('workflow');
  const first = step('Agent', 'Prüfe A', 'Alt');
  const second = step('Agent', 'Prüfe B', 'Alt');
  plan.definition = {
    ...plan.definition,
    name: 'Ablauf',
    agent: 'Alt',
    steps: [first, second, step('Zielaktion', 'Anzeigen')],
  };
  const field = `steps.${first.id}.agent` as const;
  const choice = { id: 'agent:012345abcdef', label: 'Neu' };
  const next = selectFlowChoice(plan.definition, field, choice);
  expect(next.agent).toBe('Alt');
  expect(next.steps?.[0]).toEqual({ ...first, agent: 'Neu' });
  expect(next.steps?.[1]).toBe(second);
  const agents = ['Alt', 'Neu'];
  const votes = Object.fromEntries(
    workflowRows(plan.definition, agents).map((row) => [
      row.id,
      {
        decision: 'confirmed' as const,
        value: row.id === 'step0' ? 'Neu' : row.proposal,
      },
    ]),
  );
  const manual = reviewWorkflow(plan.definition, agents, {
    agent: 'Entwickler',
    votes,
    extra: '',
  });
  expect(manual.errors).toEqual({});
  expect(manual.next.agent).toBe('Alt');
  expect(
    bindFlowChoices(reviewedFlowProposal(plan.definition, plan, next), next, {
      [field]: choice,
    }).changes,
  ).toEqual({ steps: [{ id: first.id, changes: { agent: choice.id } }] });
});

function response(
  plan: Version,
  field: ChoiceField | 'mapping.sourceId',
  q: string,
  offset: number,
  sources: FlowChoice[],
  nextOffset: number | null,
  revision = 1,
) {
  return {
    data: {
      sources,
      proof: null,
      schema: {
        'x-office-flow': {
          version: 1,
          subject: {
            flowId: plan.flowId,
            expectedRevision: plan.revision,
            profileId: plan.definition.profileId,
            profileRevision: revision,
            kind: plan.definition.kind,
          },
          operations: { readChoices: 'review' },
          unavailable: [],
          steps: plan.definition.steps,
          choices: { field, q, offset, limit: 20, nextOffset },
        },
      },
    },
  };
}

it('searches and loads more table choices by ID without applying equal labels', async () => {
  const plan = fresh('automation');
  const first = { id: 'profile:first', label: 'Kunden' };
  const second = { id: 'crm:crmCompanies', label: 'Kunden' };
  const lookup = vi
    .fn()
    .mockResolvedValueOnce(
      response(plan, readTablesField, 'Kunden', 0, [first], 20),
    )
    .mockResolvedValueOnce(
      response(plan, readTablesField, 'Kunden', 20, [second], null),
    );
  const select = vi.fn();
  render(<FlowChoicePicker plan={plan} api={lookup} onSelect={select} />);
  expect(lookup).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('combobox'), {
    target: { value: readTablesField },
  });
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: ' Kunden ' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
  );
  await screen.findByRole('button', {
    name: 'Auswählen Kunden (profile:first)',
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Weitere Treffer laden' }),
  );
  const pick = await screen.findByRole('button', {
    name: 'Auswählen Kunden (crm:crmCompanies)',
  });
  expect(select).not.toHaveBeenCalled();
  expect(
    lookup.mock.calls.map(([url, method]) => [
      String(url).split('?')[1],
      method,
    ]),
  ).toEqual([
    ['sourceFor=sourceSettings.readTables&q=Kunden&offset=0&limit=20', 'POST'],
    ['sourceFor=sourceSettings.readTables&q=Kunden&offset=20&limit=20', 'POST'],
  ]);
  fireEvent.click(pick);
  expect(select).toHaveBeenCalledExactlyOnceWith(readTablesField, second);
  const next = selectFlowChoice(plan.definition, readTablesField, second);
  expect(
    bindFlowChoices(
      reviewedFlowProposal(plan.definition, plan, next),
      next,
      {},
      true,
    ).changes?.sourceSettings?.readTables,
  ).toEqual([second.id]);
});

it('discards late results after a query or draft changes', async () => {
  const plan = fresh('workflow');
  const agent = step('Agent', 'Prüfe A');
  plan.definition.steps = [agent, step('Zielaktion', 'Anzeigen')];
  const field = `steps.${agent.id}.agent` as const;
  const lookup = vi.fn();
  const old = Promise.withResolvers<unknown>();
  const late = Promise.withResolvers<unknown>();
  lookup.mockReturnValueOnce(old.promise).mockReturnValueOnce(late.promise);
  const select = vi.fn();
  const view = render(
    <FlowChoicePicker
      plan={plan}
      api={lookup}
      onSelect={select}
      agentQuery='Alt'
    />,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
  );
  expect(lookup.mock.calls[0][2].definition.steps[0].agent).toBe('agent:');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Neu' } });
  await act(() =>
    old.resolve(
      response(
        plan,
        field,
        'Alt',
        0,
        [{ id: 'agent:012345abcdef', label: 'Alt' }],
        null,
      ),
    ),
  );
  expect(lookup.mock.calls[0][4].aborted).toBe(true);
  expect(screen.queryByRole('button', { name: /Auswählen Alt/ })).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
  );
  view.rerender(
    <FlowChoicePicker
      plan={{ ...plan, revision: 1 }}
      api={lookup}
      onSelect={select}
    />,
  );
  await act(() =>
    late.resolve(
      response(
        plan,
        field,
        'Neu',
        0,
        [{ id: 'agent:012345abcdef', label: 'Neu' }],
        null,
      ),
    ),
  );
  expect(lookup.mock.calls[1][4].aborted).toBe(true);
  expect(screen.queryByRole('button', { name: /Auswählen Neu/ })).toBeNull();
  expect(select).not.toHaveBeenCalled();
});

it('clears earlier choices when the server context changes during pagination', async () => {
  const plan = fresh('automation');
  const first = { id: 'agent:012345abcdef', label: 'Alt' };
  const lookup = vi
    .fn()
    .mockResolvedValueOnce(response(plan, 'agent', '', 0, [first], 20))
    .mockResolvedValueOnce(response(plan, 'agent', '', 20, [], null, 2));
  const select = vi.fn();
  render(<FlowChoicePicker plan={plan} api={lookup} onSelect={select} />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
  );
  await screen.findByRole('button', { name: /Auswählen Alt/ });
  fireEvent.click(
    screen.getByRole('button', { name: 'Weitere Treffer laden' }),
  );
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: /Auswählen Alt/ })).toBeNull();
  expect(select).not.toHaveBeenCalled();
});

it('takes the sole server choice only after a click in Designer and previews its stable step patch', async () => {
  const profileId = crypto.randomUUID();
  const choice = { id: 'agent:012345abcdef', label: 'Einkauf' };
  const previews: FlowProposalInput[] = [];
  crm.api.mockImplementation(
    async (path: string, _method: string, input: FlowProposalInput) => {
      if (path.endsWith('/audit')) return { data: [] };
      if (path.includes('?')) {
        const field = `steps.${input.definition.steps![0].id}.agent` as const;
        expect(path).toContain(`sourceFor=${field}`);
        return response(
          {
            flowId: input.flowId,
            revision: input.expectedRevision,
            definition: input.definition,
          },
          field,
          'Einkauf',
          0,
          [choice],
          null,
        );
      }
      previews.push(input);
      return {
        data: {
          definition: input.definition,
          sources: [],
          proof: 'proof',
          preview: { ok: true, reason: 'Probe', channels: [] },
        } satisfies Partial<FlowProposalResult>,
      };
    },
  );
  render(
    <Designer
      profileId={profileId}
      profileName='Werk'
      agents={['Einkauf']}
      tables={[]}
      custom={[]}
      versions={[]}
      proof={false}
      open={vi.fn()}
      refresh={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Dein Wunsch' }), {
    target: { value: 'Workflow "Belege": Agent Einkauf soll Belege prüfen.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ablauf entwerfen' }));
  expect(crm.api).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Name oder ID' })).toHaveProperty(
    'value',
    'Einkauf',
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
  );
  const option = await screen.findByRole('button', {
    name: 'Auswählen Einkauf (agent:012345abcdef)',
  });
  expect(crm.api.mock.calls[0][2].definition.steps[0].agent).toBe('agent:');
  fireEvent.click(option);
  for (let pending = 0; pending < 10; pending++) {
    const confirm = document.querySelector<HTMLElement>(
      '[data-release=Entwickler] .kr-actions .kr-primary',
    );
    if (!confirm) break;
    fireEvent.click(confirm);
  }
  const confirm = document.querySelector<HTMLElement>(
    '[data-final-release=Entwickler]',
  )!;
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(confirm.getAttribute('data-reviewed')).toBe('true'),
  );
  fireEvent.click(confirm);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Mit Musterdaten testen' }),
  );
  await waitFor(() => expect(previews).toHaveLength(1));
  const stepId = previews[0].definition.steps![0].id;
  expect(previews[0].changes).toEqual({
    steps: [{ id: stepId, changes: { agent: choice.id } }],
  });
});

it('builds a lookup-only request accepted by the real proposal schema for an unassigned Agent step', async () => {
  const { flowProposalInput } =
    await import('../../server/providers/crm/office-flow-proposal.js');
  const plan = fresh('workflow');
  const unassigned = step('Agent', 'Prüfe A');
  plan.definition = {
    ...plan.definition,
    name: 'Probe',
    profileName: 'Werk',
    steps: [unassigned, step('Zielaktion', 'Anzeigen')],
  };
  const request = flowChoiceRequest(plan, `steps.${unassigned.id}.agent`);
  expect(flowProposalInput.parse(request)).toMatchObject({
    changes: null,
    definition: { steps: [{ agent: 'agent:' }, { type: 'Zielaktion' }] },
  });
  expect(unassigned.agent).toBe('');
  plan.definition.mapping = [
    { table: 'Artikel', field: 'Kennung', source: '' },
  ];
  plan.definition.goals = ['O2'];
  const lookup = flowChoiceRequest(plan, `steps.${unassigned.id}.agent`);
  expect(flowProposalInput.parse(lookup).definition.mapping).toEqual([]);
  expect(plan.definition.mapping[0].field).toBe('Kennung');
});

it('D2 E01-08 O2 selects a field by ID for one saved mapping and sends only that edit', async () => {
  const saved = fresh('automation');
  saved.revision = 2;
  const tableId = crypto.randomUUID();
  const field = (name: string, write = true) => ({
    id: crypto.randomUUID(),
    name,
    type: 'Text',
    read: true,
    write,
  });
  const first = field('Eingang', false);
  const target = field('Ziel');
  const other = field('Zweites Ziel');
  const alternative = field('Anderer Eingang', false);
  const binding = (column: typeof first) => ({
    table: tableId,
    field: column.id,
    type: column.type,
  });
  const token = (column: typeof first) =>
    'profile:' + tableId + ':' + column.id;
  const row = (destination: typeof first) => ({
    source: 'Test.Eingang',
    table: 'Test',
    field: destination.name,
    binding: binding(destination),
    sourceBinding: binding(first),
  });
  saved.definition = {
    ...saved.definition,
    name: 'Feldvorschlag',
    instructions: 'Eingang prüfen',
    goals: ['O2'],
    mapping: [row(target), row(other)],
  };
  const expected = {
    ...saved.definition,
    mapping: [
      saved.definition.mapping[0],
      {
        ...saved.definition.mapping[1],
        source: 'Test.Anderer Eingang',
        sourceBinding: binding(alternative),
      },
    ],
  };
  const previews: FlowProposalInput[] = [];
  crm.api.mockImplementation(
    async (path: string, _method: string, input: FlowProposalInput) => {
      if (path.endsWith('/audit')) return { data: [] };
      if (path.includes('?')) {
        const field = 'mapping.sourceId';
        expect(path).toContain('sourceFor=' + field);
        expect(input.definition.mapping).toEqual([]);
        return response(
          saved,
          field,
          'Anderer',
          0,
          [{ id: token(alternative), label: 'Test.Anderer Eingang' }],
          null,
        );
      }
      previews.push(input);
      return {
        data: {
          definition: expected,
          sources: [],
          proof: 'proof',
          preview: { ok: true, reason: 'Probe', channels: [] },
        },
      };
    },
  );
  render(
    <Designer
      profileId={saved.definition.profileId}
      profileName='Werk'
      agents={[]}
      tables={[]}
      custom={[
        {
          id: tableId,
          name: 'Test',
          kind: 'Tabelle',
          fields: [first, target, other, alternative],
        },
      ]}
      versions={[saved]}
      proof={false}
      open={vi.fn()}
      refresh={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Gespeicherte Fassungen' }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: /Gespeicherte Fassung bearbeiten.*V2/ }),
  );
  fireEvent.change(screen.getByLabelText('Feld für die Optionssuche'), {
    target: { value: 'mapping.1.sourceId' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Name oder ID' }), {
    target: { value: 'Anderer' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Zulässige Optionen suchen' }),
  );
  const choice = await screen.findByRole('button', {
    name: /Auswählen Test.Anderer Eingang/,
  });
  expect(previews).toHaveLength(0);
  fireEvent.click(choice);
  for (let pending = 0; pending < 12; pending++) {
    const confirm = document.querySelector<HTMLElement>(
      '[data-release=Entwickler] .kr-actions .kr-primary',
    );
    if (!confirm) break;
    fireEvent.click(confirm);
  }
  const confirm = document.querySelector<HTMLElement>(
    '[data-final-release=Entwickler]',
  )!;
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(confirm.getAttribute('data-reviewed')).toBe('true'),
  );
  fireEvent.click(confirm);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Mit Musterdaten testen' }),
  );
  await waitFor(() => expect(previews).toHaveLength(1));
  expect(previews[0]).toMatchObject({
    expectedRevision: 2,
    definition: { mapping: saved.definition.mapping },
    changes: {
      mapping: [
        { previousTargetId: token(other), sourceId: token(alternative) },
      ],
    },
  });
  expect(previews[0].changes?.mapping).toEqual([
    { previousTargetId: token(other), sourceId: token(alternative) },
  ]);
  expect(
    await screen.findByRole('button', { name: 'Geprüfte Version speichern' }),
  ).toBeTruthy();
});
