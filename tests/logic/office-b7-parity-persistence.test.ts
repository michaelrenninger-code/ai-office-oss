// @vitest-environment node
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { createAppTest, type TestApp } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect } from 'vitest';
import { z } from 'zod';
import type { Profile } from '../../client/c-contract.js';
import {
  saveInput,
  profilePatch,
} from '../../server/providers/crm/c-profile.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
import {
  outputDefaults,
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import { mappingOptions } from '../../client/pages/settings/office-mapping-options.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  auditDefinition,
  auditMappingBindings,
} from '../../server/providers/crm/office-audit.js';
import {
  officeSettings,
  settingChange,
} from '../../server/providers/crm/office-b-settings.js';
import {
  auditSettingsScope,
  flowProposalResult,
} from '../../server/providers/crm/office-flow-proposal.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import {
  profileModel,
  profileTables,
} from '../../server/providers/crm/office-profile.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
const origin = 'http://localhost';
const officeFlows = '/systemSettings/officeFlows';
const test = createAppTest({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: { env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' } },
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-b7-office-parity-fixture-with-no-external-access',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    ai: { llmServices: {} },
  },
});

const operation = () => Date.now() + '.' + randomUUID();
async function isolatedOffice(testApp: TestApp) {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const q = testApp.database.query();
  const send = (path: string, value: unknown, key = operation()) =>
    person.fetch(path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(value),
    });
  const post = (path: string, value: unknown, key?: string) =>
    send(officeFlows + path, value, key);
  async function data(response: Promise<Response>) {
    const result = await response;
    const body = await result.json();
    expect({ status: result.status, body }).toMatchObject({ status: 200 });
    return body.data as unknown;
  }
  const auditActor = {
    id: person.user.id,
    capabilities: { 'settings.manage': true },
    decisions: {},
  } as unknown as Actor;
  return {
    person,
    post,
    send,
    data,
    q,
    auditActor,
    prefs: testApp.application.container.resolve(userPreferencesServiceToken),
    manual: async (value: object) =>
      flowVersion.parse(await data(post('', value))),
    review: async (value: object, query = '') =>
      flowProposalResult.parse(await data(post('/proposal' + query, value))),
    save: async (value: object, proof: string | null, key?: string) =>
      flowVersion.parse(
        await data(
          post('/proposal/save', { ...value, proof, confirm: true }, key),
        ),
      ),
    reopen: async () =>
      flowVersion.array().parse(await data(person.fetch(officeFlows))),
  };
}

function baseFlow(profileId: string = randomUUID()) {
  return flowDefinition.parse({
    name: 'Paritätsprobe',
    profileId,
    profileName: 'Prüfmandat',
    kind: 'automation',
    start: 'manual',
    event: '',
    mapping: [],
    goals: ['O1'],
    instructions: 'Wert mit Beleg anzeigen',
  });
}

