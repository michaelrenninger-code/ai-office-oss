import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  DeveloperRequest,
  type DeveloperResult,
} from '../../client/pages/settings/office-developer-request.js';
import {
  fresh,
  type Definition,
  type FlowProposalInput,
  type FlowProposalResult,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import enUS from '../../client/locales/en-US.js';
import metadata from '../../package.json' with { type: 'json' };

const application = { namespace: metadata.name, resources: enUS };
const flows = 'systemSettings/officeFlows';
const proposal = flows + '/proposal';
const develop = proposal + '/develop';
const goal = 'Flag trays that dried unevenly before packing the fern casts.';
const catalog = {
  version: 1,
  context: 'fixture-context',
  status: 'catalog',
  options: [],
  configured: [],
  effective: [],
} satisfies DeveloperResult;
const question = {
  id: 'target-decision',
  local: true,
  text: 'Which destination should hold the inspection draft?',
  reason: 'Two destinations are allowed for the casting inspection.',
  recommendation: 'Use the owner folder for the first check.',
  choices: [
    {
      id: 'team',
      label: 'Team folder',
      consequence: 'The inspection team can read this draft.',
    },
    {
      id: 'owner',
      label: 'Owner folder',
      consequence: 'Only you can read this draft.',
    },
    {
      id: 'later',
      label: 'Decide later',
      consequence: 'The editor keeps the current draft.',
    },
  ],
};
type DeveloperInput = {
  goal?: string;
  expectedRevision: number;
  context?: string;
  definition: Definition;
  answer?: { optionId: string; questionId: string };
};

async function openQuestion(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole('button', { name: 'Clarify with model' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Confirm model request' }),
  );
  expect(await screen.findByText(question.text)).toBeVisible();
}

function namedDraft() {
  const draft = fresh('automation');
  draft.definition.name = 'Fern casting inspection';
  draft.definition.profileName = 'Synthetic workshop';
  draft.definition.instructions = 'Review the packing record.';
  return draft;
}

it('clears only the affected developer context and ignores delayed replies after withdrawal', async () => {
  const draft = namedDraft();
  draft.definition.profileId = '893ebaf4-cd66-4912-8e97-efd5995c1fcd';
  const user = userEvent.setup();
  const apply = vi.fn();
  let resolve!: (value: { data: DeveloperResult }) => void;
  const late = new Promise<{ data: DeveloperResult }>((done) => {
    resolve = done;
  });
  let pending = false;
  await renderWithApp(
    <DeveloperRequest
      version={draft}
      goal={goal}
      apply={apply}
      refresh={vi.fn()}
    />,
    {
      application,
      fetch: answerApi(({ method, path, json }) => {
        if (method !== 'POST' || path !== develop)
          return new Response(null, { status: 404 });
        if (!(json as DeveloperInput).goal) return { data: catalog };
        if (pending) return late;
        return { data: { ...catalog, status: 'question', question } };
      }),
    },
  );
  const withdraw = (detail: string) =>
    act(() => {
      window.dispatchEvent(
        new CustomEvent('office-r14-access-change', { detail }),
      );
    });
  await openQuestion(user);
  withdraw('other');
  expect(screen.getByText(question.text)).toBeVisible();
  withdraw(draft.definition.profileId);
  expect(screen.queryByText(question.text)).toBeNull();
  pending = true;
  await user.click(screen.getByRole('button', { name: 'Clarify with model' }));
  await user.click(
    await screen.findByRole('button', { name: 'Confirm model request' }),
  );
  withdraw(draft.definition.profileId);
  await act(async () => {
    resolve({ data: { ...catalog, status: 'question', question } });
    await late;
  });
  expect(screen.queryByText(question.text)).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Clarify with model' }),
  ).toBeEnabled();
  expect(apply).not.toHaveBeenCalled();
});

it.each([true, false])(
  'defers only on server acknowledgement (local question: %s)',
  async (local) => {
    const draft = namedDraft();
    const apply = vi.fn();
    const refresh = vi.fn();
    const user = userEvent.setup();
    let acknowledge!: (value: { data: DeveloperResult }) => void;
    const pending = new Promise<{ data: DeveloperResult }>((resolve) => {
      acknowledge = resolve;
    });
    const defer = vi
      .fn()
      .mockReturnValueOnce(new Response(null, { status: 503 }))
      .mockReturnValueOnce({
        data: { ...catalog, status: 'deferred', context: 'other-context' },
      })
      .mockReturnValueOnce(pending);
    await renderWithApp(
      <DeveloperRequest
        version={draft}
        goal={goal}
        apply={apply}
        refresh={refresh}
      />,
      {
        application,
        fetch: answerApi(({ method, path, json }) => {
          if (method !== 'POST' || path !== develop)
            return new Response(null, { status: 404 });
          const input = json as DeveloperInput;
          if (!input.goal) return { data: catalog };
          return input.answer
            ? defer(input)
            : {
                data: {
                  ...catalog,
                  status: 'question',
                  question: { ...question, local },
                },
              };
        }),
      },
    );
    await openQuestion(user);
    const decideLater = () =>
      screen.getByRole('button', { name: 'Decide later' });
    const deferred = 'Decision deferred. Your request remains in the input.';
    for (const _failure of ['unavailable', 'mismatched context']) {
      await user.click(decideLater());
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Check failed.',
      );
      expect(screen.getByText(question.text)).toBeVisible();
      expect(screen.queryByText(deferred)).toBeNull();
      expect(decideLater()).toBeEnabled();
    }
    await user.click(decideLater());
    expect(decideLater()).toBeDisabled();
    expect(screen.getByText(question.text)).toBeVisible();
    expect(screen.queryByText(deferred)).toBeNull();
    expect(defer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        flowId: draft.flowId,
        expectedRevision: draft.revision,
        definition: draft.definition,
        goal,
        context: catalog.context,
        answer: { questionId: question.id, optionId: 'later' },
      }),
    );
    await act(() => acknowledge({ data: { ...catalog, status: 'deferred' } }));
    expect(await screen.findByText(deferred)).toBeVisible();
    expect(screen.queryByText(question.text)).toBeNull();
    expect(apply).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  },
);

