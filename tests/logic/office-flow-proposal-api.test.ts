// @vitest-environment node
import { officeSettings } from '../../server/providers/crm/office-b-settings.js';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect } from 'vitest';
import {
  outputDefaults,
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowChanges } from '../../client/pages/settings/office-kompakt-agent.js';
import {
  bindFlowChoices,
  selectFlowChoice,
  transferField,
} from '../../client/pages/settings/office-kompakt-choices.js';
import { mappingOptions } from '../../client/pages/settings/office-mapping-options.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { auditFlowBindings } from '../../server/providers/crm/office-audit-rules.js';
import {
  officeAgentUsesByBinding,
  officeAgentUsesFor,
} from '../../server/providers/crm/office-editor-store-agent-impact.js';
import { receiveOrder } from '../../server/providers/crm/office-modul-transfer.js';
import { changeOfficeState } from '../../server/providers/crm/office-state.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();

const origin = 'http://localhost';
const base = '/systemSettings/officeFlows';
const operation = () => Date.now() + '.' + randomUUID();
const test = createAppTest({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: { env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' } },
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-office-flow-proposal-fixture-secret-at-least-32',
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

test('D2 and A-K4 create and edit an inactive Automation, Workflow and Fachchat through either entry point', async ({
  testApp,
}) => {
  const app = testApp.application;
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const q = testApp.database.query();
  const prefs = app.container.resolve(userPreferencesServiceToken);
  const profileId = randomUUID();
  await prefs.set(
    person.user.id,
    'office.r14.' + profileId + '.1.0.012345abcdef',
    {
      Name: 'Synthetic reviewer',
      Modell: 'Lokal',
      Aktionen: 'lesen, vorschlagen',
      Skills: 'Abgleich',
      Anweisung: 'Nur synthetisch prüfen',
    },
  );
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const propose = (path: string, input: unknown, key = operation()) =>
    person.fetch(base + '/proposal' + path, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': key },
      body: JSON.stringify(input),
    });
  const submitForm = (input: unknown) =>
    person.fetch(base, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': operation() },
      body: JSON.stringify(input),
    });
  const read = async (response: Response) => {
    const body: unknown = await response.json();
    expect({ status: response.status, body }).toMatchObject({ status: 200 });
    return body as { data: unknown };
  };
  const review = async (input: unknown, query = '') =>
    flowProposalResult.parse((await read(await propose(query, input))).data);
  const save = async (input: object, proof: string | null, key = operation()) =>
    flowVersion.parse(
      (
        await read(
          await propose('/save', { ...input, confirm: true, proof }, key),
        )
      ).data,
    );
  const make = (kind: 'automation' | 'workflow' | 'chat') => ({
    name: 'Synthetischer Ablauf ' + kind,
    instructions: 'Beleg prüfen und Ergebnis anzeigen',
    profileId,
    profileName: 'Synthetic profile',
    kind,
    start: kind === 'chat' ? 'dialog' : 'manual',
    event: '',
    goals: ['O1'],
    mapping: [],
    sourceSettings: { ...sourceDefaults, origin: 'Kunde', parts: [] },
    steps: [
      step(
        kind === 'automation' ? 'Regel' : 'Agent',
        'Beleg prüfen',
        kind === 'automation' ? '' : 'Synthetic reviewer',
      ),
      step('Warten', 'Nachweis abwarten'),
      step('Zielaktion', 'Anzeigen'),
    ],
  });
  for (const kind of ['automation', 'workflow', 'chat'] as const) {
    const definition = make(kind);
    const form = { flowId: randomUUID(), expectedRevision: 0, definition };
    const manual = flowVersion.parse((await read(await submitForm(form))).data);
    const draftId = randomUUID();
    const proposal = { ...form, flowId: draftId, changes: null };
    const checked = await review(proposal);
    expect(checked.preview).toMatchObject({ ok: true });
    expect(checked.schema).toMatchObject({
      properties: {
        start: {
          enum: kind === 'chat' ? ['dialog'] : ['manual', 'event', 'both'],
        },
      },
      'x-office-flow': {
        operationId: 'office.flow.create',
        subject: { kind, flowId: draftId, profileId, expectedRevision: 0 },
        steps: definition.steps.map(({ id, type }) => ({ id, type })),
      },
    });
    if (kind !== 'automation') {
      const catalog = officeSettings(checked.schema, proposal);
      const skills = catalog.fields.find(
        (f) => f.key === 'skills' && f.stepId === definition.steps[0].id,
      );
      expect(skills?.options).toEqual(['Abgleich']);
      expect(
        (
          await propose('', {
            ...proposal,
            guided: { context: catalog.context, path: skills!.path },
            changes: {
              steps: [
                {
                  id: definition.steps[0].id,
                  changes: { skills: ['Recherche'] },
                },
              ],
            },
          })
        ).status,
      ).toBe(403);
      const field = 'steps.' + definition.steps[0]!.id + '.agent';
      expect((await review(proposal, '?sourceFor=' + field)).sources).toEqual([
        { id: 'agent:012345abcdef', label: 'Synthetic reviewer' },
      ]);
      expect(
        (await review(proposal, '?sourceFor=steps.' + randomUUID() + '.agent'))
          .sources,
      ).toEqual([]);
    }
    const saved = await save(proposal, checked.proof);
    expect(saved.definition).toEqual(manual.definition);

    const edited = {
      ...definition,
      steps: definition.steps.map((item) =>
        item.type === 'Warten' ? { ...item, days: 8 } : item,
      ),
    };
    const changes = reviewedFlowChanges(definition, edited);
    expect(changes).toEqual({
      steps: [{ id: definition.steps[1]?.id, changes: { days: 8 } }],
    });
    const wanted = { ...proposal, expectedRevision: 1, changes };
    const next = await review(wanted);
    const manualNext = flowVersion.parse(
      (
        await read(
          await submitForm({
            ...form,
            expectedRevision: 1,
            definition: edited,
          }),
        )
      ).data,
    );
    const key = operation();
    const savedNext = await save(wanted, next.proof, key);
    expect(savedNext.definition).toEqual(manualNext.definition);
    expect(await save(wanted, next.proof, key)).toEqual(savedNext);
    expect(
      (await propose('/save', { ...wanted, confirm: true, proof: next.proof }))
        .status,
    ).toBe(409);
    expect(
      (
        await propose('', {
          ...wanted,
          changes: { steps: [{ id: randomUUID(), changes: { days: 8 } }] },
        })
      ).status,
    ).toBe(409);
    expect(
      (await propose('', { ...wanted, changes: { goals: ['O2'] } })).status,
    ).toBe(400);
    const reopened = (await read(await person.fetch(base))).data as unknown[];
    expect(reopened.map((entry) => flowVersion.parse(entry))).toContainEqual(
      expect.objectContaining({
        flowId: draftId,
        revision: 2,
        active: false,
        definition: savedNext.definition,
      }),
    );
  }

  const workflow = make('workflow');
  const bindAgent = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: workflow,
    changes: {
      steps: [
        { id: workflow.steps[0]!.id, changes: { agent: 'agent:012345abcdef' } },
      ],
    },
  };
  const boundAgent = await review(bindAgent);
  expect(boundAgent).toMatchObject({
    preview: { ok: true },
    definition: {
      steps: expect.arrayContaining([
        expect.objectContaining({ agent: 'Synthetic reviewer' }),
      ]),
    },
  });
  expect(
    (
      await propose('', {
        ...bindAgent,
        changes: {
          steps: [
            {
              id: workflow.steps[0]!.id,
              changes: { agent: 'agent:ffffffffffff' },
            },
          ],
        },
      })
    ).status,
  ).toBe(409);
  await prefs.set(
    person.user.id,
    'office.r14.' + profileId + '.1.0.012345abcdef',
    {
      Name: 'Synthetic reviewer renamed',
      Modell: 'Lokal',
      Aktionen: 'lesen, vorschlagen',
      Skills: 'Abgleich',
      Anweisung: 'Nur synthetisch prüfen',
    },
  );
  expect(
    (
      await propose('/save', {
        ...bindAgent,
        confirm: true,
        proof: boundAgent.proof,
      })
    ).status,
  ).toBe(409);
  const renamedAgent = await review(
    bindAgent,
    '?sourceFor=steps.' + workflow.steps[0]!.id + '.agent',
  );
  expect(renamedAgent.sources).toEqual([
    { id: 'agent:012345abcdef', label: 'Synthetic reviewer renamed' },
  ]);
  const savedAgent = await save(bindAgent, renamedAgent.proof);
  expect(savedAgent.definition.steps?.[0]?.agent).toBe(
    'Synthetic reviewer renamed',
  );
  await prefs.set(person.user.id, 'office.r14.' + profileId + '.archive.1.0', {
    '012345abcdef': '1',
  });
  expect(
    (await propose('', { ...bindAgent, flowId: randomUUID() })).status,
  ).toBe(409);
  expect(
    (
      await review(
        { ...bindAgent, flowId: randomUUID(), changes: null },
        '?sourceFor=steps.' + workflow.steps[0]!.id + '.agent',
      )
    ).sources,
  ).toEqual([]);

  const tableId = randomUUID();
  const moreId = randomUUID();
  const hiddenId = randomUUID();
  const foreignTableId = randomUUID();
  const table = (id: string, name: string, read = true) => ({
    id,
    name,
    kind: 'Tabelle',
    fields: [
      { id: randomUUID(), name: 'Beleg', type: 'Text', read, write: false },
    ],
  });
  const original = table(tableId, 'Vorher');
  const model = (tables: unknown[]) => JSON.stringify({ tables, receipts: [] });
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: person.user.id,
      profileId,
      revision: 1,
      model: model([original, table(hiddenId, 'Vorher verborgen', false)]),
    })
    .execute();
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: person.user.id,
      profileId: randomUUID(),
      revision: 1,
      model: model([table(foreignTableId, 'Vorher anderes Profil')]),
    })
    .execute();
  await prefs.set(person.user.id, profileRightsKey(profileId), {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Tabelle lesen',
  });
  const source = make('automation');
  source.sourceSettings.readTables = ['profile:' + tableId];
  const wanted = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: source,
    changes: null,
  };
  const before = await review(wanted);
  expect(before.preview).toMatchObject({ ok: true });
  const found = await review(wanted, '?q=vorher&limit=1');
  expect(found.proof).toBe(before.proof);
  expect(found.sources).toEqual([
    { id: 'profile:' + tableId, label: 'Vorher' },
  ]);
  expect(found.schema).toMatchObject({
    properties: { goals: { items: { enum: ['O1'] } } },
    'x-office-flow': {
      subject: { role: 'Team', profileRevision: 1 },
      choices: { field: 'sourceSettings.readTables', nextOffset: null },
    },
  });
  expect((await review(wanted, '?q=profile:' + hiddenId)).sources).toEqual([]);
  expect(
    (await review(wanted, '?q=profile:' + foreignTableId)).sources,
  ).toEqual([]);
  expect((await propose('?limit=51', wanted)).status).toBe(400);
  for (const id of [hiddenId, foreignTableId]) {
    const invalid = await review({
      ...wanted,
      changes: { sourceSettings: { readTables: ['profile:' + id] } },
    });
    expect(invalid).toMatchObject({ proof: null, preview: { ok: false } });
  }
  expect(before.sources).toContainEqual({
    id: 'profile:' + tableId,
    label: 'Vorher',
  });
  await q
    .updateTable('officeProfileData')
    .set({
      revision: 2,
      model: model([
        { ...original, name: 'Treffer umbenannt' },
        table(moreId, 'Treffer ergänzt'),
      ]),
    })
    .where('profileId', '=', profileId)
    .execute();
  const after = await review(wanted);
  expect(after.sources).toEqual(
    expect.arrayContaining([
      { id: 'profile:' + tableId, label: 'Treffer umbenannt' },
      { id: 'profile:' + moreId, label: 'Treffer ergänzt' },
    ]),
  );
  const firstPage = await review(wanted, '?q=Treffer&limit=1');
  const secondPage = await review(wanted, '?q=Treffer&limit=1&offset=1');
  expect(firstPage.schema['x-office-flow']).toMatchObject({
    choices: { nextOffset: 1 },
  });
  expect(secondPage.schema['x-office-flow']).toMatchObject({
    choices: { nextOffset: null },
  });
  expect([...firstPage.sources, ...secondPage.sources]).toEqual(
    expect.arrayContaining([
      { id: 'profile:' + tableId, label: 'Treffer umbenannt' },
      { id: 'profile:' + moreId, label: 'Treffer ergänzt' },
    ]),
  );
  expect(
    (await propose('/save', { ...wanted, confirm: true, proof: before.proof }))
      .status,
  ).toBe(409);
  expect(
    (await save(wanted, after.proof)).definition.sourceSettings?.readTables,
  ).toEqual(source.sourceSettings.readTables);
  const addedSource = {
    ...source,
    sourceSettings: {
      ...source.sourceSettings,
      readTables: ['profile:' + moreId],
    },
  };
  const usingAdded = {
    ...wanted,
    flowId: randomUUID(),
    definition: addedSource,
  };
  const manualPreview = async () =>
    (
      await read(
        await person.fetch(base + '/preview', {
          method: 'POST',
          headers,
          body: JSON.stringify(addedSource),
        }),
      )
    ).data;
  const validSource = await review(usingAdded);
  expect(validSource.preview).toMatchObject({ ok: true });
  expect(await manualPreview()).toEqual(validSource.preview);
  const usedSourceOperation = operation();
  await save(usingAdded, validSource.proof, usedSourceOperation);
  const savedSource = { ...usingAdded, expectedRevision: 1 };
  const reviewedSource = await review(savedSource);
  await q
    .updateTable('officeProfileData')
    .set({
      revision: 3,
      model: model([{ ...original, name: 'Umbenannt' }]),
    })
    .where('profileId', '=', profileId)
    .execute();
  const removed = await review(savedSource);
  expect(removed).toMatchObject({ preview: { ok: false }, proof: null });
  expect(await manualPreview()).toEqual(removed.preview);
  expect(
    (
      await propose('/save', {
        ...savedSource,
        confirm: true,
        proof: reviewedSource.proof,
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await propose(
        '/save',
        { ...usingAdded, confirm: true, proof: validSource.proof },
        usedSourceOperation,
      )
    ).status,
  ).toBe(403);
  const foreignFlow = randomUUID();
  await q
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      flowId: foreignFlow,
      ownerId: 'other-synthetic-user',
      revision: 1,
      savedAt: new Date().toISOString(),
      definition: JSON.stringify(source),
    })
    .execute();
  expect((await propose('', { ...wanted, flowId: foreignFlow })).status).toBe(
    409,
  );
  expect(
    (await propose('/save', { ...wanted, confirm: false, proof: after.proof }))
      .status,
  ).toBe(400);
  const revoke = { ...wanted, flowId: randomUUID() };
  const approved = await review(revoke);
  await prefs.set(person.user.id, profileRightsKey(profileId), {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': '',
  });
  expect(
    (
      await propose('/save', {
        ...revoke,
        confirm: true,
        proof: approved.proof,
      })
    ).status,
  ).toBe(403);
  expect(await review(revoke)).toMatchObject({
    sources: [],
    proof: null,
    preview: { ok: false },
  });
  expect(
    await q
      .selectFrom('officeFlowVersions')
      .select('flowId')
      .where('flowId', '=', revoke.flowId)
      .execute(),
  ).toEqual([]);
  expect(
    await q.selectFrom('officeFlowStates').select('state').execute(),
  ).toEqual([]);
}, 25_000);

