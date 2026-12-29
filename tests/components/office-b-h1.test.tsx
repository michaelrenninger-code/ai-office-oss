import { useOfficeEditorMode } from '../../client/pages/settings/office-b-editor.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import { OfficeAgentProposal } from '../../client/pages/settings/office-agent-proposal.js';
import { OfficeEditorMode } from '../../client/pages/settings/office-b-dialog.js';
import {
  fresh,
  sourceDefaults,
  step,
  type Kind,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import { Input } from '../../client/components/ui/input.js';

const actorId = 'synthetic-person';
const session = { data: { user: { id: actorId } } };
const renderOffice = (
  component: React.ReactElement,
  fetch: ReturnType<typeof answerApi>,
) =>
  renderWithApp(component, {
    locale: 'de-DE',
    application: {
      namespace: 'crm',
      resources: {
        ...deDE,
        crm: {
          ...deDE.crm,
          regionNames: {
            ...deDE.crm.regionNames,
            DE: 'Deutschland',
            AT: 'Österreich',
          },
        },
      },
    },
    fetch,
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session,
        useSession: { get: () => session, subscribe: () => () => {} },
      }),
  });

function sample(kind: Kind): Version {
  const basis = fresh(kind);
  return {
    ...basis,
    revision: 3,
    definition: {
      ...basis.definition,
      profileId: 'personal',
      profileName: 'Prüfprofil',
      name: 'Synthetischer Entwurf',
      instructions: 'Belege prüfen',
      sourceSettings: {
        ...sourceDefaults,
        origin: 'Tabelle',
        readTables: ['crm:crmCompanies'],
      },
      steps: [step('Regel', 'Belege prüfen'), step('Zielaktion', 'Anzeigen')],
    },
  };
}

function editor(version: Version) {
  return (
    <OfficeFlows
      initial={version}
      profileId={version.definition.profileId}
      profileName={version.definition.profileName}
      openHistory={vi.fn()}
      modules={<></>}
      brand={<></>}
      tools={<></>}
      profile={<></>}
      close={vi.fn()}
    />
  );
}

function fixtureData(path: string, version: Version) {
  if (path === 'systemSettings/officeFlows') return { data: [version] };
  if (path === 'users/me/preferences') return { data: {} };
  return { data: [] };
}

