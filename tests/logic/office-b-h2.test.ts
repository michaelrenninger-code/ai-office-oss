// @vitest-environment node
import { auditorReport } from '../../server/providers/crm/office-auditor-contract.js';
import {
  officeSettings,
  settingChange,
} from '../../server/providers/crm/office-b-settings.js';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  userManagementServiceToken,
  userPreferencesServiceToken,
} from '@nocobase/app-plugin-users/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';
import {
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { type OfficeBinding } from '../../server/providers/crm/office-b-contract.js';
import { proposeOfficeCountryChange } from '../../server/providers/crm/office-b-developer.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();

const binding: OfficeBinding = {
  version: 1,
  actorId: 'owner-1',
  mandateId: 'mandate-1',
  profileId: 'profile-1',
  rightsId: 'rights-1',
  kind: 'automation',
  definitionId: 'flow-1',
  revision: 3,
  dependencyId: 'dependency-1',
};
const countryFields = [
  { id: 'company.country', label: 'Firmensitz' },
  { id: 'contact.country', label: 'Kontaktadresse' },
  { id: 'shipping.country', label: 'Lieferadresse' },
];
const countryContext = { binding, countryFields };
function countryQuestion() {
  const result = proposeOfficeCountryChange(countryContext);
  if (result.status !== 'question') throw new Error('Expected one question');
  return result.question;
}
const answerCountry = () => ({
  questionId: countryQuestion().id,
  revision: binding.revision,
  fieldId: 'company.country',
});

it('H2-Q01/I01 asks one country question and scopes the proposal to the chosen field', () => {
  expect(countryQuestion()).toEqual({
    id: expect.any(String),
    revision: 3,
    prompt: 'Welches Land zählt?',
    options: countryFields,
  });
  const result = proposeOfficeCountryChange(countryContext, answerCountry());
  expect(result).toEqual({
    status: 'proposal',
    proposal: {
      binding,
      scope: ['company.country'],
      changes: [
        {
          fieldId: 'company.country',
          values: ['DE', 'AT'],
          missing: 'exclude',
        },
      ],
    },
  });
});

it('H2-Q02 rejects guessed and revoked IDs without offering a replacement', () => {
  const answer = answerCountry();
  for (const invalid of [
    { ...answer, fieldId: 'other.country' },
    { ...answer, fieldId: 'Firmensitz' },
    { ...answer, questionId: 'fabricated' },
  ])
    expect(proposeOfficeCountryChange(countryContext, invalid)).toEqual({
      status: 'invalid',
    });
  expect(
    proposeOfficeCountryChange({ binding, countryFields: [] }, answer),
  ).toEqual({ status: 'invalid' });
  expect(
    proposeOfficeCountryChange(
      {
        binding: { ...binding, rightsId: 'revoked-and-reissued' },
        countryFields,
      },
      answer,
    ),
  ).toEqual({ status: 'invalid' });
});

it('H2-Q03 requires a fresh selection after another revision', () => {
  const next = { ...countryContext, binding: { ...binding, revision: 4 } };
  const old = answerCountry();
  const result = proposeOfficeCountryChange(next, old);
  if (result.status !== 'conflict') throw new Error('Expected stale conflict');
  expect(result.question.revision).toBe(4);
  expect(result.question.options).toEqual(countryFields);
  expect(result.question.id).not.toBe(old.questionId);
  expect(
    proposeOfficeCountryChange(next, {
      questionId: result.question.id,
      revision: result.question.revision,
      fieldId: old.fieldId,
    }),
  ).toMatchObject({
    status: 'proposal',
    proposal: { binding: { revision: 4 } },
  });
});

it('H2-Q04 rejects free-form target, scope and country additions', () => {
  for (const injection of [
    { target: 'other-account' },
    { changes: [{ fieldId: 'delivery.country', values: ['CH'] }] },
    { values: ['DE', 'AT', 'CH'] },
    { command: 'publish' },
  ])
    expect(
      proposeOfficeCountryChange(countryContext, {
        ...answerCountry(),
        ...injection,
      }),
    ).toEqual({ status: 'invalid' });
});

const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: { env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' } },
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-office-b-h2-fixture-secret-at-least-32',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    ai: { llmServices: {} },
  },
});