test('D2 manual form refuses foreign identities, discarded references and kind changes without a receipt', async ({
  testApp,
}) => {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const q = testApp.database.query();
  const profileId = randomUUID();
  const flowId = randomUUID();
  const definition = {
    name: 'Local',
    profileName: 'Local',
    profileId,
    kind: 'automation',
    goals: ['O1'],
    start: 'manual',
    event: '',
    mapping: [],
    instructions: 'Check',
  };
  const submit = (id: string, d: object, revision = 0) =>
    person.fetch(base, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': operation(),
      },
      body: JSON.stringify({
        flowId: id,
        definition: d,
        expectedRevision: revision,
      }),
    });
  const foreign = randomUUID();
  await q
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: 'another',
      flowId: foreign,
      revision: 1,
      definition: JSON.stringify(definition),
      savedAt: new Date().toISOString(),
    })
    .execute();
  const otherProfile = randomUUID();
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: 'another',
      profileId: otherProfile,
      revision: 1,
      model: JSON.stringify({ tables: [], receipts: [] }),
    })
    .execute();
  expect((await submit(flowId, definition)).status).toBe(200);
  const snapshot = async () =>
    Promise.all([
      q.selectFrom('mutationReceipts').select('id').orderBy('id').execute(),
      q.selectFrom('officeFlowVersions').select('id').orderBy('id').execute(),
    ]);
  const before = await snapshot();
  expect((await submit(foreign, definition)).status).toBe(409);
  expect(
    (await submit(randomUUID(), { ...definition, profileId: otherProfile }))
      .status,
  ).toBe(403);
  expect(
    (await submit(flowId, { ...definition, kind: 'chat', start: 'dialog' }, 1))
      .status,
  ).toBe(409);
  expect(
    (
      await submit(
        flowId,
        {
          ...definition,
          sourceSettings: {
            ...sourceDefaults,
            origin: 'Kunde',
            parts: [],
            readTables: ['profile:' + randomUUID()],
          },
        },
        1,
      )
    ).status,
  ).toBe(409);
  expect(await snapshot()).toEqual(before);
});