it('checks a corrected synthetic request, saves it inactive and rejects further use after withdrawal', async () => {
  const initial = namedDraft();
  const definition = { ...initial.definition, goals: ['O1', 'O3'] };
  initial.definition = { ...definition, documentSkill: 'invoice' };
  const user = userEvent.setup();
  const response = {
    ok: true,
    reason: 'Synthetic check passed',
    foreign: true,
    duplicate: true,
    ambiguous: true,
    empty: true,
    revoked: true,
    channels: ['display', 'document'],
  };
  const previews = new Map(
    [
      ['team', 'Show the drying difference in the team inspection draft.'],
      ['owner', 'Show the drying difference in the owner inspection draft.'],
    ].map(([option, instructions]) => {
      const changes: FlowProposalInput['changes'] = {
        instructions,
        documentSkill: 'none',
      };
      const review: FlowProposalResult = {
        definition: { ...definition, instructions },
        preview: response,
        proof: 'a'.repeat(64),
        schema: {},
        sources: [],
      };
      return [
        option,
        { ...catalog, status: 'preview', changes, review },
      ] as const;
    }),
  );
  let saved: Version | undefined;
  let revoked = false;
  const mutations: ApiCall[] = [];
  const fetch = answerApi((call) => {
    const { method, path, json } = call;
    if (method === 'GET') {
      if (path === flows) return { data: saved ? [saved] : [] };
      if (path === 'users/me/preferences') return { data: {} };
      if (path === 'systemSettings/officeProfile')
        return {
          data: {
            profileId: initial.definition.profileId,
            revision: 1,
            model: { tables: [], receipts: [] },
          },
        };
      return new Response(null, { status: 404 });
    }
    mutations.push(call);
    if (path === develop) {
      const input = json as DeveloperInput;
      if (!input.goal) return { data: catalog };
      if (!input.answer)
        return { data: { ...catalog, status: 'question', question } };
      if (revoked) return new Response(null, { status: 403 });
      return { data: previews.get(input.answer.optionId) };
    }
    if (path === proposal) {
      const { changes } = json as FlowProposalInput;
      const result = Array.from(previews.values()).find(
        (choice) => choice.changes?.instructions === changes?.instructions,
      );
      return { data: result?.review };
    }
    if (path === flows + '/audit') return { data: [] };
    if (path === flows && method === 'POST') {
      const input = json as FlowProposalInput;
      saved = {
        flowId: input.flowId,
        revision: input.expectedRevision + 1,
        definition: input.definition,
        active: false,
        sequence: 1,
      };
      return { data: saved };
    }
    return new Response(null, { status: 404 });
  });
  await renderWithApp(
    <OfficeFlows
      workspace
      initial={initial}
      profileId={initial.definition.profileId}
      profileName={initial.definition.profileName}
      openHistory={vi.fn()}
      modules={<span />}
      brand={<span />}
      tools={<span />}
      profile={<span />}
      close={vi.fn()}
    />,
    {
      application,
      fetch,
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({
            data: { user: { id: 'synthetic-designer' } },
          }),
          useSession: {
            get: () => ({ data: null }),
            subscribe: () => () => {},
          },
        } as never);
      },
    },
  );
  const editor = () =>
    screen.getByRole('textbox', { name: 'Your request or additional detail' });
  await user.type(
    await screen.findByRole('textbox', {
      name: 'Your request or additional detail',
    }),
    goal,
  );
  await openQuestion(user);
  expect(screen.getByText(question.reason)).toBeVisible();
  expect(screen.getByText(question.text)).toHaveFocus();
  expect(
    screen.getByText('The inspection team can read this draft.'),
  ).toBeVisible();
  expect(screen.getByText('Only you can read this draft.')).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Choose · Team folder' }),
  );
  expect(await screen.findByText('1 / 2 · Goal and purpose')).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Next section' }));
  expect(await screen.findByText('2 / 2 · Steps and agents')).toHaveFocus();
  let apply = await screen.findByRole('button', {
    name: 'Apply checked change to draft',
  });
  expect(apply).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Revise answer' }));
  expect(screen.getByText(question.text)).toHaveFocus();
  await user.click(
    await screen.findByRole('button', { name: 'Choose · Owner folder' }),
  );
  await user.click(await screen.findByRole('button', { name: 'Next section' }));
  apply = await screen.findByRole('button', {
    name: 'Apply checked change to draft',
  });
  expect(mutations.map(({ path }) => path)).toEqual([
    develop,
    develop,
    develop,
    proposal,
    develop,
    proposal,
  ]);
  await user.click(apply);
  expect(saved).toBeUndefined();
  await user.click(
    await screen.findByRole('button', { name: 'Check draft here' }),
  );
  expect(await screen.findByText('Field checks passed.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Save checked draft' }));
  expect(await screen.findByText('Draft saved · V1')).toBeVisible();
  const savedRow = screen.getByRole('button', {
    name: initial.definition.name,
    expanded: true,
  });
  expect(savedRow).toHaveFocus();
  expect(saved?.definition).not.toHaveProperty('documentSkill');
  expect(
    mutations.find(({ path }) => path === flows + '/audit')?.json,
  ).not.toHaveProperty('documentSkill');
  expect(saved).toMatchObject({
    active: false,
    revision: 1,
    definition: previews.get('owner')?.review.definition,
  });
  expect(mutations.slice(6).map(({ path }) => path)).toEqual([
    proposal,
    flows + '/audit',
    flows,
  ]);

  await user.click(screen.getByRole('button', { name: 'Edit with agent' }));
  expect(await screen.findByText('Saved version · V1')).toBeVisible();
  expect(
    within(screen.getByRole('complementary')).getByText('Inactive'),
  ).toBeVisible();
  await user.type(editor(), goal);
  await openQuestion(user);
  revoked = true;
  await user.click(screen.getByRole('button', { name: 'Decide later' }));
  expect(
    await screen.findByText(
      'Access or version changed. Reopen the current version.',
    ),
  ).toBeVisible();
  expect(editor()).toHaveValue(goal);
  expect(
    screen.queryByRole('button', { name: 'Apply checked change to draft' }),
  ).toBeNull();
  expect(saved?.active).toBe(false);
  expect(mutations.at(-1)).toMatchObject({
    path: develop,
    json: { expectedRevision: 1, definition: saved?.definition },
  });
});