async function structuralFixture(
  testApp: import('@nocobase/app-testing/server').TestApp,
) {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const profileId = randomUUID();
  const tableId = randomUUID();
  const field = (name: string, write: boolean) => ({
    id: randomUUID(),
    name,
    type: 'Text',
    read: true,
    write,
  });
  const originField = field('Eingang', false);
  const firstTarget = field('Ziel 1', true);
  const secondTarget = field('Ziel 2', true);
  await testApp.application.container
    .resolve(userPreferencesServiceToken)
    .set(person.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern',
    });
  await testApp.database
    .query()
    .insertInto('officeProfileData')
    .values({
      ownerId: person.user.id,
      profileId,
      revision: 1,
      model: JSON.stringify({
        tables: [
          {
            id: tableId,
            name: 'Testtabelle',
            kind: 'Tabelle',
            fields: [originField, firstTarget, secondTarget],
          },
        ],
        receipts: [],
      }),
    })
    .execute();

  const post = (path: string, input: unknown) =>
    person.fetch('/systemSettings/officeFlows' + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(input),
    });
  const data = async (response: Response) => {
    const body = (await response.json()) as { data: unknown };
    expect({ status: response.status, body }).toMatchObject({ status: 200 });
    return body.data;
  };
  const token = (id: string) => 'profile:' + tableId + ':' + id;
  const ref = ({ id, type }: typeof originField) => ({
    table: tableId,
    field: id,
    type,
  });
  const first = step('Regel', 'Erster Schritt');
  const second = step('Regel', 'Zweiter Schritt');
  const final = step('Zielaktion', 'Zuordnen');
  const form = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: {
      name: 'Synthetischer Ablauf',
      instructions: 'Feld prüfen',
      profileId,
      profileName: 'Testprofil',
      kind: 'automation',
      start: 'manual',
      event: '',
      goals: ['O2'],
      steps: [first, second, final],
      sourceSettings: {
        ...sourceDefaults,
        origin: 'Tabelle',
        readTables: ['profile:' + tableId],
      },
      mapping: [firstTarget, secondTarget].map((target) => ({
        source: 'Testtabelle.Eingang',
        table: 'Testtabelle',
        field: target.name,
        sourceBinding: ref(originField),
        binding: ref(target),
      })),
    },
  };
  const saved = flowVersion.parse(await data(await post('', form)));
  const base = {
    flowId: form.flowId,
    expectedRevision: saved.revision,
    definition: saved.definition,
  };
  const review = async (changes: unknown) =>
    flowProposalResult.parse(
      await data(await post('/proposal', { ...base, changes })),
    );
  return {
    review,
    first,
    second,
    final,
    base,
    token,
    firstTarget,
    secondTarget,
    person,
    form,
    post,
    data,
  };
}

