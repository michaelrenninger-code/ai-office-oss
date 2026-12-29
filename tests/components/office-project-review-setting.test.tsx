import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { ProjectReviewSetting } from '../../client/pages/settings/office-project-review-setting.js';
import { developmentText } from '../../client/locales/office-development.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { DeveloperRequest } from '../../client/pages/settings/office-developer-request.js';
import {
  fresh,
  sourceDefaults,
  type FlowProposalInput,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import metadata from '../../package.json' with { type: 'json' };

const application = { namespace: metadata.name, resources: enUS };
const flows = 'systemSettings/officeFlows';
const settingName = 'Require evidence of the release date';
const session = { data: { user: { id: 'local-designer' } } };

function demometalVersion(): Version {
  const basis = fresh('workflow');
  return {
    ...basis,
    revision: 1,
    definition: {
      ...basis.definition,
      profileName: 'Synthetic profile',
      name: 'Renamed project draft',
      instructions: 'Review the drawing',
      businessCheck: { id: 'demometal-project', version: 1 },
      sourceSettings: { ...sourceDefaults, akView: '5', origin: 'E-Mail' },
    },
  };
}

it('edits the retained DEMOMETAL rule in the guided flow, checks it, and reopens the saved value', async () => {
  const user = userEvent.setup();
  const version = demometalVersion();
  const write = vi.fn();
  const audit = vi.fn();
  let saved = version;
  const fetch = answerApi(({ method, path, json }) => {
    if (path === flows + '/audit') {
      audit(json);
      return { data: [] };
    }
    if (path === flows && method === 'POST') {
      const input = json as FlowProposalInput;
      write(input);
      saved = {
        flowId: input.flowId,
        revision: input.expectedRevision + 1,
        definition: input.definition,
        active: false,
      };
      return { data: saved };
    }
    if (path === flows) return { data: [saved] };
    if (path === 'users/me/preferences') return { data: {} };
    if (path === 'workspace/accessRevision') return { data: 'local' };
    return { data: [] };
  });
  await renderWithApp(
    <OfficeFlows
      workspace
      initial={version}
      profileId={version.definition.profileId}
      profileName={version.definition.profileName}
      openHistory={vi.fn()}
      modules={<></>}
      brand={<></>}
      tools={<></>}
      profile={<></>}
      close={vi.fn()}
    />,
    {
      locale: 'en-US',
      application,
      fetch,
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => session,
          useSession: { get: () => session, subscribe: () => () => {} },
        } as never);
      },
    },
  );
  const region = () =>
    screen.getByRole('region', { name: 'DEMOMETAL project review' });
  expect(
    within(
      await screen.findByRole('region', { name: 'DEMOMETAL project review' }),
    ).getByText('Optional'),
  ).toBeVisible();
  await user.click(
    within(region()).getByRole('button', { name: 'Edit check setting' }),
  );
  const rule = await screen.findByRole('checkbox', { name: settingName });
  expect(rule).not.toBeChecked();
  await user.click(rule);
  expect(rule).toBeChecked();
  expect(rule).toHaveAccessibleDescription(
    /asks for it before continuing.*display \(O1\)/,
  );
  expect(write).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'Back to conversation' }),
  );
  expect(within(region()).getByText('Required')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Check draft here' }));
  await user.click(
    await screen.findByRole('button', { name: 'Save checked draft' }),
  );
  expect(await screen.findByText('Draft saved · V2')).toBeVisible();
  const binding = { id: 'demometal-project', version: 1, requireReleaseDate: true };
  expect(audit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ businessCheck: binding, goals: ['O1'] }),
  );
  expect(write).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      flowId: version.flowId,
      expectedRevision: 1,
      definition: expect.objectContaining({
        businessCheck: binding,
        goals: ['O1'],
      }),
    }),
  );
  expect(saved.active).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Edit with agent' }));
  expect(await screen.findByText('Saved version · V2')).toBeVisible();
  expect(within(region()).getByText('Required')).toBeVisible();
});

it('previews the effective old and new state and rechecks the developer proposal before applying it', async () => {
  const user = userEvent.setup();
  const version = demometalVersion();
  const goal = 'Require documented approval dates on matched projects';
  const changes = { checkSettings: { requireReleaseDate: true } };
  const definition: Version['definition'] = {
    ...version.definition,
    businessCheck: { id: 'demometal-project', version: 1, requireReleaseDate: true },
  };
  const review = {
    definition,
    preview: { ok: true },
    proof: 'local-reviewed-demometal',
    sources: [],
  };
  const apply = vi.fn();
  const recheck = vi.fn();
  const catalog = {
    version: 1,
    context: 'local',
    configured: [],
    effective: [],
    options: [],
  };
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
      fetch: answerApi(({ path, json }) => {
        if (path === flows + '/proposal') {
          recheck(json);
          return { data: review };
        }
        if (path !== flows + '/proposal/develop')
          return new Response(null, { status: 404 });
        return {
          data: (json as { goal?: string }).goal
            ? { ...catalog, status: 'preview', review, changes }
            : { ...catalog, status: 'catalog' },
        };
      }),
    },
  );
  expect(
    reviewedFlowProposal(version.definition, version, definition).changes,
  ).toEqual(changes);
  const optional = {
    ...definition,
    businessCheck: { ...definition.businessCheck!, requireReleaseDate: false },
  };
  expect(
    reviewedFlowProposal(definition, { ...version, definition }, optional)
      .changes,
  ).toEqual({
    checkSettings: { requireReleaseDate: false },
  });
  await user.click(screen.getByRole('button', { name: 'Clarify with model' }));
  await user.click(
    await screen.findByRole('button', { name: 'Confirm model request' }),
  );
  const diff = await screen.findByRole('group', { name: 'Draft changes' });
  expect(within(diff).getByText(settingName)).toBeVisible();
  expect(within(diff).getByText('Before · Optional')).toBeVisible();
  expect(within(diff).getByText('Proposed · Required')).toBeVisible();
  expect(within(diff).getByText(/asks for it before continuing/)).toBeVisible();
  expect(apply).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'Apply checked change to draft' }),
  );
  await waitFor(() =>
    expect(apply).toHaveBeenCalledExactlyOnceWith(definition),
  );
  expect(recheck).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      definition: version.definition,
      expectedRevision: 1,
      changes,
    }),
  );
});

it('associates the release choice with its effect even when the editor does not supply an id', async () => {
  const text = developmentText('en-US'),
    change = vi.fn();
  render(
    <ProjectReviewSetting text={text} required={false} onChange={change} />,
  );
  const toggle = screen.getByRole('checkbox', { name: settingName });
  expect(toggle).toHaveAccessibleDescription(
    text('releaseDateOptionalEffect') + ' ' + text('projectReviewBoundary'),
  );
  await userEvent.setup().click(screen.getByText(settingName));
  expect(change).toHaveBeenCalledWith(true);
});