it.each(['field', 'agent'] as const)(
  'T05/T06 reviews, corrects and reopens an inactive %s without running the flow',
  async (kind) => {
    const user = userEvent.setup();
    const version = namedDraft();
    if (kind === 'agent') {
      version.definition.kind = 'chat';
      version.definition.start = 'dialog';
    }
    const isField = kind === 'field';
    const apply = vi.fn();
    const commands: string[] = [];
    let saved = false;
    const name = isField ? 'Review day' : 'Review assistant';
    const session = { data: { user: { id: 'synthetic-designer' } } };
    const fetch = answerApi(({ path, json }) => {
      if (path !== develop) return new Response(null, { status: 404 });
      const { prepare, goal: requestGoal } = json as {
        goal?: string;
        prepare?: {
          action: string;
          changes?: { criteria: string };
          proof?: string;
          confirm?: boolean;
        };
      };
      const root = {
        ...catalog,
        available: { field: isField, agent: !isField },
      };
      if (!prepare) {
        if (requestGoal) {
          expect(requestGoal).toBe(goal);
          return {
            data: {
              ...root,
              status: 'blocked',
              reason: 'Missing capability',
              suggestedResource: kind,
            },
          };
        }
        return { data: root };
      }
      commands.push(prepare.action);
      if (prepare.action === 'ask')
        return {
          data: {
            ...root,
            preparation: {
              phase: 'question',
              kind,
              questionId: 'q1',
              existing: isField
                ? []
                : [
                    {
                      choice: 'reconcile',
                      label: 'Candidate from this profile',
                    },
                  ],
              saved: saved ? [{ revision: 1, name }] : [],
              targets: [{ id: 'one', label: isField ? 'Trays' : 'Local' }],
              choices: [
                {
                  id: isField ? 'Datum' : 'reconcile',
                  label: isField ? 'Date' : 'Match',
                },
              ],
            },
          },
        };
      if (prepare.action === 'accept') {
        if (
          !prepare.confirm ||
          prepare.proof !== 'reviewed' ||
          prepare.changes?.criteria !== 'Per tray'
        )
          throw Error('Unexpected proof');
        saved = true;
      }
      if (prepare.action === 'open' && !saved) throw Error('Missing receipt');
      return {
        data: {
          ...root,
          preparation: {
            phase: saved ? 'accepted' : 'preview',
            profileId: version.definition.profileId,
            revision: 1,
            questionId: 'q1',
            proof: 'reviewed',
            goal,
            criteria: prepare.changes?.criteria ?? 'Per tray',
            active: false,
            draft: isField
              ? {
                  kind,
                  table: { id: 'one', label: 'Trays' },
                  field: { name, type: 'Datum' },
                }
              : {
                  kind,
                  value: { Name: name, Modell: 'Local', Skills: 'Match' },
                },
          },
        },
      };
    });
    const keys: string[] = [];
    await renderWithApp(
      <DeveloperRequest
        version={version}
        goal={goal}
        refresh={vi.fn()}
        apply={apply}
      />,
      {
        application,
        locale: 'en-US',
        fetch: async (request) => {
          const key = request.headers.get('Idempotency-Key');
          if (key) keys.push(key);
          return fetch(request);
        },
        services(app) {
          app.container.instance(authenticationClientToken, {
            getSession: async () => session,
            useSession: { get: () => session, subscribe: () => () => {} },
          } as never);
        },
      },
    );
    const click = async (label: string | RegExp) =>
      user.click(await screen.findByRole('button', { name: label }));
    await click('Clarify with model');
    await click('Confirm model request');
    expect(
      await screen.findByText(
        isField
          ? /Does this request need a missing field/
          : /Does this request need a specialist/,
      ),
    ).toBeVisible();
    expect(commands).toEqual([]);
    expect(
      screen.queryByRole('button', {
        name: isField
          ? 'Prepare or reopen a specialist'
          : 'Prepare or reopen a field',
      }),
    ).toBeNull();
    const start = isField
      ? 'Prepare or reopen a field'
      : 'Prepare or reopen a specialist';
    await click(start);
    expect(
      screen.queryByRole('button', { name: 'Confirm model request' }),
    ).toBeNull();
    await user.type(
      await screen.findByRole('textbox', { name: 'Draft name' }),
      name,
    );
    if (!isField)
      expect(screen.getByText(/Candidate from this profile/)).toBeVisible();
    const criteria = () => screen.getByRole('textbox', { name: /What makes/ });
    await user.type(criteria(), 'Total');
    await click('Check draft');
    await click('Revise answer');
    await user.clear(criteria());
    await user.type(criteria(), 'Per tray');
    await click('Check draft');
    await click('Save inactive draft in this profile');
    expect(
      await screen.findByText('Saved in this profile. The flow is unchanged.'),
    ).toBeVisible();
    await click('Back to request');
    await click(start);
    await click(/Open draft/);
    expect(await screen.findByText('Per tray')).toBeVisible();
    expect(keys).toHaveLength(1);
    expect(commands).toEqual([
      'ask',
      'preview',
      'preview',
      'accept',
      'ask',
      'open',
    ]);
    expect(apply).not.toHaveBeenCalled();
  },
  60000,
);