test('B-V1 reopens only confirmed changes, fences stale proof and keeps target siblings', async ({
  testApp,
}) => {
  const { first, second, base, token, firstTarget, person, post, data } =
    await structuralFixture(testApp);
  let current = base;
  for (const changes of [
    { moveSteps: [{ id: second.id, beforeId: first.id }] },
    { removeSteps: [second.id] },
    { removeMappings: [token(firstTarget.id)] },
  ]) {
    const request = { ...current, changes };
    const reviewed = flowProposalResult.parse(
      await data(await post('/proposal', request)),
    );
    const save = { ...request, proof: reviewed.proof, confirm: true };
    const saved = flowVersion.parse(
      await data(await post('/proposal/save', save)),
    );
    expect(saved.revision).toBe(current.expectedRevision + 1);
    expect((await post('/proposal/save', save)).status).toBe(409);
    const all = (await data(
      await person.fetch('/systemSettings/officeFlows'),
    )) as unknown[];
    const latest = flowVersion.parse(all[0]);
    expect(latest).toMatchObject({
      definition: reviewed.definition,
      active: false,
      revision: saved.revision,
    });
    current = {
      ...base,
      definition: latest.definition,
      expectedRevision: latest.revision,
    };
  }
});
test('V1a–c previews only the addressed identities against the saved revision', async ({
  testApp,
}) => {
  const {
    review,
    first,
    second,
    final,
    base,
    token,
    firstTarget,
    secondTarget,
    person,
    form,
    post,
    data,
  } = await structuralFixture(testApp);
  const beforeReview = await data(
    await person.fetch('/systemSettings/officeFlows'),
  );
  const moved = await review({
    moveSteps: [{ id: second.id, beforeId: first.id }],
  });
  expect(moved.definition).toEqual({
    ...base.definition,
    steps: [second, first, final],
  });
  const removed = await review({ removeSteps: [second.id] });
  expect(removed.definition).toEqual({
    ...base.definition,
    steps: [first, final],
  });
  const mapping = await review({ removeMappings: [token(firstTarget.id)] });
  expect(mapping.definition).toEqual({
    ...base.definition,
    mapping: [base.definition.mapping[1]],
  });
  for (const result of [moved, removed, mapping])
    expect(result).toMatchObject({
      preview: { ok: true },
      proof: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
  expect(mapping.schema).toMatchObject({
    properties: {
      removeMappings: {
        maxItems: 1,
        items: { enum: [token(firstTarget.id), token(secondTarget.id)] },
      },
    },
  });
  const invalid = [
    { ...base, expectedRevision: 0, changes: { removeSteps: [second.id] } },
    {
      ...base,
      definition: { ...base.definition, instructions: 'Fremder Zusatz' },
      changes: { removeSteps: [second.id] },
    },
    {
      ...base,
      changes: { moveSteps: [{ id: second.id, beforeId: randomUUID() }] },
    },
    { ...base, changes: { removeMappings: [token(randomUUID())] } },
  ];
  for (const input of invalid)
    expect((await post('/proposal', input)).status).toBe(409);
  expect(
    (await post('/proposal', { ...base, changes: { removeSteps: [final.id] } }))
      .status,
  ).toBe(400);
  expect(
    (
      await post('/proposal', {
        ...base,
        changes: {
          removeMappings: [token(firstTarget.id), token(secondTarget.id)],
        },
      })
    ).status,
  ).toBe(400);

  const history = await data(await person.fetch('/systemSettings/officeFlows'));
  expect(history).toEqual(beforeReview);
  expect(
    flowVersion
      .array()
      .parse(history)
      .filter((item) => item.flowId === form.flowId),
  ).toEqual([
    expect.objectContaining({
      flowId: form.flowId,
      revision: base.expectedRevision,
      definition: base.definition,
      active: false,
    }),
  ]);
});

it('B-K3 sends stable IDs from the form for a reorder and two removals', async () => {
  const { reviewedFlowProposal } =
    await import('../../client/pages/settings/office-flow-changes.js');
  const { fresh } = await import('../../client/pages/settings/office-draft.js');
  const plan = { ...fresh('automation'), revision: 3 };
  const [one, two, three, last] = [
    step('Regel', 'A'),
    step('Regel', 'B'),
    step('Regel', 'C'),
    step('Zielaktion', 'D'),
  ];
  const table = randomUUID();
  const mapping = ['a', 'b'].map((field) => ({
    table: 'Druckerei',
    source: 'Artikel',
    field,
    binding: { table, field: randomUUID(), type: 'Text' },
  }));
  const base = { ...plan.definition, steps: [one, two, three, last], mapping };
  const next = { ...base, steps: [three, one, last], mapping: [mapping[1]!] };
  const proposal = reviewedFlowProposal(
    base,
    { ...plan, definition: next },
    next,
  );
  expect(proposal.definition).toEqual(base);
  expect(proposal.changes).toEqual({
    moveSteps: [{ id: three.id, beforeId: one.id }],
    removeSteps: [two.id],
    removeMappings: ['profile:' + table + ':' + mapping[0]!.binding.field],
  });
});

test('B2-I both system tools resolve the current column by ID after a rename', async ({
  testApp,
}) => {
  const { base, post, data, person, token, firstTarget } =
    await structuralFixture(testApp);
  const profileId = base.definition.profileId;
  const rights = (actions: string) =>
    testApp.application.container
      .resolve(userPreferencesServiceToken)
      .set(person.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': actions,
      });
  await rights('Tabelle lesen, Tabelle ändern, Freigeben');
  const catalog = async () =>
    flowProposalResult.parse(
      await data(
        await post('/proposal?sourceFor=mapping.targetId&q=Debitorennummer', {
          ...base,
          changes: null,
        }),
      ),
    );
  const audit = () =>
    post('/checkRevision', {
      flowId: base.flowId,
      profileId,
      revision: 1,
      sequence: 0,
    });
  const before = await catalog();
  expect(before.sources).toEqual([]);
  const q = testApp.database.query();
  const row = await q
    .selectFrom('officeProfileData')
    .select('model')
    .where('profileId', '=', profileId)
    .executeTakeFirstOrThrow();
  const model = JSON.parse(String(row.model)) as {
    tables: { fields: { id: string; name: string; type: string }[] }[];
  };
  const target = model.tables[0].fields.find((f) => f.id === firstTarget.id)!;
  target.name = 'Debitorennummer';
  const persist = (revision: number) =>
    q
      .updateTable('officeProfileData')
      .set({ model: JSON.stringify(model), revision })
      .where('profileId', '=', profileId)
      .execute();
  await persist(2);
  const after = await catalog();
  expect(after.sources).toEqual([
    { id: token(firstTarget.id), label: expect.stringContaining(target.name) },
  ]);
  expect(after.schema).not.toEqual(before.schema);
  const report = async () => auditorReport.parse(await data(await audit()));
  expect((await report()).references).toContainEqual(
    expect.objectContaining({
      kind: 'target',
      index: 0,
      status: 'current',
      label: expect.stringContaining(target.name),
    }),
  );
  target.type = 'Ganzzahl';
  await persist(3);
  const changed = await report();
  expect(changed.passed).toBe(false);
  expect(changed.references).toContainEqual(
    expect.objectContaining({
      kind: 'target',
      index: 0,
      status: 'typeChanged',
    }),
  );
  await rights('Freigeben');
  for (const response of [
    await audit(),
    await post('/proposal?sourceFor=mapping.targetId', {
      ...base,
      changes: null,
    }),
  ]) {
    expect(await response.text()).not.toContain(target.name);
  }
});

test('B2-U two ordinary members build and reopen their own three flow kinds, revoke one independently', async ({
  testApp,
}) => {
  const app = testApp.application;
  const users = app.container.resolve(userManagementServiceToken);
  const prefs = app.container.resolve(userPreferencesServiceToken);
  const permissions = app.container.resolve(authorizationToken).permissionSets;
  const base = '/systemSettings/officeFlows';
  async function member(key: string, profileName: string, brief: string) {
    const credentials = {
      email: key + '@example.invalid',
      password: 'Example-' + randomUUID() + '!A9',
    };
    await users.create({
      ...credentials,
      name: key,
      roleScopes: { app: ['member'] },
    });
    const person = await signIn(testApp, credentials);
    expect((await person.fetch(base)).status).toBe(403);
    const grants = ['crm', 'settings'].map((type, i) => ({
      resource: { type, id: i ? 'crm' : 'settings' },
      actions: [{ action: 'manage' }],
    }));
    await permissions.create({ key, title: profileName, grants });
    await permissions.assign({
      permissionSet: key,
      subject: { type: 'user', id: person.user.id },
    });
    const profileId = randomUUID();
    await prefs.set(person.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern',
    });
    const agent = profileName + ' · Prüfung';
    const slot = '012345abcdef';
    await prefs.set(
      person.user.id,
      'office.r14.' + profileId + '.1.0.' + slot,
      {
        Name: agent,
        Aufgabe: brief,
        Modell: 'Lokal',
        Aktionen: 'lesen, vorschlagen',
        Skills: 'Abgleich',
        Anweisung: brief,
      },
    );
    const send = (path: string, input: unknown) =>
      person.fetch(base + path, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': Date.now() + '.' + randomUUID(),
        },
        body: JSON.stringify(input),
      });
    const get = async () => {
      const session = await signIn(testApp, credentials);
      const response = await session.fetch(base);
      expect(response.status).toBe(200);
      return flowVersion.array().parse((await response.json()).data);
    };
    for (const kind of ['automation', 'workflow', 'chat']) {
      const definition = {
        profileId,
        profileName,
        name: kind + ' ' + profileName,
        instructions: brief,
        start: kind === 'chat' ? 'dialog' : 'manual',
        kind,
        event: '',
        goals: ['O1'],
        mapping: [],
        steps: [
          kind === 'automation'
            ? step('Regel', brief)
            : { ...step('Agent', brief), agent, agentSlot: slot },
          step('Zielaktion', 'Anzeige'),
        ],
      };
      const input = { definition, flowId: randomUUID(), expectedRevision: 0 };
      const preview = await send('/proposal', {
        ...input,
        changes: null,
        formContext: true,
      });
      expect(preview.status).toBe(200);
      const result = flowProposalResult.parse((await preview.json()).data);
      expect(result.definition.instructions).toBe(brief);
      const saved = await send('', input);
      expect(saved.status).toBe(200);
    }
    const visible = await get();
    expect(visible).toHaveLength(3);
    for (const entry of visible) {
      expect(entry.active).toBe(false);
      expect(entry.definition).toMatchObject({
        profileId,
        instructions: brief,
      });
      if (entry.definition.kind !== 'automation')
        expect(entry.definition.steps?.[0]).toMatchObject({
          agent,
          agentSlot: slot,
        });
    }
    return { person, send, get, visible, grants, key };
  }
  const first = await member(
    'b2-print',
    'Druckerei',
    'Auflage 1.250 Stück · 2,35 EUR/m²',
  );
  const second = await member(
    'b2-stage',
    'Stage management',
    'Length 1,250.50 ft · USD 4.65/ft',
  );
  expect(await first.get()).toEqual(first.visible);
  const other = first.visible[0];
  const denied = await second.send('/proposal', {
    flowId: other.flowId,
    expectedRevision: other.revision,
    definition: other.definition,
    changes: null,
    formContext: true,
  });
  expect([403, 409]).toContain(denied.status);
  await permissions.update(first.key, { key: first.key, grants: [] });
  expect((await first.person.fetch(base)).status).toBe(403);
  expect(
    (
      await first.send('/proposal', {
        flowId: other.flowId,
        expectedRevision: other.revision,
        definition: other.definition,
        changes: null,
        formContext: true,
      })
    ).status,
  ).toBe(403);
  expect(await second.get()).toEqual(second.visible);
}, 25000);