test('rejects a name-only agent missing from the target profile without a draft or receipt', async ({
  testApp,
}) => {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const prefs = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const profileId = randomUUID();
  const flowId = randomUUID();
  const slot = '012345abcdef';
  const reviewer = {
    Name: 'Synthetic profile reviewer',
    Aufgabe: 'Beleg prüfen',
    Modell: 'Lokal',
    Aktionen: 'lesen, vorschlagen',
    Skills: 'Abgleich',
    Anweisung: 'Nur synthetisch prüfen',
  };
  const placeAgent = (id: string) =>
    prefs.set(person.user.id, 'office.r14.' + id + '.1.0.' + slot, reviewer);
  await placeAgent(randomUUID());

  const key = operation();
  const submit = () =>
    person.fetch(base, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify({
        flowId,
        expectedRevision: 0,
        definition: {
          name: 'Fachchat prüfen',
          profileName: 'Synthetic target profile',
          profileId,
          kind: 'chat',
          start: 'dialog',
          agent: reviewer.Name,
          event: '',
          goals: ['O1'],
          mapping: [],
          instructions: 'Beleg prüfen',
        },
      }),
    });
  const denied = await submit();
  expect(denied.status).toBe(400);
  expect(await denied.json()).toMatchObject({
    error: {
      domain: 'crm',
      reason: 'INVALID_INPUT',
      fieldViolations: [{ field: 'agent' }],
    },
  });
  const q = testApp.database.query();
  expect(
    await q
      .selectFrom('officeFlowVersions')
      .select('flowId')
      .where('flowId', '=', flowId)
      .execute(),
  ).toEqual([]);

  await placeAgent(profileId);
  const accepted = await submit();
  expect(accepted.status).toBe(200);
  expect(flowVersion.parse((await accepted.json()).data)).toMatchObject({
    flowId,
    revision: 1,
    definition: { profileId, agent: reviewer.Name, agentSlot: slot },
  });
});

