import '@testing-library/jest-dom/vitest';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ProjectManagement } from '../../client/acquisition-projects/project-management.js';
import {
  emptyProcess,
  emptyProject,
  type Project,
  type ProjectCommand,
  type ProjectPreview,
  type ProjectStep,
} from '../../client/acquisition-projects/project-definition.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import enUS from '../../client/locales/en-US.js';

const alpha = {
  id: 'alpha-profile',
  name: 'Regional acquisition',
  mandate: 'regional',
};
const beta = {
  id: 'beta-profile',
  name: 'Former customers',
  mandate: 'retention',
};
const profiles = [alpha, beta];

function setup(projects: Project[] = []) {
  const commands: (ProjectCommand & { confirmation?: string })[] = [];
  let canManage = true;
  let canDevelop = true;
  let rejectWrite = false;
  let delayed: Promise<ProjectPreview> | undefined;
  let failedConfirmation = false;
  const operationKeys: (string | null)[] = [];
  const close = vi.fn();
  const answer = answerApi(async ({ method, path, query, json }) => {
    if (path === 'workspace/accessRevision') return { data: 'access-1' };
    if (path !== 'workspace/acquisition/projects')
      return new Response(null, { status: 404 });
    if (method === 'GET') {
      return {
        data: {
          canManage,
          canDevelop,
          profiles,
          projects: query?.profileId
            ? projects.filter((item) => item.profileId === query.profileId)
            : [],
          options:
            query?.profileId === beta.id
              ? {
                  contacts: [{ id: 'contact-2', name: 'Mila Example' }],
                  tasks: [{ id: 'task-2', name: 'Review history' }],
                }
              : { companies: [{ id: 'company-1', name: 'Northern Works' }] },
        },
      };
    }
    const input = json as ProjectCommand & { confirmation?: string };
    commands.push(input);
    if (rejectWrite) return new Response(null, { status: 403 });
    const project = projects.find(({ id }) => id === input.projectId);
    const previous = project?.history.find(
      ({ revision }) => revision === input.targetRevision,
    );
    const status =
      input.action === 'rollback'
        ? (previous?.status ?? 'draft')
        : input.action === 'archive'
          ? 'archived'
          : input.action === 'activate'
            ? 'active'
            : 'draft';
    const definition = previous?.definition ?? input.definition;
    if (!input.confirmation) {
      return {
        data: delayed
          ? await delayed
          : {
              token: 'checked-command',
              hits: definition.companies.length
                ? ['Northern Works · selected company']
                : definition.contacts.length
                  ? ['Mila Example · selected contact']
                  : [],
              added: [],
              removed: [],
              conflicts: ['Exclusions take priority'],
              definition,
            },
      };
    }
    if (failedConfirmation) {
      failedConfirmation = false;
      return new Response(null, { status: 503 });
    }
    const next = {
      id: project?.id ?? 'project-' + input.profileId,
      profileId: input.profileId,
      name: definition.name,
      mandate: profiles.find(({ id }) => id === input.profileId)!.mandate,
      revision: (project?.revision ?? 0) + 1,
      status,
      definition,
      history: project
        ? [
            ...project.history,
            {
              revision: project.revision,
              status: project.status,
              definition: project.definition,
            },
          ]
        : [],
    } satisfies Project;
    projects = [...projects.filter(({ id }) => id !== next.id), next];
    return { data: { id: next.id, revision: next.revision } };
  });
  const fetch = (request: Request) => {
    if (request.method === 'POST')
      operationKeys.push(request.headers.get('Idempotency-Key'));
    return answer(request);
  };
  return {
    commands,
    close,
    operationKeys,
    failNextConfirmation: () => {
      failedConfirmation = true;
    },
    deny: () => {
      rejectWrite = true;
    },
    disableDeveloper: () => {
      canDevelop = false;
      canManage = true;
    },
    postponePreview: (response: Promise<ProjectPreview>) => {
      delayed = response;
    },
    render: (
      via: ProjectCommand['via'],
      profileId: string,
      projectId?: string,
    ) =>
      renderWithApp(
        <ProjectManagement
          initialProfile={profileId}
          initialProject={projectId}
          via={via}
          close={close}
        />,
        {
          route: '/settings',
          namespace: 'crm',
          namespaces: { crm: enUS },
          fetch,
          services: (app) => {
            app.container.instance(authenticationClientToken, {
              useSession: {
                get: () => ({ data: { user: { id: 'synthetic-owner' } } }),
                subscribe: () => () => undefined,
              },
            });
          },
        },
      ),
  };
}