test('B7-P01 bewahrt Reihenfolge, Geschwister und Feldzuordnungen beim bestätigten kombinierten Strukturpatch', async ({
  testApp,
}) => {
  const office = await isolatedOffice(testApp);
  const profileId = randomUUID();
  const source = {
    id: randomUUID(),
    name: 'Gelesener Beleg',
    type: 'Text',
    read: true,
    write: false,
  };
  const newColumn = (name: string) => ({
    id: randomUUID(),
    name,
    type: 'Text',
    read: true,
    write: true,
  });
  const kept = newColumn('Bleibendes Ziel');
  const dropped = newColumn('Entfallendes Ziel');
  const table = {
    id: randomUUID(),
    name: 'Synthetische Ablage',
    kind: 'Tabelle',
    fields: [source, kept, dropped],
  };
  const model = profileModel.parse({ tables: [table], receipts: [] });
  await office.q
    .insertInto('officeProfileData')
    .values({
      ownerId: office.person.user.id,
      profileId,
      revision: 1,
      model: JSON.stringify(model),
    })
    .execute();
  const rights = 'Tabelle lesen, Tabelle ändern';
  await office.prefs.set(office.person.user.id, profileRightsKey(profileId), {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': rights,
  });
  const reference = ({ id }: { id: string }) =>
    'profile:' + table.id + ':' + id;
  const menu = mappingOptions([], model.tables, false);
  function mapTo(target: typeof kept) {
    const initial = { source: '', table: table.name, field: '' };
    const row = {
      ...initial,
      ...menu.change('source', reference(source), initial),
    };
    return { ...row, ...menu.change('field', reference(target), row) };
  }
  const first = step('Regel', 'Erster Prüfschritt');
  const wait = step('Warten', 'Nachweis abwarten');
  const obsolete = step('Regel', 'Entfallender Schritt');
  const end = step('Zielaktion', 'Anzeigen');
  const definition = flowDefinition.parse({
    ...baseFlow(profileId),
    goals: ['O2'],
    steps: [first, wait, obsolete, end],
    mapping: [mapTo(kept), mapTo(dropped)],
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Tabelle',
      parts: [],
      readTables: ['profile:' + table.id],
    },
  });
  const guidedId = randomUUID();
  const manualId = randomUUID();
  const [basis, manualBasis] = await Promise.all([
    office.manual({ flowId: guidedId, expectedRevision: 0, definition }),
    office.manual({ flowId: manualId, expectedRevision: 0, definition }),
  ]);
  const wanted = {
    ...basis.definition,
    steps: [wait, first, end],
    mapping: [mapTo(kept)],
  };
  const projected = reviewedFlowProposal(basis.definition, basis, wanted, menu);
  const changes = {
    moveSteps: [{ id: wait.id, beforeId: first.id }],
    removeSteps: [obsolete.id],
    removeMappings: [reference(dropped)],
  };
  expect(projected.changes).toEqual(changes);
  const request = {
    flowId: guidedId,
    expectedRevision: 1,
    definition: basis.definition,
    changes,
  };
  const checked = await office.review(request);
  expect(checked.preview).toMatchObject({ ok: true });
  expect(checked.definition).toEqual(wanted);
  const saved = await office.save(request, checked.proof);
  const formSaved = await office.manual({
    flowId: manualId,
    expectedRevision: manualBasis.revision,
    definition: wanted,
  });
  expect(saved.definition).toEqual(formSaved.definition);
  expect(saved.revision).toBe(2);
  expect(saved.active).not.toBe(true);
  const readBack = (await office.reopen()).find(
    ({ flowId, revision }) => flowId === guidedId && revision === 2,
  );
  expect(readBack?.definition).toEqual(wanted);
  const tables = profileTables(model, profileId, 'Team');
  expect(auditMappingBindings(saved.definition, tables)).toEqual([
    {
      source: { table: 'profile:' + table.id, field: source.id, type: 'Text' },
      target: { table: 'profile:' + table.id, field: kept.id, type: 'Text' },
    },
  ]);
  const targetChanged = profileModel.parse({
    tables: [
      {
        ...table,
        fields: [source, { ...kept, type: 'Datum' }, dropped],
      },
    ],
    receipts: [],
  });
  expect(
    auditDefinition(
      saved.definition,
      profileTables(targetChanged, profileId, 'Team'),
    ),
  ).toContainEqual({ code: 'unknownTarget', field: 'table0' });
  expect(
    (
      await office.post('/proposal/save', {
        ...request,
        proof: checked.proof,
        confirm: true,
      })
    ).status,
  ).toBe(409);
  const invalid = {
    ...request,
    expectedRevision: 2,
    definition: saved.definition,
    changes: { removeMappings: [reference(kept)] },
  };
  expect((await office.post('/proposal', invalid)).status).toBe(400);
}, 30_000);