it('T06/T07 shows each specialist in step order and rechecks the corrected assignment before applying', async () => {
  const user = userEvent.setup();
  const draft = fresh('workflow');
  const apply = vi.fn();
  const calls: string[] = [];
  const agents = ['First reader', 'Second reader'];
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const review = (second: number) => ({
    definition: {
      ...draft.definition,
      steps: [0, second].map((n, index) => ({
        ...officeStepDefaults(),
        type: 'Agent',
        agent: agents[n],
        agentSlot: 'abc10000000' + (n + 1),
        instruction: index ? 'Check revision' : 'Count files',
        id: ids[index],
        action: 'Lesen',
      })),
    },
    sources: [],
    schema: {},
    proof: 'review-' + second,
    preview: { ok: true },
  });
  const fetch = answerApi(({ path, json }) => {
    const input = json as DeveloperInput;
    if (path === proposal) {
      calls.push('recheck');
      expect(json).toMatchObject({
        changes: {
          addSteps: [
            { id: ids[0], changes: { agent: 'agent:abc100000001' } },
            { id: ids[1], changes: { agent: 'agent:abc100000002' } },
          ],
        },
      });
      return { data: review(1) };
    }
    if (path !== develop) return new Response(null, { status: 404 });
    if (!input.goal) return { data: catalog };
    if (!input.answer) {
      calls.push('plan');
      return {
        data: {
          ...catalog,
          status: 'question',
          question: {
            ...question,
            id: 'step-two',
            text: 'Who checks revision?',
            choices: agents.map((label, i) => ({
              label,
              id: String(i),
              consequence: 'Read only',
            })),
          },
        },
      };
    }
    expect(input.answer.questionId).toBe('step-two');
    calls.push(input.answer.optionId);
    const checked = review(Number(input.answer.optionId));
    return {
      data: {
        ...catalog,
        status: 'preview',
        changes: {
          addSteps: checked.definition.steps.map(
            ({ id, type, instruction, agentSlot, action }) => ({
              id,
              changes: {
                type,
                instruction,
                agent: 'agent:' + agentSlot,
                action,
              },
            }),
          ),
        },
        review: checked,
      },
    };
  });
  await renderWithApp(
    <DeveloperRequest
      version={draft}
      goal={goal}
      apply={apply}
      refresh={vi.fn()}
    />,
    { application, fetch },
  );
  const click = async (name: string) =>
    user.click(await screen.findByRole('button', { name }));
  await click('Clarify with model');
  await click('Confirm model request');
  await click('Choose · First reader');
  const assignments = async () =>
    within(
      await screen.findByRole('list', { name: 'Specialists by step' }),
    ).getAllByRole('listitem');
  expect((await assignments())[1]).toHaveTextContent('2 · First reader');
  await click('Revise answer');
  await click('Choose · Second reader');
  const rows = await assignments();
  expect(rows[0]).toHaveTextContent('1 · First reader');
  expect(rows[1]).toHaveTextContent('2 · Second reader');
  expect(rows[1]).toHaveTextContent('Check revision');
  await click('Apply checked change to draft');
  expect(calls).toEqual(['plan', '0', '1', 'recheck']);
  expect(apply).toHaveBeenCalledExactlyOnceWith(review(1).definition);
});

