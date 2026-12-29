// @vitest-environment node
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { register } from 'tsx/esm/api';
import { expect } from 'vitest';
import type { z } from 'zod';
import {
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import { OfficeSource } from '../../client/pages/settings/office-source.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import {
  fieldVisible,
  readableChain,
} from '../../server/providers/crm/office-modul-fields.js';
import {
  profileChange,
  profileView,
} from '../../server/providers/crm/office-profile.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();

const origin = 'http://localhost';
const flows = '/systemSettings/officeFlows';
const profile = '/systemSettings/officeProfile';
const proposal = flows + '/proposal';
const test = createAppTest({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: { env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' } },
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-office-ak4-fixture-secret-at-least-32',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    ai: { llmServices: {} },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: '127.0.0.1',
          port: 1,
          secure: true,
          auth: { user: 'unused@example.test', pass: 'unused' },
          from: 'unused@example.test',
        },
      },
    },
  },
});

function table(name: string) {
  return {
    id: randomUUID(),
    kind: 'Eigene Tabelle',
    name,
    fields: [
      {
        id: randomUUID(),
        name: 'Beleg',
        type: 'Text',
        read: true,
        write: false,
      },
    ],
  };
}

test('A-K4 edits the shared readTables source and recovers the draft without a model', async ({
  testApp,
}) => {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const post = (path: string, input: unknown) =>
    person.fetch(path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(input),
    });
  const read = async (response: Response) => {
    const body = await response.json();
    expect({ status: response.status, body }).toMatchObject({ status: 200 });
    return body.data as unknown;
  };

  const profileId = randomUUID();
  await testApp.application.container
    .resolve(userPreferencesServiceToken)
    .set(person.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Tabelle lesen',
    });
  expect(await read(await person.fetch('/workspace'))).toMatchObject({
    assistant: false,
  });

  const original = table('A-K4 Quelle');
  const added = table('A-K4 Ergänzung');
  const originalRef = 'profile:' + original.id;
  const addedRef = 'profile:' + added.id;
  const updateSource = async (
    revision: number,
    change: z.infer<typeof profileChange>['change'],
  ) => {
    const result = profileView.parse(
      await read(await post(profile, { profileId, revision, change })),
    );
    expect(result.revision).toBe(revision + 1);
    return result;
  };

  const initial = flowDefinition.parse({
    name: 'A-K4 Leseentwurf',
    instructions: 'Beleg prüfen und Ergebnis anzeigen',
    profileId,
    profileName: 'A-K4 Testprofil',
    kind: 'automation',
    start: 'manual',
    event: '',
    goals: ['O1'],
    mapping: [],
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Kunde',
      readTables: [originalRef],
    },
    steps: [step('Regel', 'Beleg prüfen'), step('Zielaktion', 'Anzeigen')],
  });
  const saveForm = async (
    flowId: string,
    expectedRevision: number,
    definition: typeof initial,
  ) =>
    flowVersion.parse(
      await read(await post(flows, { flowId, expectedRevision, definition })),
    );

  const flowId = randomUUID();
  await updateSource(0, { action: 'schema', tables: [original] });
  const draft = await saveForm(flowId, 0, initial);

  const withAdded = {
    ...draft.definition,
    sourceSettings: {
      ...initial.sourceSettings!,
      readTables: [originalRef, addedRef],
    },
  };
  const proposalInput = reviewedFlowProposal(
    draft.definition,
    draft,
    withAdded,
  );
  expect(proposalInput.changes).toEqual({
    sourceSettings: { readTables: [originalRef, addedRef] },
  });

  const review = async (input = proposalInput) =>
    flowProposalResult.parse(
      await read(await post(proposal + '?q=A-K4', input)),
    );
  const manualChoices = async () => {
    const data = profileView.parse(
      await read(await person.fetch(profile + '?profileId=' + profileId)),
    );
    const custom = data.model.tables
      .filter((entry) => readableChain(entry, data.model.tables, data.role))
      .map((entry) => ({
        ...entry,
        fields: entry.fields.filter((field) => fieldVisible(field, data.role)),
      }));
    const html = renderToStaticMarkup(
      createElement(OfficeSource, {
        d: draft.definition,
        patch: () => undefined,
        tables: [],
        custom,
      }),
    );
    return Object.fromEntries(
      Array.from(
        html.matchAll(/data-v="readTables\|([^"]+)"[^>]*>([^<]+)<\/button>/g),
        ([, id, label]) => [id, label],
      ),
    );
  };

  const renamed = 'A-K4 Umbenannt';
  expect(await manualChoices()).toEqual({ [originalRef]: original.name });
  expect((await review({ ...proposalInput, changes: null })).sources).toEqual([
    { id: originalRef, label: original.name },
  ]);

  const renamedProfile = await updateSource(1, {
    action: 'reviseTable',
    table: original.id,
    name: renamed,
    restricted: '',
  });
  expect(await manualChoices()).toEqual({ [originalRef]: renamed });
  expect((await review({ ...proposalInput, changes: null })).sources).toEqual([
    { id: originalRef, label: renamed },
  ]);

  await updateSource(2, {
    action: 'schema',
    tables: [...renamedProfile.model.tables, added],
  });
  expect(await manualChoices()).toEqual({
    [originalRef]: renamed,
    [addedRef]: added.name,
  });
  const proposed = await review();
  expect(proposed.sources).toEqual(
    expect.arrayContaining([
      { id: originalRef, label: renamed },
      { id: addedRef, label: added.name },
    ]),
  );
  expect(proposed).toMatchObject({
    proof: expect.any(String),
    preview: { ok: true },
  });
  expect(await read(await post(flows + '/preview', withAdded))).toEqual(
    proposed.preview,
  );

  await updateSource(3, {
    action: 'reviseTable',
    table: added.id,
    name: added.name,
    restricted: 'Eigentümer',
  });
  expect(await manualChoices()).toEqual({ [originalRef]: renamed });
  const restricted = await review();
  expect(restricted).toMatchObject({
    sources: [{ id: originalRef, label: renamed }],
    proof: null,
    preview: { ok: false },
  });
  expect(await read(await post(flows + '/preview', withAdded))).toEqual(
    restricted.preview,
  );

  const versions = async () =>
    flowVersion
      .array()
      .parse(await read(await person.fetch(flows)))
      .filter((entry) => entry.flowId === flowId);
  expect(
    (
      await post(proposal + '/save', {
        ...proposalInput,
        proof: proposed.proof,
        confirm: true,
      })
    ).status,
  ).toBe(409);
  expect(
    (await post(flows, { flowId, expectedRevision: 1, definition: withAdded }))
      .status,
  ).toBe(409);
  expect((await versions()).map(({ revision }) => revision)).toEqual([1]);

  const recovered = {
    ...draft.definition,
    instructions: 'Beleg manuell prüfen',
  };
  expect(await read(await post(flows + '/preview', recovered))).toMatchObject({
    ok: true,
  });
  const saved = await saveForm(flowId, draft.revision, recovered);
  expect(saved).toMatchObject({
    revision: 2,
    definition: {
      instructions: recovered.instructions,
      goals: ['O1'],
      sourceSettings: { readTables: [originalRef] },
    },
  });
  const reopened = (await versions()).find(({ revision }) => revision === 2);
  expect(reopened).toMatchObject({ flowId, revision: 2, active: false });
  expect(reopened?.definition).toEqual(saved.definition);
  expect(
    await testApp.database
      .query()
      .selectFrom('officeFlowStates')
      .select('state')
      .where('flowId', '=', flowId)
      .execute(),
  ).toEqual([]);
}, 25_000);