test('B7-P02 bindet Schrittrolle, Skill, Modell und Auftrag an die gespeicherte ID und stoppt Revisionen nach Entzug', async ({
  testApp,
}) => {
  const office = await isolatedOffice(testApp);
  const profileId = randomUUID();
  const slot = '012345abcdef';
  const profile = 'office.r14.' + profileId + '.';
  const agent = {
    Name: 'Synthetische Prüferin',
    Modell: 'Lokal',
    Skills: 'Abgleich',
    Aktionen: 'lesen, vorschlagen',
    Anweisung: 'Nur freigegebene Belege prüfen',
  };
  const setAgent = (value: object) =>
    office.prefs.set(office.person.user.id, profile + '1.0.' + slot, value);
  await setAgent(agent);
  const specialist = {
    ...step('Agent', 'Rechnung abgleichen', agent.Name),
    agentSlot: slot,
    skills: ['Abgleich'],
    action: 'Lesen',
    model: 'Lokal',
  };
  const definition = flowDefinition.parse({
    ...baseFlow(profileId),
    kind: 'workflow',
    steps: [specialist, step('Zielaktion', 'Anzeigen')],
  });
  const flowId = randomUUID();
  const saved = await office.manual({
    flowId,
    expectedRevision: 0,
    definition,
  });
  const subject = {
    flowId,
    expectedRevision: saved.revision,
    definition: saved.definition,
    changes: null,
  };
  const lookup = '?sourceFor=steps.' + specialist.id + '.agent';
  const listed = await office.review(subject, lookup);
  expect(listed.sources).toEqual([{ id: 'agent:' + slot, label: agent.Name }]);
  const initialCatalog = officeSettings(listed.schema, subject);
  const modelField = initialCatalog.fields.find(
    ({ path }) => path === 'steps.' + specialist.id + '.model',
  );
  expect(modelField).toBeDefined();
  const invalid = {
    ...subject,
    guided: { path: modelField!.path, context: initialCatalog.context },
    changes: settingChange(modelField!, 'Analyse'),
  };
  const bad = await office.review(invalid);
  expect(bad.preview.ok).toBe(false);
  expect(bad.proof).toBeNull();
  const renamed = 'Prüferin · umbenannt';
  await setAgent({ ...agent, Name: renamed });
  const afterRename = await office.review(subject, lookup);
  expect(afterRename.sources).toEqual([
    { id: 'agent:' + slot, label: renamed },
  ]);
  expect(afterRename.definition.steps?.[0]).toMatchObject({
    id: specialist.id,
    agentSlot: slot,
    agent: renamed,
  });
  const audit = await auditSettingsScope(
    office.q,
    office.auditActor,
    flowId,
    saved.revision,
    saved.definition,
    [],
  );
  expect(audit.stepSkills).toEqual(afterRename.schema['x-step-skills']);
  const catalog = officeSettings(afterRename.schema, subject);
  const field = catalog.fields.find(
    ({ path }) => path === 'steps.' + specialist.id + '.instruction',
  );
  expect(field).toBeDefined();
  const wanted = {
    ...subject,
    guided: { path: field!.path, context: catalog.context },
    changes: settingChange(field!, 'Revidierten Beleg mit Wert abgleichen'),
  };
  const checked = await office.review(wanted);
  expect(checked.proof).toMatch(/^[a-f0-9]{64}$/u);
  await setAgent({ ...agent, Name: renamed, Skills: 'Extraktion' });
  expect(
    (
      await office.post('/proposal/save', {
        ...wanted,
        proof: checked.proof,
        confirm: true,
      })
    ).status,
  ).toBe(409);
  const latest = (await office.reopen()).filter((row) => row.flowId === flowId);
  expect(latest.map(({ revision }) => revision)).toEqual([1]);
  expect(latest[0].definition.steps?.[0]).toMatchObject({
    id: specialist.id,
    instruction: specialist.instruction,
  });
}, 30_000);

test('B7-P03 prüft die typisierten Zeitplandaten über Formular, Vorschau, Speicherung und Lebenszyklusgrenzen', async ({
  testApp,
}) => {
  const office = await isolatedOffice(testApp);
  const definition = baseFlow();
  const timer = {
    event: 'Zeitplan',
    tenantId: 'test-mandat',
    owner: 'test-actor',
    date: '2031-02-11',
    zone: 'Europe/Berlin',
    dst: 'Verschieben',
  } as const;
  const changes = {
    start: 'event',
    event: 'Zeitplan',
    sourceSettings: { trigger: timer, time: '07:15', repeat: 'Werktags' },
    outputSettings: { format: 'Bericht', review: 'Zusammen' },
  } as const;
  const form = flowDefinition.parse({
    ...definition,
    start: changes.start,
    event: changes.event,
    sourceSettings: { ...sourceDefaults, ...changes.sourceSettings },
    outputSettings: { ...outputDefaults, ...changes.outputSettings },
  });
  const flowId = randomUUID();
  const draft = { flowId, expectedRevision: 0, definition, changes };
  const manual = await office.manual({
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: form,
  });
  const reviewed = await office.review(draft);
  expect(reviewed.definition).toEqual(manual.definition);
  expect(reviewed.proof).toMatch(/^[a-f0-9]{64}$/u);
  const key = operation();
  const accepted = await office.save(draft, reviewed.proof, key);
  expect(await office.save(draft, reviewed.proof, key)).toEqual(accepted);
  expect(accepted.definition.sourceSettings?.trigger).toEqual(timer);
  for (const patch of [
    { ...changes, event: 'CRM-Änderung' },
    {
      ...changes,
      sourceSettings: {
        ...changes.sourceSettings,
        trigger: { ...timer, zone: 'Unknown/Zone' },
      },
    },
    {
      ...changes,
      sourceSettings: {
        ...changes.sourceSettings,
        trigger: { ...timer, owner: undefined },
      },
    },
  ]) {
    expect(
      (
        await office.post('/proposal', {
          ...draft,
          flowId: randomUUID(),
          changes: patch,
        })
      ).status,
    ).toBe(400);
  }
  const state = {
    flowId,
    profileId: definition.profileId,
    revision: 1,
    sequence: 0,
    confirm: true,
  };
  expect(
    (await office.post('/state', { ...state, state: 'active' })).status,
  ).toBe(400);
  expect(
    (
      await office.post('/state', {
        ...state,
        state: 'paused',
        proofId: randomUUID(),
      })
    ).status,
  ).toBe(400);
  const versions = (await office.reopen()).filter(
    (version) => version.flowId === flowId,
  );
  expect(versions).toHaveLength(1);
  expect(versions[0].definition).toEqual(manual.definition);
  expect(versions[0].active).not.toBe(true);
  expect(
    await office.q
      .selectFrom('officeFlowStates')
      .select('state')
      .where('flowId', '=', flowId)
      .execute(),
  ).toEqual([]);
}, 30_000);