it.each([
  ['D01', 'automation'],
  ['D03', 'workflow'],
  ['D04', 'chat'],
] as const)(
  'H1-%s returns to the edited manual step without committing or losing input',
  async (_id, kind) => {
    const user = userEvent.setup();
    const version = sample(kind);
    const post = vi.fn();
    await renderOffice(
      editor(version),
      answerApi(({ method, path, json }) => {
        if (method === 'POST') post(path, json);
        return fixtureData(path, version);
      }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Schritte', exact: true }),
    );
    const instructions = screen.getByRole('textbox', {
      name: 'Schritte und Anweisungen',
    });
    await user.clear(instructions);
    await user.type(instructions, 'Nur synthetische Belege prüfen');
    await user.click(screen.getByRole('button', { name: 'Automatik' }));
    expect(
      screen.queryByRole('textbox', { name: 'Schritte und Anweisungen' }),
    ).toBeNull();
    expect(screen.getByText('Entwurf · Prüfprofil · V3')).toBeVisible();
    expect(screen.getByText(/ungesicherte Änderungen/u)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Manuell' }));
    expect(
      screen.getByRole('textbox', { name: 'Schritte und Anweisungen' }),
    ).toBe(instructions);
    expect(instructions).toHaveValue('Nur synthetische Belege prüfen');
    await waitFor(() => expect(instructions).toHaveFocus());
    expect(post).not.toHaveBeenCalled();
  },
);

it('H1-D02 preserves agent form input and the unfinished request across mode changes and after discard', async () => {
  const user = userEvent.setup();
  const send = vi.fn();
  const apply = vi.fn();
  const subject = {
    expectedUserId: actorId,
    profileId: 'personal',
    slot: 'synthetic-slot',
    expected: null,
  };
  function Agent() {
    const mode = useOfficeEditorMode(subject.slot);
    const [task, setTask] = useState('Belege prüfen');
    return (
      <>
        <OfficeEditorMode automatic={mode.automatic} show={mode.show} />
        <div
          id='sheet7'
          hidden={mode.automatic}
          onFocusCapture={(event) => mode.remember(event.target)}
        >
          <Input
            aria-label='Aufgabe'
            value={task}
            onChange={(event) => setTask(event.target.value)}
          />
        </div>
        <div hidden={!mode.automatic}>
          <OfficeAgentProposal
            subject={subject}
            value={{ Aufgabe: task }}
            copy={{
              title: 'Entwicklervorschlag',
              request: 'Änderungswunsch',
              preview: 'Vorschau',
              apply: 'Übernehmen',
              before: 'Vorher',
              after: 'Vorschlag',
              unavailable: 'Manuell weiterarbeiten',
              failed: 'Fehler',
              changed: 'Geändert',
              manual: 'Zum Formular',
              field: (name) => name,
            }}
            send={send}
            propose={vi.fn()}
            manual={() => mode.show(false)}
            apply={apply}
          />
        </div>
      </>
    );
  }
  await renderOffice(
    <Agent />,
    answerApi(() => new Response(null, { status: 404 })),
  );
  const task = screen.getByRole('textbox', { name: 'Aufgabe' });
  await user.type(task, ' und ordnen');
  await user.click(screen.getByRole('button', { name: 'Automatik' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Änderungswunsch' }),
    'Aufgabe: Referenzen lesen',
  );
  await user.click(screen.getByRole('button', { name: 'Zum Formular' }));
  await waitFor(() => expect(task).toHaveFocus());
  await user.click(screen.getByRole('button', { name: 'Automatik' }));
  expect(screen.getByRole('textbox', { name: 'Änderungswunsch' })).toHaveValue(
    'Aufgabe: Referenzen lesen',
  );
  await user.click(screen.getByRole('button', { name: 'Vorschlag verwerfen' }));
  await user.click(screen.getByRole('button', { name: 'Manuell' }));
  expect(task).toHaveValue('Belege prüfen und ordnen');
  expect(send).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});

const prompt = 'Welches Länderfeld soll eingeschränkt werden?';
const options = [
  { id: 'company.country', label: 'Firmenland' },
  { id: 'country.billing', label: 'Rechnungsland' },
  { id: 'country.delivery', label: 'Lieferland' },
];
const countryAction = 'Länderfilter vorschlagen: Deutschland und Österreich';
const question = { id: 's1', revision: 3, prompt, options };

it('I-01 sends one keyboard answer containing only the selected ID and keeps a reviewed comparison separate from storage', async () => {
  const user = userEvent.setup();
  const version = sample('automation');
  const posts = vi.fn();
  const answer = Promise.withResolvers<unknown>();
  await renderOffice(
    editor(version),
    answerApi(async ({ method, path, json }) => {
      if (method === 'POST') posts(path, json);
      if (path.endsWith('/proposal/country'))
        return {
          data:
            posts.mock.calls.length === 1
              ? { status: 'question', question }
              : await answer.promise,
        };
      return fixtureData(path, version);
    }),
  );
  await user.click(await screen.findByRole('button', { name: 'Automatik' }));
  await user.click(screen.getByRole('button', { name: countryAction }));
  const questionRegion = await screen.findByRole('region', { name: prompt });
  expect(within(questionRegion).queryByRole('textbox')).toBeNull();
  const billing = within(questionRegion).getByRole('button', {
    name: 'Rechnungsland',
  });
  billing.focus();
  expect(posts).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}{Enter}');
  expect(posts).toHaveBeenCalledTimes(2);
  expect(posts.mock.calls[1]).toEqual([
    'systemSettings/officeFlows/proposal/country',
    {
      flowId: version.flowId,
      profileId: 'personal',
      revision: 3,
      answer: { questionId: 's1', revision: 3, fieldId: 'country.billing' },
    },
  ]);
  await act(async () =>
    answer.resolve({
      status: 'proposal',
      proposal: {
        binding: {
          version: 1,
          actorId,
          mandateId: 'm1',
          profileId: 'personal',
          rightsId: 'r1',
          kind: 'automation',
          definitionId: version.flowId,
          revision: 3,
          dependencyId: 'd1',
        },
        scope: ['country.billing'],
        changes: [
          {
            fieldId: 'country.billing',
            values: ['DE', 'AT'],
            missing: 'exclude',
          },
        ],
      },
    }),
  );
  expect(
    await screen.findByText(
      'Firmen ohne Länderangabe oder mit einem anderen Land werden ausgeschlossen.',
    ),
  ).toBeVisible();
  expect(screen.getByText('Deutschland')).toBeVisible();
  expect(screen.getByText('Österreich')).toBeVisible();
  expect(screen.getByText('Antwort · Rechnungsland · V3')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Länderfilter prüfen' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Vorschlag verwerfen' }));
  expect(screen.queryByText(/Firmen ohne Länderangabe/u)).toBeNull();
  expect(posts).toHaveBeenCalledTimes(2);
});

it('I-01 replaces an expired question without sending an answer for the new question', async () => {
  const user = userEvent.setup();
  const version = sample('workflow');
  const posts = vi.fn();
  await renderOffice(
    editor(version),
    answerApi(({ method, path, json }) => {
      if (method === 'POST') posts(path, json);
      if (path.endsWith('/proposal/country'))
        return {
          data:
            posts.mock.calls.length === 1
              ? { status: 'question', question }
              : {
                  status: 'conflict',
                  question: {
                    ...question,
                    id: 's2',
                    options: [options[0], options[2]],
                  },
                },
        };
      return fixtureData(path, version);
    }),
  );
  await user.click(await screen.findByRole('button', { name: 'Automatik' }));
  await user.click(screen.getByRole('button', { name: countryAction }));
  await user.click(
    await screen.findByRole('button', { name: 'Rechnungsland' }),
  );
  expect(await screen.findByText(/veralteten Fassung/u)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Rechnungsland' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Lieferland' })).toBeEnabled();
  expect(posts).toHaveBeenCalledTimes(2);
});