test('B2-K same authorized catalog controls both a structural suggestion and its verification', async ({
  testApp,
}) => {
  const { base, post, data, token, firstTarget, secondTarget } =
    await structuralFixture(testApp);
  const input = { ...base, formContext: true, changes: null };
  const description = flowProposalResult.parse(
    await data(await post('/proposal', input)),
  );
  const catalog = officeSettings(description.schema, input);
  const field = catalog.fields.find((f) => f.path === 'removeMappings')!;
  expect(field.options).toContain(token(firstTarget.id));
  const request = {
    ...input,
    changes: settingChange(field, [token(firstTarget.id)]),
    guided: { path: field.path, context: catalog.context },
  };
  const preview = flowProposalResult.parse(
    await data(await post('/proposal', request)),
  );
  expect(preview.definition.mapping).toMatchObject([
    { binding: { field: secondTarget.id } },
  ]);
  expect(
    (
      await post('/proposal/save', {
        ...request,
        proof: preview.proof,
        confirm: true,
      })
    ).ok,
  ).toBe(false);
  const foreign = {
    ...base.definition,
    agentSlot: 'ffffffffffff',
    agent: 'Nicht zugeordnet',
  };
  expect((await post('/proposal', { ...input, definition: foreign })).ok).toBe(
    false,
  );
  const extended = structuredClone(description.schema);
  const properties = extended.properties as Record<string, unknown>;
  properties.future = {
    type: 'string',
    'x-id': 'office.flow.future',
    description: 'New allowed option',
  };
  properties.conditional = {
    type: 'string',
    'x-id': 'office.flow.conditional',
    'x-appliesWhen': { notDefined: true },
  };
  const next = officeSettings(extended, input).fields;
  expect(next.map((f) => f.path)).toContain('future');
  expect(next.map((f) => f.path)).not.toContain('conditional');
  const invented = next.find((f) => f.path === 'future')!;
  expect(
    (
      await post('/proposal', {
        ...request,
        changes: settingChange(invented, 'no'),
        guided: { ...request.guided, path: invented.path },
      })
    ).ok,
  ).toBe(false);
});