async function confirm(
  user: ReturnType<typeof userEvent.setup>,
  action: string,
) {
  await user.click(screen.getByRole('button', { name: action }));
  await screen.findByRole('heading', { name: 'Permitted preview' });
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  await screen.findByText('Project change confirmed.');
}

it('configures a regional project in settings, reopens it, activates it and restores versions on the same ID', async () => {
  const state = setup();
  const user = userEvent.setup();
  const mounted = await state.render('editor', alpha.id);
  await user.click(await screen.findByRole('button', { name: 'New project' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Project name' }),
    'North',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Industry' }),
    'Manufacturing',
  );
  const company = screen.getByRole('combobox', {
    name: 'Individual companies',
  });
  await user.click(company);
  await user.type(company, 'Northern');
  await user.click(
    await screen.findByRole('option', { name: 'Northern Works' }),
  );
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(
    await screen.findByText('Northern Works · selected company'),
  ).toBeVisible();
  expect(screen.getByText('Exclusions take priority')).toBeVisible();
  expect(state.commands).toHaveLength(1);
  expect(state.commands[0]).toMatchObject({
    profileId: alpha.id,
    via: 'editor',
    definition: {
      name: 'North',
      companies: ['company-1'],
      filter: { industry: 'Manufacturing' },
    },
  });
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  await screen.findByText('Project change confirmed.');
  mounted.unmount();

  await state.render('editor', alpha.id, 'project-' + alpha.id);
  expect(
    await screen.findByRole('textbox', { name: 'Project name' }),
  ).toHaveValue('North');
  const name = screen.getByRole('textbox', { name: 'Project name' });
  await user.clear(name);
  await user.type(name, 'Northern region');
  await confirm(user, 'Activate');
  await confirm(user, 'Archive');
  await confirm(user, 'Restore');
  const firstVersion = screen
    .getByText(/Version 1 · North · Draft/)
    .closest('li')!;
  await user.click(
    within(firstVersion).getByRole('button', {
      name: 'Restore previous version',
    }),
  );
  await screen.findByRole('heading', { name: 'Permitted preview' });
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  await screen.findByText('Project change confirmed.');
  expect(screen.getByRole('textbox', { name: 'Project name' })).toHaveValue(
    'North',
  );
  expect(state.commands.at(-1)).toMatchObject({
    projectId: 'project-' + alpha.id,
    action: 'rollback',
    targetRevision: 1,
  });
  expect(state.operationKeys.at(-1)).toMatch(/^\d+\.[a-f0-9-]{36}$/u);
});

it('applies a developer request to a second profile with the same preview and refuses confirmation after access is revoked', async () => {
  const state = setup();
  const user = userEvent.setup();
  const mounted = await state.render('developer', beta.id);
  await user.click(await screen.findByRole('button', { name: 'New project' }));
  const request = screen.getByRole('textbox', {
    name: 'Request for the developer agent',
  });
  await user.type(
    request,
    'Project name: Customer return{Enter}Goal: Inspect contact history{Enter}Contacts: Mila Example{Enter}Tasks: Review history',
  );
  await user.click(
    screen.getByRole('button', { name: 'Apply request to draft' }),
  );
  expect(screen.getByRole('textbox', { name: 'Project name' })).toHaveValue(
    'Customer return',
  );
  expect(screen.getByRole('textbox', { name: 'Goal' })).toHaveValue(
    'Inspect contact history',
  );
  expect(state.commands).toHaveLength(0);
  await confirm(user, 'Save draft');
  expect(state.commands[1]).toMatchObject({
    profileId: beta.id,
    via: 'developer',
    confirmation: 'checked-command',
    definition: {
      contacts: ['contact-2'],
      tasks: ['task-2'],
      goal: 'Inspect contact history',
    },
  });
  mounted.unmount();

  await state.render('developer', beta.id, 'project-' + beta.id);
  expect(
    await screen.findByRole('textbox', { name: 'Project name' }),
  ).toHaveValue('Customer return');
  await user.click(screen.getByRole('button', { name: 'Activate' }));
  expect(
    await screen.findByText('Mila Example · selected contact'),
  ).toBeVisible();
  state.failNextConfirmation();
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'retry confirmation',
  );
  const firstKey = state.operationKeys.at(-1);
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  await screen.findByText('Project change confirmed.');
  expect(state.operationKeys.at(-1)).toEqual(firstKey);
  const draftVersion = screen
    .getByText(/Version 1 · Customer return · Draft/)
    .closest('li')!;
  await user.click(
    within(draftVersion).getByRole('button', {
      name: 'Restore previous version',
    }),
  );
  await screen.findByRole('heading', { name: 'Permitted preview' });
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  await screen.findByText('Project change confirmed.');
  expect(state.commands.at(-1)).toMatchObject({
    via: 'developer',
    action: 'rollback',
    targetRevision: 1,
  });
  await user.click(screen.getByRole('button', { name: 'Activate' }));
  expect(
    await screen.findByText('Mila Example · selected contact'),
  ).toBeVisible();
  state.deny();
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Project management is not available',
  );
  expect(
    screen.queryByText('Mila Example · selected contact'),
  ).not.toBeInTheDocument();
});

