// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { z } from 'zod';
import type { Catalog, Profile } from '../../client/c-contract.js';
import {
  saveInput,
  profilePatch,
} from '../../server/providers/crm/c-profile.js';
import { officeAgentFormGroups } from '../../server/providers/crm/office-editor-store-agent-definition.js';
import { officeAgentProposalResult } from '../../server/providers/crm/office-editor-store-agent-proposal.js';
import { officeAgentSnapshot } from '../../server/providers/crm/office-editor-store-agents.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
const origin = 'http://localhost';
const flows = '/systemSettings/officeFlows';
const agents = '/systemSettings/officeAgents';
const test = createAppTest({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: { env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' } },
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-b8-profile-parity-test-fixture',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    ai: { llmServices: {} },
  },
});

const operationKey = () => Date.now() + '.' + randomUUID();
const post = (
  session: TestSession,
  path: string,
  value: unknown,
  key = operationKey(),
) =>
  session.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(value),
  });
const profileDesk = (session: TestSession, value: unknown, key?: string) =>
  post(session, '/workspace/profileDesk', value, key);

async function data<T = unknown>(request: Promise<Response>, status = 200) {
  const response = await request;
  const body = await response.json();
  if (response.status !== status) {
    throw new Error(
      'Expected HTTP ' +
        status +
        ', received ' +
        response.status +
        ': ' +
        JSON.stringify(body),
    );
  }
  return body.data as T;
}

function workingProfile(scope: string): Profile {
  const role = randomUUID();
  const field = randomUUID();
  return {
    id: '',
    revision: 0,
    name: 'Synthetische Prüfvertretung',
    subtitle: 'Gemeinsamer Prüffall',
    scope,
    icon: 'neutral',
    color: 'copper',
    motif: 3,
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
    domains: ['Synthetic.EXAMPLE'],
    excluded: ['private@synthetic.example'],
  };
}

test('B8-P01 bewertet Profilfelder, Rollenreferenzen und Mandate im selben Vertrag für Vorschau und Speicherung', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const q = testApp.database.query();
  const mandate = 'a'.repeat(64);
  const alternate = 'b'.repeat(64);
  await q
    .insertInto('officeAcqMandates')
    .values(
      [mandate, alternate].map((id, index) => ({
        id,
        ownerId: admin.user.id,
        slug: 'synthetic-' + index,
        label: 'Synthetisches Mandat ' + index,
        programIndustries: '[]',
      })),
    )
    .execute();
  const send = (input: unknown, key?: string) => profileDesk(admin, input, key);
  const schema = z.toJSONSchema(saveInput, { io: 'input' });
  expect(await data(send({ action: 'definition' }))).toEqual({
    version: 1,
    schema,
    patchSchema: z.toJSONSchema(
      saveInput.omit({ origin: true }).extend({ profile: profilePatch }),
      { io: 'input' },
    ),
    options: [mandate, alternate],
  });
  const editable = [
    'accounts',
    'color',
    'companies',
    'contacts',
    'domains',
    'draft',
    'excluded',
    'icon',
    'labels',
    'logo',
    'motif',
    'name',
    'personalOnly',
    'scope',
    'subtitle',
    'tasks',
  ];
  expect(new Set(Object.keys(saveInput.shape.profile.shape))).toEqual(
    new Set(['id', 'revision', ...editable]),
  );
  expect(
    Object.keys(saveInput.shape.profile.shape.labels.element.shape).sort(),
  ).toEqual(['active', 'color', 'icon', 'id', 'kind', 'name', 'related']);
  const initial = workingProfile(mandate);
  const draft = (profile: unknown) => send({ action: 'draftPreview', profile });
  const save = (profile: unknown, key?: string) =>
    send({ action: 'save', profile }, key);
  const canonical = { ...initial, domains: ['synthetic.example'] };
  expect(await data(draft(initial))).toEqual(canonical);
  expect(
    await q.selectFrom('officeProfileBindings').select('id').execute(),
  ).toEqual([]);
  const saved = await data<Profile>(save(initial));
  expect(saved).toEqual({ ...canonical, id: expect.any(String), revision: 1 });
  const [role, field] = saved.labels;
  const changed: Profile = {
    ...saved,
    name: 'Neuer Profilname',
    labels: [{ ...role, name: 'Neue Rollenbezeichnung' }, field],
  };
  const reviewed = await data<Profile>(draft(changed));
  expect(reviewed).toEqual(changed);
  const key = operationKey();
  const accepted = await data<Profile>(save(reviewed, key));
  expect(accepted).toEqual({ ...changed, revision: 2 });
  expect(await data(save(reviewed, key))).toEqual(accepted);
  const scenarios: [string, unknown, number][] = [
    ['fehlendes Mandat', { ...accepted, scope: undefined }, 400],
    // A saved identity cannot be rebound, regardless of whether the
    // requested scope exists. A fresh profile still needs the actual grant.
    ['Neuanlage im fremden Mandat', { ...initial, scope: 'c'.repeat(64) }, 403],
    [
      'Gebundenes Profil im fremden Mandat',
      { ...accepted, scope: 'c'.repeat(64) },
      409,
    ],
    ['Mandat umhängen', { ...accepted, scope: alternate }, 409],
    ['veraltete Revision', changed, 409],
    [
      'Rollen-Typ ändern',
      { ...accepted, labels: [{ ...role, kind: 'area' }, field] },
      409,
    ],
    ['referenzierten Typ entfernen', { ...accepted, labels: [role] }, 409],
    [
      'referenzierten Typ deaktivieren',
      { ...accepted, labels: [role, { ...field, active: false }] },
      409,
    ],
    ['unzulässiges Konto', { ...accepted, accounts: [randomUUID()] }, 403],
    ['nicht sichtbare Firma', { ...accepted, companies: [randomUUID()] }, 403],
    [
      'nicht sichtbarer Kontakt',
      { ...accepted, contacts: [randomUUID()] },
      403,
    ],
    ['nicht sichtbare Aufgabe', { ...accepted, tasks: [randomUUID()] }, 403],
    ['fremdes Steuerfeld', { ...accepted, costLimit: 50 }, 400],
  ];
  for (const [label, profile, status] of scenarios) {
    expect({
      label,
      preview: (await draft(profile)).status,
      form: (await save(profile)).status,
    }).toEqual({ label, preview: status, form: status });
  }
  expect((await data<Catalog>(send({ action: 'catalog' }))).profiles).toEqual([
    accepted,
  ]);
}, 30_000);