test('D2 O6 shares the reviewed recipient between form and dialog and consumes a handoff once', async ({
  testApp,
}) => {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const db = testApp.database;
  const q = db.query();
  const prefs = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const actor = {
    id: person.user.id,
    capabilities: { 'settings.manage': true },
    decisions: {},
  } as unknown as Actor;
  const profileId = randomUUID();
  const prefix = 'office.r14.' + profileId + '.';
  const original = '012345abcdef';
  const replacement = 'fedcba543210';
  const agent = {
    Name: 'Belegprüfung',
    Modell: 'Lokal',
    Aktionen: 'lesen',
    Skills: 'Abgleich',
    Anweisung: 'Nur synthetisch prüfen',
  };
  await prefs.set(person.user.id, prefix + '1.0.' + original, agent);
  await prefs.set(person.user.id, profileRightsKey(profileId), {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Weitergabe, Freigeben',
  });
  const post = (path: string, input: unknown, key = operation()) =>
    person.fetch(base + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(input),
    });
  const data = async (response: Response) => {
    const body = (await response.json()) as { data: unknown };
    expect({ status: response.status, body }).toMatchObject({ status: 200 });
    return body.data;
  };
  const draft = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: {
      name: 'Synthetische Belegübergabe',
      instructions: 'Beleg prüfen',
      profileId,
      profileName: 'Synthetic profile',
      kind: 'chat' as const,
      start: 'dialog' as const,
      event: '',
      goals: ['O6'],
      mapping: [],
      sourceSettings: { ...sourceDefaults, origin: 'Kunde', parts: [] },
      outputSettings: {
        ...outputDefaults,
        subset: 'Auswahl',
        payload: ['Beleg'],
      },
    },
    changes: null,
  };
  const review = async (input: unknown, query = '') =>
    flowProposalResult.parse(
      await data(await post('/proposal' + query, input)),
    );
  const options = await review(draft, '?sourceFor=outputSettings.transfer');
  const choice = { id: 'agent:' + original, label: agent.Name };
  expect(options.sources).toEqual([choice]);
  expect(options.schema).toMatchObject({
    properties: {
      outputSettings: {
        properties: {
          transfer: {
            'x-reference': { persistedAs: 'outputSettings.transferSlot' },
          },
        },
      },
    },
  });
  const chosen = selectFlowChoice(draft.definition, transferField, choice);
  const { changes: _, ...form } = draft;
  const manual = flowVersion.parse(
    await data(await post('', { ...form, definition: chosen })),
  );
  const dialog = bindFlowChoices({ ...draft, flowId: randomUUID() }, chosen, {
    [transferField]: choice,
  });
  const reviewed = await review(dialog);
  expect(reviewed.preview.ok).toBe(true);
  const save = (input: object, proof: string | null, key?: string) =>
    post('/proposal/save', { ...input, confirm: true, proof }, key);
  const key = operation();
  const submitted = flowVersion.parse(
    await data(await save(dialog, reviewed.proof, key)),
  );
  expect(submitted.definition).toEqual(manual.definition);
  expect(
    flowVersion.parse(await data(await save(dialog, reviewed.proof, key))),
  ).toEqual(submitted);
  expect(submitted.definition.outputSettings).toMatchObject({
    transfer: agent.Name,
    transferSlot: original,
    payload: ['Beleg'],
  });

  const binding = {
    flowId: submitted.flowId,
    profileId,
    revision: 1,
    sequence: 0,
    state: 'active' as const,
    confirm: true as const,
  };
  const active = await changeOfficeState(db, actor, binding);
  const transfer = { ...binding, ...active, agent: agent.Name };
  const handoff = (conversation: string) =>
    db.transaction(({ query }) =>
      receiveOrder(
        query,
        actor,
        profileId,
        transfer,
        [
          {
            orderId: 'order',
            lineId: 'line',
            kind: 'Wunsch',
            value: '01.01.2027',
            location: 'Beleg V1',
          },
        ],
        'stamp',
        conversation,
        1,
      ),
    );
  expect(await handoff('one')).toMatchObject({
    agent: agent.Name,
    complete: 1,
  });
  await expect(handoff('one')).rejects.toMatchObject({ status: 409 });

  const renamed = { ...agent, Name: 'Belegprüfung neu' };
  await prefs.set(person.user.id, prefix + '1.0.' + original, renamed);
  await prefs.set(person.user.id, prefix + '1.0.' + replacement, agent);
  const opened = (await data(await person.fetch(base))) as unknown[];
  const reopened = opened
    .map((row) => flowVersion.parse(row))
    .find((v) => v.flowId === submitted.flowId)!;
  expect(reopened).toMatchObject({
    launchBlocked: true,
    definition: submitted.definition,
  });
  await expect(handoff('after-rename')).rejects.toMatchObject({ status: 403 });
  const next = {
    flowId: reopened.flowId,
    expectedRevision: reopened.revision,
    definition: reopened.definition,
    changes: { name: 'Neu geprüft' },
  };
  const revised = await review(next, '?sourceFor=outputSettings.transfer');
  expect(revised.sources).toEqual([
    { id: 'agent:' + original, label: renamed.Name },
    { id: 'agent:' + replacement, label: agent.Name },
  ]);
  expect(revised.definition.outputSettings).toMatchObject({
    transfer: renamed.Name,
    transferSlot: original,
    payload: ['Beleg'],
  });

  const agents = [
    { slot: original, value: renamed },
    { slot: replacement, value: agent },
  ];
  const audit = await auditFlowBindings(q, actor, revised.definition, []);
  expect(audit.snapshot.selected).toEqual([
    expect.objectContaining({
      key: prefix + '1.0.' + original,
      value: renamed,
    }),
  ]);
  const impact = await officeAgentUsesByBinding(
    q,
    person.user.id,
    profileId,
    agents,
  );
  expect(officeAgentUsesFor(impact, agents[0]!)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        flowId: submitted.flowId,
        revision: 1,
        state: 'active',
      }),
    ]),
  );
  expect(officeAgentUsesFor(impact, agents[1]!)).toEqual([]);

  await prefs.set(person.user.id, prefix + 'archive.1.0', { [original]: '1' });
  expect((await save(next, revised.proof)).status).toBe(409);
  expect((await review(next)).proof).toBeNull();
  expect(
    (
      await post('/proposal', {
        ...next,
        changes: { outputSettings: { transfer: 'agent:ffffffffffff' } },
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await post('/proposal', {
        ...next,
        changes: { outputSettings: { transferSlot: replacement } },
      })
    ).status,
  ).toBe(400);
  const versionRows = await q
    .selectFrom('officeFlowVersions')
    .select('revision')
    .where('flowId', '=', submitted.flowId)
    .execute();
  expect(versionRows).toEqual([{ revision: 1 }]);

  const explicitReplacement = {
    ...next,
    changes: { outputSettings: { transfer: 'agent:' + replacement } },
  };
  const authorized = await review(explicitReplacement);
  expect(authorized.preview.ok).toBe(true);
  await prefs.set(person.user.id, profileRightsKey(profileId), {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Freigeben',
  });
  const denied = await review(
    explicitReplacement,
    '?sourceFor=outputSettings.transfer',
  );
  expect(denied).toMatchObject({ sources: [], proof: null });
  expect((await save(explicitReplacement, authorized.proof)).status).toBe(403);
  await prefs.set(person.user.id, profileRightsKey(profileId), {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Weitergabe, Freigeben',
  });
  const confirmed = await review(explicitReplacement);
  const replaced = flowVersion.parse(
    await data(await save(explicitReplacement, confirmed.proof)),
  );
  expect(replaced).toMatchObject({
    revision: 2,
    definition: {
      name: submitted.definition.name,
      outputSettings: {
        transfer: agent.Name,
        transferSlot: replacement,
        payload: ['Beleg'],
      },
    },
  });
  const history = ((await data(await person.fetch(base))) as unknown[])
    .map((row) => flowVersion.parse(row))
    .filter((entry) => entry.flowId === submitted.flowId);
  expect(history).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        revision: 1,
        definition: submitted.definition,
        launchBlocked: true,
      }),
      expect.objectContaining({
        revision: 2,
        definition: replaced.definition,
        active: false,
      }),
    ]),
  );
  const receipts = await q
    .selectFrom('officeEditorLedger')
    .select('entry')
    .where('kind', '=', 'transfer-received')
    .execute();
  expect(receipts).toHaveLength(1);
  expect(JSON.parse(String(receipts[0]?.entry))).toMatchObject({
    agentSlot: original,
    revision: 1,
  });
});