it('does not open the editor with settings permission alone or show an invalidated late preview', async () => {
  const state = setup();
  const user = userEvent.setup();
  state.disableDeveloper();
  const first = await state.render('developer', alpha.id);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Project management is not available',
  );
  expect(
    screen.queryByRole('button', { name: 'New project' }),
  ).not.toBeInTheDocument();
  first.unmount();

  await state.render('editor', alpha.id);
  await user.click(await screen.findByRole('button', { name: 'New project' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Project name' }),
    'North',
  );
  const pending = Promise.withResolvers<ProjectPreview>();
  state.postponePreview(pending.promise);
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  await act(async () => {
    withdrawTrialAccess(alpha.id);
    pending.resolve({
      token: 'stale',
      definition: { ...emptyProject(), name: 'North' },
      hits: ['Delayed company data'],
      added: [],
      removed: [],
      conflicts: [],
    });
  });
  expect(screen.queryByText('Delayed company data')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Confirm reviewed change' }),
  ).not.toBeInTheDocument();
});

it('configures supplier knowledge and a source-to-destination capability manually, previews, reopens and rolls it back', async () => {
  const state = setup();
  const user = userEvent.setup();
  const mounted = await state.render('editor', alpha.id);
  await user.click(await screen.findByRole('button', { name: 'New project' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Project name' }),
    'Hydraulics',
  );
  await confirm(user, 'Save draft');

  await user.click(
    screen.getByRole('button', { name: /Offer and target profile/ }),
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Principal' }),
    'Turning supplier',
  );
  await user.click(screen.getByRole('button', { name: /Supplier knowledge/ }));
  await user.click(screen.getByRole('button', { name: 'Add knowledge' }));
  const knowledge = within(
    screen.getByRole('region', { name: 'Knowledge entry' }),
  );
  const knowledgeName = knowledge.getByRole('textbox', { name: 'Name' });
  await user.type(knowledgeName, 'Material sheet');
  await user.type(
    knowledge.getByRole('textbox', { name: 'Evidence or source reference' }),
    'Approved sheet A1',
  );
  await user.type(
    knowledge.getByRole('textbox', { name: 'Verified knowledge' }),
    'Turning within tolerance',
  );
  await user.click(screen.getByRole('button', { name: /^Skills/ }));
  await user.click(screen.getByRole('button', { name: 'Add skill' }));
  const skill = within(screen.getByRole('region', { name: 'Skill' }));
  await user.type(
    skill.getByRole('textbox', { name: 'Name' }),
    'Inspect material',
  );
  await user.type(
    skill.getByRole('textbox', { name: 'Method and review criteria' }),
    'Check: material',
  );
  await user.click(
    screen.getByRole('button', { name: /Executable capabilities/ }),
  );
  await user.click(screen.getByRole('button', { name: 'Add capability' }));
  const step = within(screen.getByRole('region', { name: 'Capability' }));
  await user.type(
    step.getByRole('textbox', { name: 'Name' }),
    'Screen candidate',
  );
  await user.click(step.getByRole('combobox', { name: 'Capability type' }));
  await user.click(await screen.findByRole('option', { name: 'Automation' }));
  await user.click(step.getByRole('combobox', { name: 'Assigned skill' }));
  await user.click(
    await screen.findByRole('option', { name: 'Inspect material' }),
  );
  await user.click(step.getByRole('combobox', { name: 'Trigger' }));
  await user.click(await screen.findByRole('option', { name: 'On review' }));
  await user.click(step.getByRole('switch'));
  await user.click(screen.getByRole('button', { name: 'Activate' }));
  await screen.findByRole('heading', { name: 'Permitted preview' });
  await user.click(
    screen.getByRole('button', { name: 'Reviewed project definition' }),
  );
  await user.click(
    screen.getByRole('button', { name: /Executable capabilities/ }),
  );
  expect(screen.getByRole('combobox', { name: 'Trigger' })).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  await screen.findByText('Project change confirmed.');
  expect(state.commands.at(-1)).toMatchObject({
    via: 'editor',
    action: 'activate',
    definition: {
      process: {
        principal: 'Turning supplier',
        knowledge: [
          { name: 'Material sheet', source: 'Approved sheet A1', active: true },
        ],
        skills: [{ name: 'Inspect material', instruction: 'Check: material' }],
        steps: [
          {
            name: 'Screen candidate',
            kind: 'automation',
            source: 'companies',
            skill: 'Inspect material',
            target: 'assessment',
            trigger: 'onReview',
            active: true,
          },
        ],
      },
    },
  });
  mounted.unmount();

  await state.render('editor', alpha.id, 'project-' + alpha.id);
  await user.click(
    await screen.findByRole('button', { name: /Executable capabilities/ }),
  );
  expect(
    screen.getByRole('combobox', { name: 'Assigned skill' }),
  ).toHaveTextContent('Inspect material');
  await confirm(user, 'Restore previous version');
  await user.click(
    screen.getByRole('button', { name: /Executable capabilities/ }),
  );
  expect(
    screen.queryByRole('region', { name: 'Screen candidate' }),
  ).not.toBeInTheDocument();
});

it('prepares different capabilities in the developer path and suppresses a late write after permission withdrawal', async () => {
  const state = setup();
  const user = userEvent.setup();
  const mounted = await state.render('developer', beta.id);
  await user.click(await screen.findByRole('button', { name: 'New project' }));
  await user.click(
    screen.getByRole('textbox', { name: 'Request for the developer agent' }),
  );
  await user.paste(
    [
      'Project name: PET qualification',
      'Target roles: Packaging engineering',
      'Supplier knowledge: Food-contact sheet | Grade P is documented | Appraisal B3 | 2027-12-31 | Enabled',
      'Skills: Check quality | Check: quality\\nAttribute: PET → Check material | Enabled',
      'Executable capabilities: Qualify sample | Agent | Check quality | Sources | Opportunity proposal | Manual | Enabled',
      'Executable capabilities: Check follow-up | Automation | Check quality | Sources | Task proposal | On review | Enabled | qualify sample',
    ].join('\n'),
  );
  await user.click(
    screen.getByRole('button', { name: 'Apply request to draft' }),
  );
  await confirm(user, 'Activate');
  expect(state.commands.at(-1)).toMatchObject({
    via: 'developer',
    definition: {
      process: {
        roles: 'Packaging engineering',
        knowledge: [{ name: 'Food-contact sheet', validUntil: '2027-12-31' }],
        skills: [
          {
            name: 'Check quality',
            instruction: 'Check: quality\nAttribute: PET → Check material',
          },
        ],
        steps: [
          {
            name: 'Qualify sample',
            kind: 'agent',
            source: 'sources',
            target: 'opportunityProposal',
          },
          {
            name: 'Check follow-up',
            kind: 'automation',
            after: 'Qualify sample',
          },
        ],
      },
    },
  });
  mounted.unmount();

  await state.render('developer', beta.id, 'project-' + beta.id);
  await user.click(
    await screen.findByRole('button', { name: /Executable capabilities/ }),
  );
  expect(
    within(screen.getByRole('region', { name: 'Qualify sample' })).getByRole(
      'combobox',
      { name: 'Result destination field' },
    ),
  ).toHaveTextContent('Opportunity proposal');
  expect(
    within(screen.getByRole('region', { name: 'Check follow-up' })).getByRole(
      'combobox',
      { name: 'After this manual step' },
    ),
  ).toHaveTextContent('Qualify sample');
  await confirm(user, 'Save draft');
  await user.click(
    screen.getByRole('button', { name: 'Restore previous version' }),
  );
  await screen.findByRole('heading', { name: 'Permitted preview' });
  state.deny();
  await user.click(
    screen.getByRole('button', { name: 'Confirm reviewed change' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Project management is not available',
  );
  expect(
    screen.queryByRole('heading', { name: 'Permitted preview' }),
  ).not.toBeInTheDocument();
});

it('rasterizes a logo from either editor, shows the preview, and clears the definition on removal', async () => {
  const closeBitmap = vi.fn();
  const drawing = vi.fn();
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==';
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({
      width: 320,
      height: 160,
      close: closeBitmap,
    })),
  );
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({
      drawImage: drawing,
    } as unknown as CanvasRenderingContext2D);
  const encode = vi
    .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    .mockReturnValue(png);
  try {
    const state = setup();
    const user = userEvent.setup();
    await state.render('developer', beta.id);
    await user.click(
      await screen.findByRole('button', { name: 'New project' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Project name' }),
      'Prototype',
    );
    await user.upload(
      screen.getByLabelText('Project logo', { exact: true }),
      new File(['mock bitmap'], 'supplied.webp', { type: 'image/webp' }),
    );
    expect(
      await screen.findByRole('img', { name: 'Project logo preview' }),
    ).toHaveAttribute('src', png);
    expect(drawing).toHaveBeenCalledWith(expect.anything(), 0, 0, 64, 32);
    expect(encode).toHaveBeenCalledWith('image/png');
    expect(closeBitmap).toHaveBeenCalledTimes(1);
    await confirm(user, 'Save draft');
    expect(state.commands.at(-1)?.definition.logo).toBe(png);
    await user.click(screen.getByRole('button', { name: 'Remove logo' }));
    expect(
      screen.queryByRole('img', { name: 'Project logo preview' }),
    ).not.toBeInTheDocument();
    await confirm(user, 'Save draft');
    expect(state.commands.at(-1)?.definition.logo).toBe('');
  } finally {
    context.mockRestore();
    encode.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each(['editor', 'developer'] as const)(
  'reuses one capability in %s without importing source records or overwriting target configuration',
  async (via) => {
    const sourceStep = {
      name: 'Check applications',
      kind: 'automation',
      skill: 'Contact checks',
      source: 'companies',
      target: 'assessment',
      trigger: 'onReview',
      after: 'Unselected capability',
      active: true,
    } satisfies ProjectStep;
    const source: Project = {
      id: 'template',
      profileId: alpha.id,
      name: 'Regional template',
      mandate: alpha.mandate,
      revision: 1,
      status: 'active',
      history: [],
      definition: {
        ...emptyProject(),
        name: 'Regional template',
        companies: ['company-1'],
        chats: ['unrelated-chat'],
        roles: ['unrelated-role'],
        logo: 'unrelated-image',
        process: {
          ...emptyProcess(),
          principal: 'Original supplier',
          knowledge: [
            {
              name: 'Original knowledge',
              source: 'C2',
              content: 'Facts',
              active: true,
              validUntil: '',
            },
          ],
          skills: [
            {
              name: 'Contact checks',
              instruction: 'Check: application',
              active: true,
            },
          ],
          steps: [
            sourceStep,
            {
              ...sourceStep,
              name: 'Unselected capability',
              kind: 'workflow',
              trigger: 'manual',
              after: undefined,
            },
          ],
        },
      },
    };
    const external = {
      ...source,
      id: 'external',
      profileId: beta.id,
      name: 'Other profile',
    };
    const destination: Project = {
      ...source,
      id: 'destination',
      name: 'Destination',
      status: 'draft',
      definition: {
        ...emptyProject(),
        name: 'Destination',
        process: {
          ...emptyProcess(),
          skills: [
            {
              name: 'Contact checks',
              instruction: 'Own instruction',
              active: true,
            },
          ],
          steps: [{ ...sourceStep, source: 'contacts' }],
        },
      },
    };
    const state = setup([source, external, destination]);
    const user = userEvent.setup();
    await state.render(via, alpha.id, destination.id);
    await user.click(
      await screen.findByRole('button', { name: /Executable capabilities/ }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Reuse capability from project' }),
    );
    await user.click(screen.getByRole('combobox', { name: 'Source project' }));
    expect(
      screen.queryByRole('option', { name: 'Other profile' }),
    ).not.toBeInTheDocument();
    await user.click(
      await screen.findByRole('option', { name: 'Regional template' }),
    );
    await user.click(
      screen.getByRole('combobox', { name: 'Capability to reuse' }),
    );
    await user.click(
      await screen.findByRole('option', { name: 'Check applications' }),
    );
    expect(
      screen.getByRole('button', { name: 'Copy to draft' }),
    ).toBeDisabled();
    const stepName = screen.getByRole('textbox', {
      name: 'Name of reused capability',
    });
    const skillName = screen.getByRole('textbox', {
      name: 'Name of reused skill',
    });
    await user.clear(stepName);
    await user.type(stepName, 'Application review');
    await user.clear(skillName);
    await user.type(skillName, 'Application check');
    await user.click(screen.getByRole('button', { name: 'Copy to draft' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Capability and skill were copied',
    );
    expect(
      within(
        screen.getByRole('region', { name: 'Application review' }),
      ).getByRole('switch'),
    ).not.toBeChecked();
    await confirm(user, 'Save draft');
    expect(state.commands.at(-1)).toMatchObject({
      via,
      projectId: destination.id,
      definition: {
        ...emptyProject(),
        name: 'Destination',
        process: {
          ...emptyProcess(),
          skills: [
            {
              name: 'Contact checks',
              instruction: 'Own instruction',
              active: true,
            },
            {
              name: 'Application check',
              instruction: 'Check: application',
              active: false,
            },
          ],
          steps: [
            { ...sourceStep, source: 'contacts' },
            {
              kind: 'automation',
              source: 'companies',
              target: 'assessment',
              trigger: 'onReview',
              name: 'Application review',
              skill: 'Application check',
              active: false,
            },
          ],
        },
      },
    });
    expect(state.commands.at(-1)?.definition.logo).toBeUndefined();
    expect(
      state.commands.at(-1)?.definition.process?.steps.at(-1)?.after,
    ).toBeUndefined();
  },
);
