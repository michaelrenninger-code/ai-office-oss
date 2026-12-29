import { chooseTransferValue } from './helpers/transfer-select.js';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DeveloperRequest } from '../../client/pages/settings/office-developer-request.js';
import { ControlList } from '../../client/pages/settings/office-control.js';
import { fresh } from '../../client/pages/settings/office-draft.js';

import enUS from '../../client/locales/en-US.js';
import metadata from '../../package.json' with { type: 'json' };

const application = { namespace: metadata.name, resources: enUS };
const catalog = {
  version: 1,
  context: 'demo',
  status: 'catalog',
  configured: ['Configured rule'],
  effective: ['No activation'],
  options: [],
};
const question = {
  ...catalog,
  status: 'question',
  question: {
    id: 'q',
    text: 'When?',
    reason: 'An event is required',
    recommendation: 'Manual',
    choices: [{ id: 'm', label: 'Manual', consequence: 'Wait for operator' }],
  },
};
const goal = 'Check warehouse returns';
const path = 'systemSettings/officeFlows/proposal/develop';
it('separates catalog, consent, correction, and proof recheck from saving', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  const apply = vi.fn();
  const changes = { instructions: 'Check returns manually' };
  const review = {
    definition: { ...version.definition, ...changes },
    preview: { ok: true },
    proof: 'fixture',
    sources: [],
  };
  const requests: unknown[] = [];
  await renderWithApp(
    <DeveloperRequest
      version={version}
      goal={goal}
      refresh={vi.fn()}
      apply={apply}
    />,
    {
      locale: 'en-US',
      application,
      fetch: answerApi((request) => {
        requests.push(request.json);
        if (request.path === 'systemSettings/officeFlows/proposal')
          return { data: review };
        if (request.path !== path) return new Response(null, { status: 404 });
        const body = request.json as { goal?: string; answer?: object };
        return {
          data: !body.goal
            ? {
                ...catalog,
                options: ['instructions', 'removeSteps'].map((key, i) => ({
                  id: 'office.flow.' + key,
                  type: 'field',
                  label: key,
                  purpose: 'Change draft',
                  operations: ['propose', 'review'],
                  requires: 'Confirmation',
                  source: 'officeFlows/proposal',
                  blocked: null,
                  binding: {
                    revision: 0,
                    storage:
                      'officeFlowVersions.definition.' +
                      (i ? 'steps' : 'instructions'),
                    plannerKey: i ? null : 'instructions',
                    effect: 'draft',
                    review: 'officeFlows/proposal',
                    save: 'officeFlows/proposal/save',
                  },
                })),
              }
            : !body.answer
              ? question
              : { ...catalog, status: 'preview', review, changes },
        };
      }),
    },
  );
  const click = async (name: RegExp) =>
    user.click(await screen.findByRole('button', { name }));
  await click(/Clarify with model/);
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toHaveProperty('goal');
  await click(/Permitted options/);
  expect(
    await screen.findByText(/Available in a model proposal · instructions/),
  ).toBeVisible();
  expect(
    screen.getByText('officeFlowVersions.definition.instructions'),
  ).toBeVisible();
  expect(
    screen.getByText(/Edit in the editor · Draft revision 0/),
  ).toBeVisible();
  expect(requests).toHaveLength(1);
  await click(/^Confirm model request$/);
  expect(await screen.findByText('Wait for operator')).toBeVisible();
  await click(/Confirm model request.*Manual/);
  expect(requests[2]).toMatchObject({
    context: 'demo',
    goal,
    answer: { questionId: 'q', optionId: 'm' },
  });
  await click(/Revise answer/);
  await click(/Confirm model request.*Manual/);
  expect(requests[3]).not.toEqual(requests[2]);
  expect(apply).not.toHaveBeenCalled();
  await click(/Apply checked change/);
  await waitFor(() =>
    expect(apply).toHaveBeenCalledExactlyOnceWith(review.definition),
  );
  expect(requests).toHaveLength(5);
  expect(requests[4]).toMatchObject({ changes });
  expect(requests[4]).not.toHaveProperty('goal');
});
it('cancels before model consent without sending and withholds the draft on changed rights', async () => {
  const user = userEvent.setup();
  const apply = vi.fn();
  const refresh = vi.fn();
  const requests = vi.fn();
  await renderWithApp(
    <DeveloperRequest
      version={fresh('chat')}
      goal={goal}
      apply={apply}
      refresh={refresh}
    />,
    {
      locale: 'en-US',
      application,
      fetch: answerApi((request) => {
        requests(request.json);
        if ((request.json as { goal: string }).goal)
          return new Response(null, { status: 403 });
        return { data: catalog };
      }),
    },
  );
  const click = async (name: RegExp) =>
    user.click(await screen.findByRole('button', { name }));
  await click(/Clarify with model/);
  expect(screen.queryByRole('button', { name: 'Decide later' })).toBeNull();
  await click(/^Cancel$/);
  expect(screen.queryByText(/Decision deferred/)).toBeNull();
  expect(requests).toHaveBeenCalledTimes(1);
  expect(requests.mock.calls[0][0]).not.toHaveProperty('goal');
  await click(/Clarify with model/);
  await click(/Confirm model request/);
  expect(await screen.findByText(/Access or version changed/)).toBeVisible();
  expect(refresh).toHaveBeenCalledOnce();
  expect(apply).not.toHaveBeenCalled();
});
it('reads effective settings only for the selected latest revision without a configuration write', async () => {
  const user = userEvent.setup();
  const latest = fresh('workflow');
  latest.revision = 2;
  latest.definition.name = 'Return plan';
  const profileId = latest.definition.profileId;
  const requestLog = vi.fn();
  await renderWithApp(
    <ControlList
      scope='test'
      directory={[
        { profileId, revision: 6, name: 'Synthetic', kind: 1, private: false },
      ]}
      catalog={{
        profiles: [],
        scopes: [],
        accounts: [],
        companies: [],
        contacts: [],
      }}
      history={[{ ...latest, revision: 1, active: true }, latest]}
    />,
    {
      locale: 'en-US',
      application,
      fetch: answerApi((r) => {
        requestLog(r.path, r.json);
        const settings = {
          modelBinding: 'notConfigured',
          limitations: [],
          sources: [],
          agents: [],
        } as const;
        return {
          data: {
            ...catalog,
            control: {
              profileRevision: 6,
              saved: {
                ...settings,
                revision: latest.revision,
                launch: 'inactive',
              },
              active: { ...settings, revision: 1, launch: 'blocked' },
            },
          },
        };
      }),
    },
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Work profile' }),
    profileId,
  );
  await user.click(screen.getByRole('button', { name: /V1.*Active/ }));
  expect(requestLog).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: /V2.*Saved/ }));
  expect(await screen.findByText('No activation')).toBeVisible();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Kind' }),
    'chat',
  );
  expect(screen.getByText('No flows match these filters.')).toBeVisible();
  expect(requestLog).toHaveBeenCalledExactlyOnceWith(path, {
    flowId: latest.flowId,
    expectedRevision: 2,
    controlProfileRevision: 6,
    definition: latest.definition,
  });
});
it('limits profile details to the bound revision and currently available choices', async () => {
  const user = userEvent.setup();
  await renderWithApp(
    <ControlList
      scope='test'
      directory={['a', 'b'].map((profileId) => ({
        profileId,
        revision: 6,
        name: profileId,
        kind: 1,
        private: false,
        bound: true,
      }))}
      catalog={{
        profiles: ['a', 'b'].map((id) => ({
          id,
          name: id,
          revision: id === 'a' ? 5 : 6,
          scope: 's',
          icon: 'sales',
          color: 'copper',
          labels: [],
          companies: ['1', '2'],
          contacts: [],
          accounts: [],
          domains: [id + '.example'],
          excluded: [],
          draft: false,
        })),
        scopes: [{ id: 's', name: 'Current' }],
        accounts: [],
        companies: [
          { id: '1', name: 'Permitted', scope: 's' },
          { id: '2', name: 'Other scope', scope: 't' },
        ],
        contacts: [],
      }}
      history={[]}
    />,
    { locale: 'en-US' },
  );
  const choice = screen.getByRole('combobox', { name: 'Work profile' });
  await chooseTransferValue(user, choice, 'a');
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.queryByText('a.example')).toBeNull();
  await chooseTransferValue(user, choice, 'b');
  expect(screen.getByText('b.example')).toBeVisible();
  expect(screen.getByText('Permitted')).toBeVisible();
  expect(screen.getByText('Unavailable')).toBeVisible();
  expect(screen.queryByText(/Other scope/)).toBeNull();
});