test('B3-D document handling uses current rights and kind in both editors', async ({
  testApp,
}) => {
  const { base, person, post, data } = await structuralFixture(testApp);
  const grant = (actions: string) =>
    testApp.application.container
      .resolve(userPreferencesServiceToken)
      .set(person.user.id, profileRightsKey(base.definition.profileId), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil':
          'Tabelle lesen, Tabelle ändern, Datei ablegen' + actions,
      });
  await grant(', Anhänge');
  const input = {
    ...base,
    definition: { ...base.definition, goals: ['O2', 'O3'] },
    formContext: true,
    changes: null,
  };
  const description = flowProposalResult.parse(
    await data(await post('/proposal', input)),
  );
  const catalog = officeSettings(description.schema, input);
  expect(
    catalog.fields.find((f) => f.path === 'documentSkill')?.options,
  ).toEqual(['invoice']);
  expect(catalog.capabilities).toContainEqual({
    control: 'documentSkill',
    path: 'documentSkill',
    mode: 'guided',
  });
  const propose = (documentSkill: string) =>
    post('/proposal', {
      ...input,
      changes: { documentSkill },
      guided: { path: 'documentSkill', context: catalog.context },
    });
  const manual = (documentSkill: string) =>
    post('', { ...base, definition: { ...input.definition, documentSkill } });
  expect(
    flowProposalResult.parse(await data(await propose('invoice'))).definition
      .documentSkill,
  ).toBe('invoice');
  expect((await propose('order')).status).toBe(403);
  expect((await manual('order')).status).toBe(403);
  await grant('');
  expect((await propose('invoice')).status).toBe(403);
  expect((await manual('invoice')).status).toBe(403);
  await grant(', Anhänge');
  const saved = flowVersion.parse(await data(await manual('invoice')));
  expect(saved.definition.documentSkill).toBe('invoice');
  const current = {
    ...input,
    expectedRevision: saved.revision,
    definition: saved.definition,
  };
  const description2 = flowProposalResult.parse(
    await data(await post('/proposal', current)),
  );
  const catalog2 = officeSettings(description2.schema, current);
  const field = catalog2.fields.find((f) => f.key === 'documentSkill')!;
  expect(field.options).toEqual(['invoice', 'none']);
  const removal = flowProposalResult.parse(
    await data(
      await post('/proposal', {
        ...current,
        changes: settingChange(field, 'none'),
        guided: { path: field.path, context: catalog2.context },
      }),
    ),
  );
  expect(removal.definition.documentSkill).toBeUndefined();
  expect(removal.definition.goals).toEqual(saved.definition.goals);
  expect(removal.definition.steps).toEqual(saved.definition.steps);
});