test('B7-P06 übernimmt das bestätigte Arbeitsprofil mit seinen stabilen Mandats- und Rollen-IDs in die Ablaufprüfung', async ({
  testApp,
}) => {
  const office = await isolatedOffice(testApp);
  await provisionSyntheticSeller(office.person);
  const scope = randomUUID().replaceAll('-', '').repeat(2);
  await office.q
    .insertInto('officeAcqMandates')
    .values({
      ownerId: office.person.user.id,
      id: scope,
      slug: 'b7-profile-scope',
      label: 'Synthetisches Prüfmandat',
      programIndustries: '[]',
    })
    .execute();
  const desk = (input: object) => office.send('/workspace/profileDesk', input);
  const descriptors = await office.data(desk({ action: 'definition' }));
  expect(descriptors).toEqual({
    version: 1,
    schema: z.toJSONSchema(saveInput, { io: 'input' }),
    patchSchema: z.toJSONSchema(
      saveInput.omit({ origin: true }).extend({ profile: profilePatch }),
      { io: 'input' },
    ),
    options: expect.arrayContaining([scope]),
  });
  const role = randomUUID();
  const field = randomUUID();
  const profile = {
    id: '',
    revision: 0,
    name: 'Synthetische Vertretung',
    subtitle: 'Ausschließlich zur Prüfung',
    scope,
    icon: 'neutral',
    color: 'copper',
    motif: 2,
    draft: false,
    labels: [
      {
        id: role,
        name: 'Prüfrolle',
        kind: 'role',
        color: 'sand',
        icon: 'user',
        active: true,
        related: [field],
      },
      {
        id: field,
        name: 'Belegreferenz',
        kind: 'field',
        color: 'sand',
        icon: 'file',
        active: true,
        related: [],
      },
    ],
    companies: [],
    contacts: [],
    accounts: [],
    tasks: [],
    domains: ['synthetic.example'],
    excluded: ['private@synthetic.example'],
  } satisfies Profile;
  const invalid = { ...profile, scope: undefined };
  expect(
    (await desk({ action: 'draftPreview', profile: invalid })).status,
  ).toBe(400);
  expect((await desk({ action: 'save', profile: invalid })).status).toBe(400);
  const proposed = saveInput.shape.profile.parse(
    await office.data(desk({ action: 'draftPreview', profile })),
  );
  expect(proposed).toEqual(profile);
  expect(
    await office.q.selectFrom('officeProfileBindings').select('id').execute(),
  ).toEqual([]);
  const saved = saveInput.shape.profile.parse(
    await office.data(desk({ action: 'save', profile: proposed })),
  );
  expect(saved).toEqual({ ...proposed, id: expect.any(String), revision: 1 });
  expect(await office.data(desk({ action: 'catalog' }))).toMatchObject({
    profiles: [saved],
  });
  const flow = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: { ...baseFlow(saved.id), profileName: saved.name },
    changes: null,
  };
  const accepted = await office.review(flow);
  expect(accepted.preview.ok).toBe(true);
  expect(accepted.schema['x-office-flow']).toMatchObject({
    subject: { profileId: saved.id },
  });
  const savedFlow = await office.save(flow, accepted.proof);
  expect(savedFlow.definition.profileId).toBe(saved.id);
  const rebound = {
    ...flow,
    expectedRevision: 1,
    definition: { ...savedFlow.definition, profileId: randomUUID() },
  };
  expect(
    (
      await office.post('', {
        flowId: rebound.flowId,
        expectedRevision: rebound.expectedRevision,
        definition: rebound.definition,
      })
    ).status,
  ).toBe(409);
  expect((await office.post('/proposal', rebound)).status).toBe(409);
  const reopened = (await office.reopen()).find(
    ({ flowId }) => flowId === flow.flowId,
  );
  expect(reopened).toMatchObject({
    revision: 1,
    definition: { profileId: saved.id },
  });
  expect(reopened?.active).not.toBe(true);
}, 30_000);