it('keeps the original request when answering and correcting a criterion, and clears the reply on cancellation', async () => {
  const user = userEvent.setup();
  const apply = vi.fn();
  const calls: Record<string, unknown>[] = [];
  const ticket = { id: 'a'.repeat(64), kind: 'threshold' };
  await renderWithApp(
    <DeveloperRequest
      version={namedDraft()}
      goal={goal}
      apply={apply}
      refresh={vi.fn()}
    />,
    {
      application,
      fetch: answerApi(({ path, json }) => {
        if (path !== develop) return new Response(null, { status: 404 });
        const body = json as Record<string, unknown>;
        if (!body.goal) return { data: catalog };
        calls.push(body);
        if (!body.resolution)
          return {
            data: {
              ...catalog,
              status: 'blocked',
              reason: 'Which threshold?',
              clarification: ticket,
              available: { agent: true, field: true },
            },
          };
        if ((body.resolution as { text: string }).text === '500 kg')
          return {
            data: {
              ...catalog,
              status: 'blocked',
              reason: 'Which period?',
              clarification: {
                id: 'b'.repeat(64),
                kind: 'period',
                previous: [{ criterion: 'threshold', answer: '500 kg' }],
              },
            },
          };
        return { data: { ...catalog, status: 'question', question } };
      }),
    },
  );
  const click = async (name: string) =>
    user.click(await screen.findByRole('button', { name }));
  const start = async () => {
    await click('Clarify with model');
    await click('Confirm model request');
  };
  await start();
  const reply = () => screen.findByRole('textbox', { name: 'Your answer' });
  expect(await screen.findByText('Which threshold?')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Continue planning with this answer' }),
  ).toBeDisabled();
  await user.type(await reply(), '350 kg');
  expect(calls).toHaveLength(1);
  await click('Continue planning with this answer');
  expect(await screen.findByText(question.text)).toBeVisible();
  expect(calls[1]).toMatchObject({
    goal,
    resolution: { ...ticket, text: '350 kg' },
  });
  await click('Edit clarification');
  expect(await reply()).toHaveValue('350 kg');
  await user.clear(await reply());
  await user.type(await reply(), '400 kg');
  await click('Continue planning with this answer');
  expect(await screen.findByText(question.text)).toBeVisible();
  expect(calls[2]).toMatchObject({
    goal,
    resolution: { ...ticket, text: '400 kg' },
  });
  expect(calls[2].operationId).not.toBe(calls[1].operationId);
  await click('Edit clarification');
  await click('Cancel');
  await start();
  expect(await reply()).toHaveValue('');
  await user.type(await reply(), '500 kg');
  await click('Continue planning with this answer');
  expect(await screen.findByText('Which period?')).toBeVisible();
  expect(await reply()).toHaveValue('');
  await user.type(await reply(), '30 days');
  await click('Continue planning with this answer');
  expect(await screen.findByText(question.text)).toBeVisible();
  expect(calls.at(-1)).toMatchObject({
    resolution: {
      kind: 'period',
      text: '30 days',
      previous: [{ criterion: 'threshold', answer: '500 kg' }],
    },
  });
  const count = calls.length;
  await click('Edit clarification 1');
  expect(await reply()).toHaveValue('500 kg');
  expect(screen.queryByText('Which period?')).toBeNull();
  expect(calls).toHaveLength(count);
  expect(apply).not.toHaveBeenCalled();
});