test('B8-P02 gleicht alle Fachagent-Felder und Berechtigungsreduktionen bis zur nativen Rücklese ab', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const subject = {
    profileId: 'personal',
    slot: 'ab0123456789',
    expectedUserId: admin.user.id,
    expected: null,
  };
  const manual = {
    Name: 'Synthetische Rechnungsprüfung',
    Aufgabe: 'Belege abgleichen',
    Modell: 'Kompakt',
    Anweisung: 'Nur freigegebene Belege verarbeiten.',
    Skills: 'Abgleich',
    Werkzeuge: 'Postfach, PDF',
    Aktionen: 'lesen, vorschlagen',
    Wissen: 'Profilwissen',
    Tabellen: 'Änderungen vorschlagen',
  };
  const first = await data<{ stamp: string }>(
    post(admin, agents, { action: 'save', ...subject, value: manual }),
  );
  const current = { ...subject, expected: first.stamp };
  const agentReview = async (input: object) =>
    officeAgentProposalResult.parse(
      await data(
        post(admin, agents + '/proposal', {
          subject: current,
          draft: manual,
          ...input,
        }),
      ),
    );
  const catalog = await agentReview({ action: 'describe' });
  if (catalog.status !== 'description')
    throw new Error('Expected agent field description');
  const native = new Map(
    officeAgentFormGroups().flatMap(([, ...fields]) =>
      fields.map((definition) => {
        const [key, ...options] = definition.split('|');
        return [key, options.filter(Boolean)] as const;
      }),
    ),
  );
  expect(catalog.fields.map((field) => field.field).sort()).toEqual(
    [...native.keys()].sort(),
  );
  expect(
    catalog.fields
      .filter((field) => field.access === 'reduce')
      .map((field) => field.id),
  ).toEqual(['tools', 'actions', 'knowledge']);
  expect(
    catalog.fields.find((field) => field.id === 'knowledge'),
  ).toMatchObject({
    dependsOn: ['tools', 'actions'],
    currentValue: 'profile',
    options: [
      { id: 'none', label: 'Kein Zugriff' },
      { id: 'profile', label: 'Profilwissen' },
    ],
  });
  for (const field of catalog.fields) {
    const labels = field.options?.map((option) => option.label) ?? [];
    const formOptions = native.get(field.field)!;
    if (field.access === 'edit') expect(labels).toEqual(formOptions);
    else expect(formOptions).toEqual(expect.arrayContaining(labels));
  }
  const changes = {
    name: 'Synthetische Angebotsprüfung',
    task: 'Positionen zuordnen',
    model: 'local',
    instruction: 'Nur die zwei belegten Positionen verwenden.',
    skills: ['extract', 'reconcile'],
    tools: ['pdf'],
    actions: ['read'],
    knowledge: 'none',
  };
  const wanted = {
    Name: changes.name,
    Aufgabe: changes.task,
    Modell: 'Lokal',
    Anweisung: changes.instruction,
    Skills: 'Extraktion, Abgleich',
    Werkzeuge: 'PDF',
    Aktionen: 'lesen',
    Wissen: 'Kein Zugriff',
    Tabellen: 'Lesen',
  };
  const preview = await agentReview({ action: 'preview', changes });
  if (preview.status !== 'review') throw new Error('Expected agent review');
  expect(preview.diff).toHaveLength(Object.keys(wanted).length);
  expect(
    Object.fromEntries(
      preview.diff.map(({ field, before }) => [field, before]),
    ),
  ).toEqual(manual);
  const accepted = await agentReview({
    action: 'accept',
    changes,
    confirm: true,
    reviewId: preview.reviewId,
  });
  expect(accepted).toMatchObject({
    status: 'accepted',
    patch: wanted,
    diff: preview.diff,
  });
  if (accepted.status !== 'accepted')
    throw new Error('Expected accepted patch');
  const list = async () =>
    officeAgentSnapshot
      .array()
      .parse(await data(admin.fetch(agents + '?profileId=personal')));
  expect(await list()).toMatchObject([{ revision: 1, value: manual }]);
  await data(
    post(admin, agents, {
      action: 'save',
      ...current,
      value: { ...manual, ...accepted.patch },
    }),
  );
  expect(await list()).toMatchObject([
    { slot: subject.slot, revision: 2, value: wanted },
  ]);
  expect(await agentReview({ action: 'describe' })).toMatchObject({
    status: 'conflict',
    revision: 2,
  });
  const [reopened] = await list();
  const head = { ...current, expected: reopened.stamp };
  const propose = (changes: object) =>
    post(admin, agents + '/proposal', {
      action: 'preview',
      subject: head,
      draft: wanted,
      changes,
    });
  for (const [guided, nativeValue] of [
    [{ model: 'unregistered' }, { Modell: 'Unregistriert' }],
    [{ skills: ['invalid'] }, { Skills: 'Unregistriert' }],
    [{ task: ' ' }, { Aufgabe: ' ' }],
  ] as const) {
    expect((await propose(guided)).status).toBe(400);
    expect(
      (
        await post(admin, agents, {
          action: 'save',
          ...head,
          value: { ...wanted, ...nativeValue },
        })
      ).status,
    ).toBe(400);
  }
  for (const withdrawn of [
    { tools: ['mailbox'] },
    { actions: ['suggest'] },
    { knowledge: 'profile' },
  ]) {
    expect((await propose(withdrawn)).status).toBe(400);
  }
  for (const protectedChange of [
    { costLimit: 50 },
    { mandateId: randomUUID() },
    { systemPrompt: 'Test' },
  ]) {
    expect(
      (await propose({ task: 'Vorschlag', ...protectedChange })).status,
    ).toBe(400);
  }
  expect(await list()).toMatchObject([{ revision: 2, value: wanted }]);
}, 30_000);