test('D2 E01-08 O2 shares stable field choices, draft preview and rights with the form', async ({
  testApp,
}) => {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const q = testApp.database.query();
  // The preceding O6 scenario owns an active handoff in this shared test app.
  // Check every state row for changes, including that unrelated handoff.
  const readStates = () =>
    q
      .selectFrom('officeFlowStates')
      .selectAll()
      .orderBy('flowId')
      .orderBy('sequence')
      .execute();
  const statesBefore = await readStates();
  const prefs = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const profileId = randomUUID();
  const tableId = randomUUID();
  const field = (name: string, type = 'Text', write = true) => ({
    id: randomUUID(),
    name,
    type,
    read: true,
    write,
  });
  const first = field('Eingang', 'Text', false);
  const next = field('Neuer Eingang', 'Text', false);
  const target = field('Ziel');
  const incompatible = field('Datum', 'Datum', false);
  const token = (f: typeof first) => 'profile:' + tableId + ':' + f.id;
  const model = (fields: object[], name = 'Testtabelle') =>
    JSON.stringify({
      tables: [{ id: tableId, name, kind: 'Tabelle', fields }],
      receipts: [],
    });
  const grants = (actions: string) =>
    prefs.set(person.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': actions,
    });
  await grants('Tabelle lesen, Tabelle ändern');
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: person.user.id,
      profileId,
      revision: 1,
      model: model([first, target, incompatible]),
    })
    .execute();
  const post = (path: string, input: unknown) =>
    person.fetch(base + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': operation(),
      },
      body: JSON.stringify(input),
    });
  const data = async (response: Response) => {
    expect(response.status).toBe(200);
    return ((await response.json()) as { data: unknown }).data;
  };
  const flow = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: {
      profileId,
      profileName: 'Isolated profile',
      kind: 'automation',
      start: 'manual',
      event: '',
      name: 'Isolated O2 draft',
      instructions: 'Feld prüfen',
      goals: ['O1'],
      mapping: [],
      sourceSettings: {
        ...sourceDefaults,
        origin: 'Tabelle',
        readTables: ['profile:' + tableId],
      },
    },
  };
  const review = async (input: unknown, query = '') =>
    flowProposalResult.parse(
      await data(await post('/proposal' + query, input)),
    );
  const lookupId = randomUUID();
  const lookup = (side: string, search: string) =>
    review(
      { ...flow, flowId: lookupId, changes: null },
      '?sourceFor=mapping.' + side + '&q=' + encodeURIComponent(search),
    );
  const patch = {
    ...flow,
    changes: {
      goals: ['O2'],
      mapping: [{ sourceId: token(first), targetId: token(target) }],
    },
  };
  const search = await lookup('sourceId', 'Eingang');
  expect(search.sources).toEqual([
    { id: token(first), label: 'Testtabelle.Eingang' },
  ]);
  expect((await lookup('targetId', token(first))).sources).toEqual([]);
  expect((await lookup('targetId', token(target))).sources).toEqual([
    { id: token(target), label: 'Testtabelle.Ziel' },
  ]);
  expect(search.schema).toMatchObject({
    properties: {
      mapping: {
        items: {
          properties: {
            sourceId: { 'x-reference': { query: 'mapping.sourceId' } },
          },
        },
      },
    },
  });
  const noSourceTable = await review({
    ...patch,
    definition: {
      ...flow.definition,
      sourceSettings: { ...flow.definition.sourceSettings, readTables: [] },
    },
  });
  expect(noSourceTable).toMatchObject({
    proof: null,
    preview: { ok: false, channels: [] },
  });
  const extraGoal = await review({
    ...patch,
    changes: { ...patch.changes, goals: ['O2', 'O5'] },
  });
  expect(extraGoal).toMatchObject({
    proof: null,
    preview: { ok: false, channels: [] },
  });
  const initial = await review(patch);
  expect(initial.preview).toMatchObject({
    ok: true,
    channels: ['Änderungsvorschlag'],
  });
  expect(initial.proof).toBeTruthy();
  const formId = randomUUID();
  const menu = mappingOptions(
    [],
    [
      {
        id: tableId,
        name: 'Testtabelle',
        kind: 'Tabelle',
        fields: [first, target, incompatible],
      },
    ],
    false,
  );
  let row = { source: '', table: '', field: '' };
  row = { ...row, ...menu.change('source', token(first), row) };
  row = { ...row, ...menu.change('table', 'profile:' + tableId, row) };
  row = { ...row, ...menu.change('field', token(target), row) };
  const formDefinition = { ...flow.definition, goals: ['O2'], mapping: [row] };
  expect(await data(await post('/preview', formDefinition))).toEqual(
    initial.preview,
  );
  const manual = flowVersion.parse(
    await data(
      await post('', {
        flowId: formId,
        expectedRevision: 0,
        definition: formDefinition,
      }),
    ),
  );
  const save = (input: object, proof: string | null) =>
    post('/proposal/save', { ...input, proof, confirm: true });
  const saved = flowVersion.parse(await data(await save(patch, initial.proof)));
  expect(saved.definition).toEqual(manual.definition);
  const listed = ((await data(await person.fetch(base))) as unknown[]).map(
    (item) => flowVersion.parse(item),
  );
  expect(
    listed.find(({ flowId }) => flowId === flow.flowId)?.definition,
  ).toEqual(formDefinition);
  expect(listed.find(({ flowId }) => flowId === formId)?.definition).toEqual(
    saved.definition,
  );
  const edited = {
    ...flow,
    expectedRevision: 1,
    definition: saved.definition,
    changes: {
      mapping: [{ previousTargetId: token(target), sourceId: token(next) }],
    },
  };
  expect((await post('/proposal', edited)).status).toBe(409);
  expect(
    (
      await post('/proposal', {
        ...edited,
        changes: {
          mapping: [
            { previousTargetId: token(target), sourceId: token(incompatible) },
          ],
        },
      })
    ).status,
  ).toBe(409);
  const incompatibleForm = {
    ...formDefinition,
    mapping: [
      {
        ...row,
        source: 'Testtabelle.Datum',
        sourceBinding: {
          table: tableId,
          field: incompatible.id,
          type: 'Datum',
        },
      },
    ],
  };
  expect(
    (
      await post('', {
        flowId: formId,
        expectedRevision: 1,
        definition: incompatibleForm,
      })
    ).status,
  ).toBe(409);
  const wrongField = 'profile:' + randomUUID() + ':' + randomUUID();
  expect(
    (
      await post('/proposal', {
        ...edited,
        changes: {
          mapping: [{ previousTargetId: wrongField, sourceId: token(first) }],
        },
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await post('/proposal', {
        ...edited,
        changes: {
          mapping: [{ sourceId: token(first), targetId: token(target) }],
        },
      })
    ).status,
  ).toBe(409);
  const replaceModel = (fields: object[], revision: number) =>
    q
      .updateTable('officeProfileData')
      .set({ revision, model: model(fields, 'Umbenannt') })
      .where('ownerId', '=', person.user.id)
      .where('profileId', '=', profileId)
      .execute();
  await replaceModel([first, next, target], 2);
  expect((await lookup('sourceId', 'Eingang')).sources).toEqual(
    expect.arrayContaining([
      { id: token(first), label: 'Umbenannt.Eingang' },
      { id: token(next), label: 'Umbenannt.Neuer Eingang' },
    ]),
  );
  const checked = await review(edited);
  expect(checked.definition.mapping).toEqual([
    {
      ...saved.definition.mapping[0],
      source: 'Umbenannt.Neuer Eingang',
      sourceBinding: { table: tableId, field: next.id, type: 'Text' },
    },
  ]);
  await replaceModel([first, { ...next, type: 'Datum' }, target], 3);
  expect((await save(edited, checked.proof)).status).toBe(409);
  await replaceModel([first, target], 4);
  expect((await save(edited, checked.proof)).status).toBe(409);
  expect((await lookup('sourceId', token(next))).sources).toEqual([]);
  await replaceModel([first, next, target], 5);
  const current = await review(edited);
  await grants('Tabelle lesen');
  expect((await lookup('targetId', token(target))).sources).toEqual([]);
  expect([403, 409]).toContain((await save(edited, current.proof)).status);
  await grants('Tabelle lesen, Tabelle ändern');
  const restored = await review(edited);
  const updated = flowVersion.parse(
    await data(await save(edited, restored.proof)),
  );
  const formNext = flowVersion.parse(
    await data(
      await post('', {
        flowId: formId,
        expectedRevision: 1,
        definition: restored.definition,
      }),
    ),
  );
  expect(updated.definition).toEqual(formNext.definition);
  expect(updated.revision).toBe(2);
  expect((await save(edited, restored.proof)).status).toBe(409);
  const profile = await q
    .selectFrom('officeProfileData')
    .select(['revision', 'model'])
    .where('ownerId', '=', person.user.id)
    .where('profileId', '=', profileId)
    .executeTakeFirstOrThrow();
  expect(profile).toMatchObject({
    revision: 5,
    model: model([first, next, target], 'Umbenannt'),
  });
  expect(await readStates()).toEqual(statesBefore);
}, 25_000);
