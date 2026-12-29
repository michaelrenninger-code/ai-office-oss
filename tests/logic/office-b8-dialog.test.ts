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
import {
  outputDefaults,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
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
import { profileModel } from '../../server/providers/crm/office-profile.js';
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
      secret: 'isolated-b8-dialog-fixture-with-no-external-access',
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
    post,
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

test('B8-D1 previews explicit deletion of the typed trigger and persists only the confirmed draft', async ({
  testApp,
}) => {
  const office = await isolatedOffice(testApp);
  const definition = flowDefinition.parse({
    ...baseFlow(),
    start: 'both',
    event: 'Zeitplan',
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Termin',
      time: '07:15',
      trigger: {
        event: 'Zeitplan',
        owner: 'probe',
        date: '2031-02-11',
        zone: 'Europe/Berlin',
        dst: 'Verschieben',
      },
    },
  });
  const saved = await office.manual({
    flowId: randomUUID(),
    expectedRevision: 0,
    definition,
  });
  const subject = {
    flowId: saved.flowId,
    expectedRevision: saved.revision,
    definition: saved.definition,
    changes: null,
  };
  const path = 'sourceSettings.trigger';
  const initial = await office.review(subject);
  const catalog = officeSettings(initial.schema, subject);
  const field = catalog.fields.find((item) => item.path === path)!;
  expect(field.structured).toEqual({ kind: 'trigger', removable: true });
  const changes = settingChange(field, null);
  expect(changes).toEqual({ sourceSettings: { trigger: null } });
  const guided = {
    ...subject,
    guided: { path, context: catalog.context },
    changes,
  };
  const preview = await office.review(guided);
  const wanted = {
    ...saved.definition,
    sourceSettings: { ...saved.definition.sourceSettings!, trigger: undefined },
  };
  expect(preview.preview.ok).toBe(true);
  expect(preview.definition).toEqual(wanted);
  expect(
    (await office.reopen()).find((v) => v.flowId === saved.flowId),
  ).toMatchObject(saved);
  expect(reviewedFlowProposal(saved.definition, saved, wanted).changes).toEqual(
    changes,
  );
  expect(
    (
      await office.post('/proposal', {
        ...guided,
        changes: { ...changes, instructions: 'Ungefragte Nebenänderung' },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await office.post('/proposal', {
        ...subject,
        flowId: randomUUID(),
        expectedRevision: 0,
        definition: wanted,
        changes,
      })
    ).status,
  ).toBe(400);
  const switched = {
    ...wanted,
    start: 'manual',
    event: '',
  };
  const switchRequest = reviewedFlowProposal(saved.definition, saved, switched);
  expect(switchRequest.changes).toEqual({
    start: 'manual',
    event: '',
    sourceSettings: { trigger: null },
  });
  expect((await office.review(switchRequest)).definition).toEqual(switched);
  const key = operation();
  const accepted = await office.save(guided, preview.proof, key);
  expect(accepted.definition).toEqual(wanted);
  expect(await office.save(guided, preview.proof, key)).toMatchObject(accepted);
  expect((await office.post('/proposal', guided)).status).toBe(409);
  const reopened = (await office.reopen()).filter(
    (v) => v.flowId === saved.flowId,
  );
  expect(reopened).toContainEqual(
    expect.objectContaining({ ...accepted, active: false }),
  );
  const current = {
    ...subject,
    expectedRevision: accepted.revision,
    definition: accepted.definition,
  };
  const after = await office.review(current);
  const afterField = officeSettings(after.schema, current).fields.find(
    (item) => item.path === path,
  );
  expect(afterField?.structured).toEqual({ kind: 'trigger' });
}, 30_000);

test('B8-D2 keeps display and task goals when reviewing the first field mapping and checks stale permission and field IDs', async ({
  testApp,
}) => {
  const office = await isolatedOffice(testApp);
  const profileId = randomUUID();
  const source = {
    id: randomUUID(),
    name: 'Synthetischer Beleg',
    type: 'Text',
    read: true,
    write: false,
  };
  const target = {
    id: randomUUID(),
    name: 'Synthetisches Ziel',
    type: 'Text',
    read: true,
    write: true,
  };
  const table = {
    id: randomUUID(),
    name: 'Synthetische Tabelle',
    kind: 'Tabelle',
    fields: [source, target],
  };
  const model = profileModel.parse({ tables: [table], receipts: [] });
  await office.q
    .insertInto('officeProfileData')
    .values({
      ownerId: office.auditActor.id,
      profileId,
      revision: 1,
      model: JSON.stringify(model),
    })
    .execute();
  function grant(actions: string) {
    return office.prefs.set(office.auditActor.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': actions,
    });
  }
  const rights = 'Tabelle lesen, Tabelle ändern, Aufgabe';
  await grant(rights);
  const subject = {
    flowId: randomUUID(),
    expectedRevision: 0,
    changes: null,
    definition: flowDefinition.parse({
      ...baseFlow(profileId),
      goals: ['O1', 'O5'],
      sourceSettings: {
        ...sourceDefaults,
        origin: 'Tabelle',
        readTables: ['profile:' + table.id],
      },
      outputSettings: outputDefaults,
    }),
  };
  const path = 'mapping';
  const initial = await office.review(subject);
  const catalog = officeSettings(initial.schema, subject);
  const field = catalog.fields.find((item) => item.path === path)!;
  const reference = ({ id }: { id: string }) =>
    'profile:' + table.id + ':' + id;
  const mapping = [
    { sourceId: reference(source), targetId: reference(target) },
  ];
  const changes = settingChange(field, mapping);
  expect(changes).toEqual({ goals: ['O1', 'O5', 'O2'], mapping });
  expect(
    (
      await auditSettingsScope(
        office.q,
        office.auditActor,
        subject.flowId,
        0,
        subject.definition,
        [],
      )
    ).paths,
  ).toContain(path);
  const guided = {
    ...subject,
    guided: { path, context: catalog.context },
    changes,
  };
  const preview = await office.review(guided);
  expect(preview.preview).toMatchObject({
    ok: true,
    channels: [
      'Kurz mit Belegen',
      'Ich · Abweichung prüfen',
      'Änderungsvorschlag',
    ],
  });
  const missingTask = await office.review({
    ...subject,
    definition: {
      ...subject.definition,
      outputSettings: { ...outputDefaults, task: '' },
    },
    changes,
  });
  expect(missingTask.preview).toMatchObject({ ok: false, channels: [] });
  expect(missingTask.proof).toBeNull();
  expect(preview.definition.goals).toEqual(['O1', 'O5', 'O2']);
  expect(preview.definition.mapping).toMatchObject([
    { sourceBinding: { field: source.id }, binding: { field: target.id } },
  ]);
  expect((await office.reopen()).some((v) => v.flowId === subject.flowId)).toBe(
    false,
  );
  expect(
    (
      await office.post('/proposal', {
        ...guided,
        changes: { ...changes, goals: ['O2'] },
      })
    ).status,
  ).toBe(400);
  const bad = await office.post('/proposal', {
    ...guided,
    changes: {
      ...changes,
      mapping: [
        {
          sourceId: reference(source),
          targetId: reference({ id: randomUUID() }),
        },
      ],
    },
  });
  expect(bad.status).toBe(409);
  await grant('Tabelle lesen, Aufgabe');
  const blocked = await office.review(subject);
  expect(
    officeSettings(blocked.schema, subject).fields.some(
      (item) => item.path === path,
    ),
  ).toBe(false);
  expect(
    (
      await office.post('/proposal/save', {
        ...guided,
        proof: preview.proof,
        confirm: true,
      })
    ).status,
  ).toBe(403);
  await grant('Tabelle lesen, Tabelle ändern');
  const lostOtherGoal = await office.review(subject);
  expect(
    officeSettings(lostOtherGoal.schema, subject).fields.some(
      (item) => item.path === path,
    ),
  ).toBe(false);
  await grant(rights);
  const fresh = await office.review(subject);
  const rechecked = {
    ...guided,
    guided: { path, context: officeSettings(fresh.schema, subject).context },
  };
  const checked = await office.review(rechecked);
  const accepted = await office.save(rechecked, checked.proof);
  expect(
    (await office.reopen()).find((v) => v.flowId === accepted.flowId),
  ).toMatchObject({ ...accepted, active: false });
  const profile = await office.q
    .selectFrom('officeProfileData')
    .select(['revision', 'model'])
    .where('profileId', '=', profileId)
    .executeTakeFirstOrThrow();
  expect(Number(profile.revision)).toBe(1);
  expect(profileModel.parse(JSON.parse(String(profile.model)))).toEqual(model);
}, 30_000);