it('hands the supported company field to the existing filter review with a pinned DE/AT change and no publish', async () => {
  const user = userEvent.setup();
  const version = sample('chat');
  const posts = vi.fn();
  await renderOffice(
    editor(version),
    answerApi(({ method, path, json }) => {
      if (method === 'POST') posts(path, json);
      if (path.endsWith('/filterCountryOptions'))
        return { data: ['DE', 'AT', 'NL'] };
      if (path.endsWith('/filterChange'))
        return new Response(null, { status: 409 });
      if (path.endsWith('/proposal/country'))
        return {
          data: {
            status: 'proposal',
            proposal: {
              binding: {
                version: 1,
                actorId,
                mandateId: 'm1',
                profileId: 'personal',
                rightsId: 'r1',
                kind: 'chat',
                definitionId: version.flowId,
                revision: 3,
                dependencyId: 'd1',
              },
              scope: ['company.country'],
              changes: [
                {
                  fieldId: 'company.country',
                  values: ['DE', 'AT'],
                  missing: 'exclude',
                },
              ],
            },
          },
        };
      return fixtureData(path, version);
    }),
  );
  await user.click(await screen.findByRole('button', { name: 'Automatik' }));
  await user.click(screen.getByRole('button', { name: countryAction }));
  await user.click(
    await screen.findByRole('button', { name: 'Länderfilter prüfen' }),
  );
  expect(posts).toHaveBeenCalledTimes(1);
  const review = screen.getByRole('button', { name: 'Änderung prüfen' });
  await waitFor(() => expect(review).toBeEnabled());
  expect(screen.queryByRole('combobox')).toBeNull();
  await user.click(review);
  expect(posts).toHaveBeenCalledTimes(2);
  expect(posts.mock.calls[1]).toMatchObject([
    'systemSettings/officeFlows/manual/filterChange',
    {
      owner: actorId,
      command: {
        action: 'check',
        flowId: version.flowId,
        profileId: 'personal',
        baseRevision: 3,
        patch: { countrySelection: ['DE', 'AT'] },
      },
    },
  ]);
});

it.each([
  ['companies', 'Firmenprüfung gestalten'],
  ['contacts', 'Kontaktprüfung gestalten'],
])(
  'U06 opens a proposed %s chat without issuing a write or a model request',
  async (subject, title) => {
    const user = userEvent.setup();
    const post = vi.fn();
    const v = sample('chat');
    await renderOffice(
      <OfficeFlows
        workspace
        subject={subject}
        profileId={v.definition.profileId}
        profileName={v.definition.profileName}
        openHistory={vi.fn()}
        modules={<></>}
        brand={<></>}
        tools={<></>}
        profile={<></>}
        close={vi.fn()}
      />,
      answerApi(({ method, path }) => {
        if (method === 'POST') post(path);
        return fixtureData(path, v);
      }),
    );
    expect(await screen.findByText(title)).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Als Fachchat entwerfen' }),
    );
    expect(document.querySelector('#guide-search')).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  },
);