test('B8-P03 entzieht einem bestehenden Profil den Mandatszugang in der aktuellen Sitzung', async ({
  testApp,
  app,
  onTestFinished,
}) => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const mandate = 'd'.repeat(64);
  const grant = 'office-acq-read-' + mandate;
  const authz = app.container.resolve(authorizationToken);
  await testApp.database
    .query()
    .insertInto('officeAcqMandates')
    .values({
      id: mandate,
      ownerId: admin.user.id,
      slug: 'delegated-synthetic',
      label: 'Lesemandat',
      programIndustries: '[]',
    })
    .execute();
  const credentials = {
    email: 'b8-profile@example.test',
    password: 'synthetic-b8-profile-password',
  };
  await data(
    post(admin, '/users', {
      ...credentials,
      name: 'B8 Prüfperson',
      roleScopes: { app: ['crm-sales-manager', grant] },
    }),
    201,
  );
  const person = await signIn(testApp, credentials);
  const assignment = await testApp.database
    .query()
    .selectFrom('authorizationPermissionSetAssignments')
    .select('id')
    .where('permissionSetKey', '=', grant)
    .where('subjectType', '=', 'user')
    .where('subjectId', '=', person.user.id)
    .executeTakeFirstOrThrow();
  const permissionSet = 'synthetic-b8-settings';
  await authz.permissionSets.create({
    key: permissionSet,
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  await authz.permissionSets.assign({
    permissionSet,
    subject: { type: 'user', id: person.user.id },
  });
  const send = (input: unknown) => profileDesk(person, input);
  const profile = await data<Profile>(
    send({ action: 'save', profile: workingProfile(mandate) }),
  );
  const definition = flowDefinition.parse({
    name: 'Synthetische Lesefassung',
    profileId: profile.id,
    profileName: profile.name,
    kind: 'automation',
    start: 'manual',
    event: '',
    goals: ['O1'],
    mapping: [],
    instructions: 'Nur erlaubte Werte anzeigen',
  });
  const proposed = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition,
    changes: null,
  };
  const review = flowProposalResult.parse(
    await data(post(person, flows + '/proposal', proposed)),
  );
  expect(review.preview.ok).toBe(true);
  expect(review.proof).toMatch(/^[a-f0-9]{64}$/u);
  const storedId = randomUUID();
  await data(
    post(person, flows, { ...proposed, flowId: storedId, changes: undefined }),
  );
  const agent = {
    action: 'save',
    expectedUserId: person.user.id,
    profileId: profile.id,
    slot: 'ab0123456789',
    expected: null,
    value: {
      Name: 'Prüfer',
      Aufgabe: 'Belege abgleichen',
      Modell: 'Lokal',
      Anweisung: 'Nur erlaubte Werte',
    },
  };
  const savedAgent = await data<{ stamp: string }>(post(person, agents, agent));
  const agentList = () => person.fetch(agents + '?profileId=' + profile.id);
  expect(await data(agentList())).toMatchObject([{ slot: agent.slot }]);
  await authz.permissionSets.revoke(String(assignment.id));
  const catalog = await data<Catalog>(send({ action: 'catalog' }));
  expect(catalog.scopes).toEqual([]);
  expect(catalog.profiles).toEqual([]);
  const edit = { ...profile, name: 'Weiterhin gesperrt' };
  expect((await send({ action: 'draftPreview', profile: edit })).status).toBe(
    403,
  );
  expect((await send({ action: 'save', profile: edit })).status).toBe(403);

  const direct = { flowId: randomUUID(), expectedRevision: 0, definition };
  expect({
    review: (await post(person, flows + '/proposal', proposed)).status,
    manual: (await post(person, flows, direct)).status,
    audit: (await post(person, flows + '/audit', definition)).status,
    agentList: (await agentList()).status,
    agentProposal: (
      await post(person, agents + '/proposal', {
        action: 'describe',
        subject: {
          expectedUserId: agent.expectedUserId,
          profileId: agent.profileId,
          slot: agent.slot,
          expected: savedAgent.stamp,
        },
        draft: agent.value,
      })
    ).status,
    agentSave: (
      await post(person, agents, { ...agent, expected: savedAgent.stamp })
    ).status,
    save: (
      await post(person, flows + '/proposal/save', {
        ...proposed,
        proof: review.proof,
        confirm: true,
      })
    ).status,
  }).toEqual({
    review: 403,
    manual: 403,
    audit: 403,
    agentList: 403,
    agentProposal: 403,
    agentSave: 403,
    save: 403,
  });
  const listed = await data<{ flowId: string }[]>(person.fetch(flows));
  expect(listed.map((entry) => entry.flowId)).not.toContain(storedId);
  expect(
    await testApp.database
      .query()
      .selectFrom('officeFlowVersions')
      .select('flowId')
      .where('flowId', 'in', [proposed.flowId, direct.flowId])
      .execute(),
  ).toEqual([]);
}, 30_000);