it('reviews linked sections without repeating model work and invalidates the plan when its proof changes', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  const apply = vi.fn();
  const changes = { instructions: 'Check signed receipts', goals: ['O5'] };
  const review = {
    definition: { ...version.definition, ...changes },
    preview: { ok: true },
    proof: 'v1',
    sources: [],
  };
  let calls = 0;
  let checks = 0;
  await renderWithApp(
    <DeveloperRequest
      version={version}
      goal={goal}
      refresh={vi.fn()}
      apply={apply}
    />,
    {
      locale: 'en-US',
      application,
      fetch: answerApi((req) => {
        if (req.path === 'systemSettings/officeFlows/proposal') {
          expect(req.json).not.toHaveProperty('goal');
          checks++;
          return { data: { ...review, proof: checks === 1 ? 'v1' : 'v2' } };
        }
        if (req.path !== path) return new Response(null, { status: 404 });
        if (!(req.json as { goal?: string }).goal) return { data: catalog };
        calls++;
        return { data: { ...catalog, status: 'preview', review, changes } };
      }),
    },
  );
  const click = async (name: RegExp) =>
    user.click(await screen.findByRole('button', { name }));
  await click(/Clarify with model/);
  expect(screen.getByText(/GPT-6.2 Astra/)).toBeVisible();
  expect(screen.getByText(/GPT-6.2 Sol/)).toBeVisible();
  await click(/^Confirm model request$/);
  await screen.findByText(/1 \/ 2/);
  expect(
    screen.queryByRole('button', { name: /Apply checked change/ }),
  ).toBeNull();
  await click(/Next section/);
  await screen.findByText(/2 \/ 2/);
  await click(/Previous section/);
  await click(/Next section/);
  await screen.findByRole('button', { name: /Clarify with model/ });
  expect(screen.getByRole('alert')).toHaveTextContent(
    /Access or version changed/,
  );
  expect(
    screen.queryByRole('button', { name: /Apply checked change/ }),
  ).toBeNull();
  expect(checks).toBe(2);
  expect(calls).toBe(1);
  expect(apply).not.toHaveBeenCalled();
});
it('revises and cancels linked answers without another model request', async () => {
  const user = userEvent.setup();
  const apply = vi.fn();
  const requests: {
    goal?: string;
    answer?: { questionId: string; optionId: string };
  }[] = [];
  const longGoal = goal.repeat(240);
  await renderWithApp(
    <DeveloperRequest
      version={fresh('automation')}
      goal={longGoal}
      refresh={vi.fn()}
      apply={apply}
    />,
    {
      locale: 'en-US',
      application,
      fetch: answerApi((request) => {
        if (request.path !== path) return new Response(null, { status: 404 });
        const body = request.json as (typeof requests)[number];
        requests.push(body);
        if (!body.goal) return { data: catalog };
        if (body.answer?.optionId === 'later')
          return { data: { ...catalog, status: 'deferred' } };
        const next = !!body.answer;
        return {
          data: {
            ...question,
            question: {
              ...question.question,
              local: true,
              id: next ? 'table' : 'goal',
              text: next ? 'Which table?' : 'Where?',
              choices: next
                ? [{ id: 't', label: 'Returns', consequence: 'Read only' }]
                : [
                    { id: 'O1', label: 'Preview', consequence: 'Show' },
                    { id: 'O5', label: 'Task', consequence: 'Suggest' },
                  ],
            },
          },
        };
      }),
    },
  );
  const click = async (name: RegExp) =>
    user.click(await screen.findByRole('button', { name }));
  await click(/Clarify with model/);
  await click(/^Confirm model request$/);
  await click(/Choose.*Task/);
  expect(await screen.findByText('Which table?')).toBeVisible();
  expect(screen.getByText('Task')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /Confirm model request/ }),
  ).toBeNull();
  await click(/Revise answer/);
  await click(/Choose.*Preview/);
  expect(await screen.findByText('Preview')).toBeVisible();
  await click(/Decide later/);
  await waitFor(() =>
    expect(requests.at(-1)?.answer).toEqual({
      questionId: 'goal',
      optionId: 'later',
    }),
  );
  expect(await screen.findByText(/Decision deferred/)).toBeVisible();
  expect(requests.filter((r) => r.goal && !r.answer)).toHaveLength(1);
  expect(requests.slice(1).every((r) => r.goal === longGoal)).toBe(true);
  expect(apply).not.toHaveBeenCalled();
});
