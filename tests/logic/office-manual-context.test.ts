import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
  type Row,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import {
  officeManualProposal,
  previewCompanyProposal,
  reviewCompanyProposal,
  readManualCharge,
} from '../../server/providers/crm/office-manual-proposal.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { activeDefinition } from '../../server/providers/crm/office-modul-transfer.js';
import { afterEach, it, expect, vi } from 'vitest';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import {
  manualRequest,
  officeManualContext,
} from '../../server/providers/crm/office-manual-context.js';
import { mandateOptions } from '../../server/providers/crm/acquisition-access.js';
import { recordActivation } from '../../server/providers/crm/office-modul-activation.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import type { Actor } from '../../server/providers/crm/authorization.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  for (const db of databases.splice(0)) await db.destroy();
});
async function setup(
  delegated = false,
  chat = false,
  flowOptions: Partial<ReturnType<typeof flowDefinition.parse>> = {},
  company = false,
  restrictedCountries?: string[],
) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(db);
  await db.connect();
  const builder = db.builder();
  for (const migration of [
    bindingSchema,
    versions,
    profiles,
    states,
    ledger,
    acquisition,
  ])
    await migration.up({ builder } as never);
  for (const [table, fields] of Object.entries({
    user: ['id', 'disabledAt', 'deletedAt'],
    authorizationPermissionSetAssignments: [
      'id',
      'subjectId',
      'subjectType',
      'permissionSetKey',
    ],
    authorizationPermissionSets: ['key', 'revision'],
    userPreferences: ['userId', 'key', 'value', 'updatedAt'],
    crmCompanies: ['id', 'name', 'city', 'country', 'ownerId', 'updatedAt'],
    crmSettings: ['id', 'value', 'updatedAt'],
    crmContacts: ['id', 'name', 'email', 'companyId', 'ownerId', 'updatedAt'],
  }))
    await builder.createCollection(table, (c) => {
      for (const key of fields) c.string(key);
    });
  const q = db.query();
  const insert = (table: string, value: Row) =>
    q.insertInto(table).values(value).execute();
  const ownerId = 'user1',
    profileId = randomUUID(),
    flowId = randomUUID(),
    first = randomUUID(),
    second = randomUUID(),
    person = randomUUID();
  const mandate = {
    id: 'a'.repeat(64),
    slug: 'synthetic',
    ownerId: delegated ? 'user2' : ownerId,
    label: 'Synthetic',
    programIndustries: '[]',
  };
  for (const id of ['user1', 'user2']) await insert('user', { id });
  await insert('officeAcqMandates', mandate);
  async function assign(permissionSetKey: string) {
    await insert('authorizationPermissionSets', {
      key: permissionSetKey,
      revision: '1',
    });
    await insert('authorizationPermissionSetAssignments', {
      id: randomUUID(),
      subjectType: 'user',
      subjectId: ownerId,
      permissionSetKey,
    });
  }
  if (delegated) {
    await assign('crm-sales-manager');
    await assign(mandateOptions(mandate)[2].value);
  } else await assign('root');
  const now = new Date().toISOString();
  for (const id of [first, second]) {
    await insert('crmCompanies', {
      id,
      name: 'Protected ' + id,
      city: id === first ? 'East' : 'West',
      updatedAt: now,
      ownerId,
    });
    await insert('officeAcqMembers', {
      id: randomUUID(),
      companyId: id,
      mandateId: mandate.id,
      externalId: id,
      industry: 'X',
    });
  }
  await insert('crmContacts', {
    id: person,
    name: 'Example',
    email: 'person@example.invalid',
    companyId: first,
    ownerId,
    updatedAt: now,
  });
  await insert('officeAcqPeople', {
    id: randomUUID(),
    mandateId: mandate.id,
    companyId: first,
    contactId: person,
    externalId: person,
  });
  const model = {
    info: { name: 'Example', kind: 0, private: false },
    tables: [],
    receipts: [],
  };
  await insert('officeProfileData', {
    ownerId,
    profileId,
    revision: 1,
    model: JSON.stringify(model),
  });
  const d = flowDefinition.parse({
    profileId,
    profileName: 'Example',
    name: 'Review',
    instructions: 'Review',
    goals: ['O1'],
    kind: chat ? 'chat' : 'automation',
    event: '',
    mapping: [],
    start: chat ? 'dialog' : 'manual',
    sourceSettings: {
      akLabel: '',
      akView: company ? '9' : '4',
      akChat: true,
      origin: 'Tabelle',
      view:
        chat && (!company || restrictedCountries)
          ? 'Gefilterte Liste'
          : 'Auswahl',
      secondary: false,
      depth: 1,
      readTables: restrictedCountries
        ? ['crm:crmCompanies']
        : ['crm:crmCompanies', 'crm:crmContacts'],
      ...(restrictedCountries ? { companyCountries: restrictedCountries } : {}),
      parts: [],
      before: '',
      after: '',
      time: '09:00',
      repeat: 'Einmalig',
      wait: 1,
      conditions: [],
      logic: 'Alle',
      filter: '',
      except: '',
    },
    ...flowOptions,
  });
  await insert('officeFlowVersions', {
    id: randomUUID(),
    ownerId,
    flowId,
    revision: 1,
    definition: JSON.stringify(d),
    savedAt: now,
  });
  const state = {
    ownerId,
    flowId,
    revision: 1,
    sequence: 1,
    state: 'active',
    changedAt: now,
  };
  await insert('officeFlowStates', state);
  await insert('userPreferences', {
    userId: ownerId,
    key: 'office.r14.' + profileId + '.5.0',
    updatedAt: now,
    value: JSON.stringify({
      'Rolle der Testperson': flowOptions.goals?.includes('O5')
        ? 'Team'
        : 'Leser',
      'Aktionen je Profil': flowOptions.goals?.includes('O5')
        ? 'Tabelle lesen, Aufgabe'
        : 'Tabelle lesen',
    }),
  });
  await recordActivation(
    q,
    ownerId,
    { flowId, profileId, revision: 1, sequence: 1 },
    {
      ok: true,
      foreign: true,
      ambiguous: true,
      duplicate: true,
      empty: true,
      revoked: true,
    } as never,
    [],
    d,
  );
  const permissions = {
    manage: true,
    fields: ['id', 'updatedAt', 'name', 'city', 'companyId', 'email'],
    scope: true as unknown,
  };
  const actor = {
    id: ownerId,
    locale: 'en-US',
    scope: {
      identity: { principal: { type: 'user', id: ownerId } },
      can: async () => permissions.manage,
      authorize: async () => ({
        effect: 'conditional',
        conditions: {
          type: 'database',
          fields: permissions.fields,
          scope: permissions.scope,
        },
      }),
    },
  } as unknown as Actor;
  const request = manualRequest.parse({
    flowId,
    profileId,
    revision: 1,
    sequence: 1,
    start: d.start,
    startView: chat ? 16 : company ? 9 : 4,
    context: { entity: 'companies', id: first },
    fields: ['name', 'city'],
    goals: ['O1'],
    selection: { mode: 'marked', ids: [first] },
    payload: 'Secret request',
    operationId: randomUUID(),
  });
  const run = (action = 'start', expectedRevision = 1) =>
    officeManualContext(db, actor, {
      action,
      ...(['cancel', 'status'].includes(action)
        ? { operationId: request.operationId }
        : { request }),
      ...(['start', 'status'].includes(action) ? {} : { expectedRevision }),
    });
  return {
    db,
    actor,
    permissions,
    request,
    run,
    first,
    second,
    person,
    q,
    assign,
    mandate,
    state,
    insert,
    model,
  };
}
it('pins a run, rechecks without writing, resumes and terminates with immutable content-free receipts', async () => {
  const { request, run, q, first } = await setup();
  const start = await run();
  expect(start).toMatchObject({
    receipt: { status: 'opened', revision: 1, count: 1 },
    live: {
      personId: 'user1',
      requesterId: 'user1',
      authority: 'owner',
      targets: [{ id: first, values: { city: 'East' } }],
    },
  });
  expect(Object.isFrozen(start.receipt)).toBe(true);
  expect(await run()).toMatchObject({ replay: true, receipt: start.receipt });
  expect((await run('check')).receipt).toEqual(start.receipt);
  const resumed = await run('resume');
  expect(resumed.receipt.revision).toBe(2);
  expect(await run('resume')).toMatchObject({
    replay: true,
    receipt: resumed.receipt,
  });
  await expect(run('cancel')).rejects.toMatchObject({ status: 409 });
  await q.deleteFrom('userPreferences').where('userId', '=', 'user1').execute();
  const cancelled = await run('cancel', 2);
  expect(cancelled.receipt.status).toBe('cancelled');
  expect(await run('cancel', 2)).toMatchObject({ replay: true });
  expect(await run('status')).toEqual(cancelled);
  await expect(run('resume', 3)).rejects.toMatchObject({ status: 409 });
  await expect(run()).rejects.toMatchObject({ status: 409 });
  const rows = await q
    .selectFrom('officeEditorLedger')
    .selectAll()
    .where('stream', '=', start.receipt.runId)
    .orderBy('revision')
    .execute();
  expect(rows.map((r) => r.kind)).toEqual(['opened', 'resumed', 'cancelled']);
  for (const secret of [
    first,
    'Protected',
    'East',
    request.payload,
    request.operationId,
    'user1',
  ])
    expect(JSON.stringify(rows)).not.toContain(secret);
});
it('blocks altered payload, marked set, operation owner and stale revisions', async () => {
  const { run, actor, request, second } = await setup();
  await run();
  request.payload += '!';
  await expect(run()).rejects.toMatchObject({ status: 409 });
  request.payload = 'Secret request';
  request.selection = { mode: 'marked', ids: [second] };
  await expect(run('resume')).rejects.toMatchObject({ status: 409 });
  actor.id = 'user2';
  await expect(run('status')).rejects.toMatchObject({ status: 403 });
  actor.scope.identity.principal.id = 'user2';
  await expect(run('cancel')).rejects.toMatchObject({ status: 403 });
});
it('re-resolves a dynamic selection and rolls back a failed transition', async () => {
  const { run, request, q, second } = await setup(false, true);
  request.selection = {
    mode: 'dynamic',
    filter: { field: 'city', equals: 'East' },
  };
  const start = await run();
  expect(start.receipt.count).toBe(1);
  const ledgerRows = () =>
    q.selectFrom('officeEditorLedger').selectAll().execute();
  const before = await ledgerRows();
  await q
    .updateTable('crmCompanies')
    .set({ city: 'East' })
    .where('id', '=', second)
    .execute();
  await expect(run('resume')).rejects.toMatchObject({ status: 409 });
  expect(await ledgerRows()).toEqual(before);
  request.operationId = randomUUID();
  expect((await run()).receipt.count).toBe(2);
});
it('compares server versions for fixed records and the separate context', async () => {
  const { request, run, q, first, second } = await setup();
  request.selection = { mode: 'marked', ids: [second] };
  const result = await run();
  if (!('live' in result)) throw new Error();
  request.selection = {
    mode: 'fixed',
    records: result.live.targets.map(({ id, version }) => ({ id, version })),
  };
  request.operationId = randomUUID();
  await run();
  await q
    .updateTable('crmCompanies')
    .set({ updatedAt: 'later' })
    .where('id', '=', first)
    .execute();
  await expect(run('check')).rejects.toMatchObject({ status: 409 });
  await q
    .updateTable('crmCompanies')
    .set({ name: 'Changed' })
    .where('id', '=', second)
    .execute();
  request.operationId = randomUUID();
  await expect(run()).rejects.toMatchObject({ status: 409 });
});
it('limits dated cover to the signed-in person and stops at UTC midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-04-04T23:59:59Z'));
  const { run } = await setup(true);
  expect(await run()).toMatchObject({
    live: {
      authority: 'cover',
      mandateOwnerId: 'user2',
      requesterId: 'user1',
      personId: 'user1',
    },
  });
  vi.setSystemTime(new Date('2026-04-05T00:00:00Z'));
  await expect(run('resume')).rejects.toMatchObject({ status: 403 });
});
it('blocks ambiguous cover, private profiles and a disabled mandate owner', async () => {
  const { q, assign, mandate, run, model } = await setup(true);
  const setPrivate = (value: boolean) =>
    q
      .updateTable('officeProfileData')
      .set({
        model: JSON.stringify({
          ...model,
          info: { ...model.info, private: value },
        }),
      })
      .where('ownerId', '=', 'user1')
      .execute();
  await setPrivate(true);
  await expect(run()).rejects.toMatchObject({ status: 403 });
  await setPrivate(false);
  await q
    .updateTable('user')
    .set({ disabledAt: 'now' })
    .where('id', '=', 'user2')
    .execute();
  await expect(run()).rejects.toMatchObject({ status: 403 });
  await q
    .updateTable('user')
    .set({ disabledAt: null })
    .where('id', '=', 'user2')
    .execute();
  await assign(mandateOptions(mandate)[0].value);
  await expect(run()).rejects.toMatchObject({ status: 403 });
});
it('checks current profile, role and state revisions on replay', async () => {
  const { run, q, state, insert, request } = await setup();
  await run();
  await q
    .updateTable('authorizationPermissionSets')
    .set({ revision: '2' })
    .where('key', '=', 'root')
    .execute();
  await expect(run()).rejects.toMatchObject({ status: 409 });
  request.operationId = randomUUID();
  await run();
  await q
    .updateTable('officeProfileData')
    .set({ revision: 2 })
    .where('ownerId', '=', 'user1')
    .execute();
  await expect(run('resume')).rejects.toMatchObject({ status: 409 });
  await insert('officeFlowStates', { ...state, sequence: 2, state: 'paused' });
  await expect(run('check')).rejects.toMatchObject({ status: 409 });
  await insert('officeFlowStates', { ...state, sequence: 3 });
  await expect(run()).rejects.toMatchObject({ status: 409 });
  request.sequence = 3;
  request.operationId = randomUUID();
  await expect(run()).rejects.toMatchObject({ status: 403 });
});
it('refuses guessed mandates, duplicate records, forged identities, triggers and unsupported goals', async () => {
  const { run, request, first } = await setup();
  for (const injection of [
    { mandateId: 'a'.repeat(64) },
    { personId: 'user2' },
    { selection: { mode: 'marked', ids: [first, first] } },
    { start: 'event' },
    { goals: ['O1', 'O1'] },
  ]) {
    expect(manualRequest.safeParse({ ...request, ...injection }).success).toBe(
      false,
    );
  }
  request.start = 'dialog';
  await expect(run()).rejects.toMatchObject({ status: 403 });
  request.start = 'manual';
  request.goals = ['O5'];
  await expect(run()).rejects.toMatchObject({ status: 403 });
  request.goals = ['O1'];
  request.profileId = randomUUID();
  await expect(run()).rejects.toMatchObject({ status: 403 });
});
it('denies revoked profile rights, cached capabilities, background actors and disabled accounts', async () => {
  const { run, q, actor, permissions } = await setup();
  await run();
  actor.via = 'assistant';
  await expect(run()).rejects.toMatchObject({ status: 403 });
  delete actor.via;
  actor.capabilities = { 'settings.manage': true };
  permissions.manage = false;
  await expect(run('resume')).rejects.toMatchObject({ status: 403 });
  permissions.manage = true;
  await q.deleteFrom('userPreferences').where('userId', '=', 'user1').execute();
  await expect(run('resume')).rejects.toMatchObject({ status: 403 });
  await q
    .updateTable('user')
    .set({ disabledAt: 'now' })
    .where('id', '=', 'user1')
    .execute();
  await expect(run('status')).rejects.toMatchObject({ status: 403 });
});
it('enforces field and row scopes on targets, context and filters', async () => {
  const { run, permissions, request, q, second } = await setup();
  await run();
  permissions.fields = permissions.fields.filter((k) => k !== 'city');
  await expect(run('resume')).rejects.toMatchObject({ status: 403 });
  request.operationId = randomUUID();
  request.fields = ['name'];
  request.selection = {
    mode: 'dynamic',
    filter: { field: 'city', equals: 'East' },
  };
  await expect(run()).rejects.toMatchObject({ status: 403 });
  permissions.scope = {
    root: {
      kind: 'condition',
      path: ['ownerId'],
      operator: '$eq',
      value: 'user1',
    },
  };
  request.selection = { mode: 'marked', ids: [second] };
  await run();
  await q
    .updateTable('crmCompanies')
    .set({ ownerId: 'user2' })
    .where('id', '=', second)
    .execute();
  await expect(run('check')).rejects.toMatchObject({ status: 403 });
});
it('checks contact membership and parent visibility without returning unrequested email', async () => {
  const { request, run, person, q, first, second, insert } = await setup();
  request.context = { entity: 'contacts', id: person };
  request.selection = { mode: 'marked', ids: [person] };
  request.fields = ['name'];
  const start = await run();
  expect(JSON.stringify(start)).not.toContain('person@example.invalid');
  await q
    .updateTable('crmContacts')
    .set({ companyId: second })
    .where('id', '=', person)
    .execute();
  await expect(run('check')).rejects.toMatchObject({ status: 403 });
  await q
    .updateTable('crmContacts')
    .set({ companyId: first })
    .where('id', '=', person)
    .execute();
  await insert('officeAcqMembers', {
    id: randomUUID(),
    companyId: first,
    mandateId: 'b'.repeat(64),
    externalId: first,
    industry: 'X',
  });
  await expect(run('check')).rejects.toMatchObject({ status: 403 });
});
it('denies unlinked, cross-mandate and multiply linked records even to the owner', async () => {
  const { request, run, first, second, q, insert } = await setup();
  request.selection = { mode: 'marked', ids: [second] };
  await q
    .updateTable('officeAcqMembers')
    .set({ mandateId: 'b'.repeat(64) })
    .where('companyId', '=', second)
    .execute();
  await expect(run()).rejects.toMatchObject({ status: 403 });
  request.selection = { mode: 'marked', ids: [randomUUID()] };
  await expect(run()).rejects.toMatchObject({ status: 403 });
  request.selection = { mode: 'marked', ids: [first] };
  await insert('officeAcqMembers', {
    id: randomUUID(),
    companyId: first,
    mandateId: 'b'.repeat(64),
    externalId: first,
    industry: 'X',
  });
  await expect(run()).rejects.toMatchObject({ status: 403 });
});
it('respects manual view and dialog launch settings', async () => {
  const { request, run } = await setup();
  request.startView = 5;
  await expect(run()).rejects.toMatchObject({ status: 403 });
  request.startView = 16;
  expect((await run()).receipt.status).toBe('opened');
  const dialog = await setup(false, true);
  dialog.request.startView = 4;
  await expect(dialog.run()).rejects.toMatchObject({ status: 403 });
});
it('serializes competing submissions and rejects stale transitions', async () => {
  const { run } = await setup();
  const starts = await Promise.all([run(), run()]);
  expect(starts.filter((s) => !s.replay)).toHaveLength(1);
  expect(starts[0].receipt).toEqual(starts[1].receipt);
  const resumed = await Promise.all([run('resume'), run('resume')]);
  expect(resumed.filter((s) => !s.replay)).toHaveLength(1);
  expect(resumed[0].receipt).toEqual(resumed[1].receipt);
  await run('resume', 2);
  await expect(run('resume', 1)).rejects.toMatchObject({ status: 409 });
  await expect(run('check', 2)).rejects.toMatchObject({ status: 409 });
});
it('checks direct mandate assignments and revocation without borrowing owner permissions', async () => {
  const { q, assign, mandate, run } = await setup(true);
  const [reader, , cover] = mandateOptions(mandate);
  await q
    .deleteFrom('authorizationPermissionSetAssignments')
    .where('permissionSetKey', '=', cover.value)
    .execute();
  await expect(run()).rejects.toMatchObject({ status: 403 });
  await assign(reader.value);
  expect(await run()).toMatchObject({
    live: { authority: 'read', personId: 'user1', mandateOwnerId: 'user2' },
  });
  await q
    .updateTable('authorizationPermissionSetAssignments')
    .set({ subjectType: 'authenticated', subjectId: '*' })
    .where('permissionSetKey', '=', reader.value)
    .execute();
  await expect(run('resume')).rejects.toMatchObject({ status: 403 });
});
it('rejects a role change between authorization and transaction entry', async () => {
  const { run, actor, q } = await setup();
  const can = vi.spyOn(actor.scope, 'can').mockImplementationOnce(async () => {
    await q
      .updateTable('authorizationPermissionSets')
      .set({ revision: '2' })
      .where('key', '=', 'root')
      .execute();
    return true;
  });
  await expect(run()).rejects.toMatchObject({ status: 409 });
  expect(can).toHaveBeenCalledOnce();
  await expect(run('status')).rejects.toMatchObject({ status: 403 });
});
it('does not silently widen the configured view or accept a hidden filter', async () => {
  const { run, request } = await setup();
  request.selection = {
    mode: 'dynamic',
    filter: { field: 'city', equals: 'East' },
  };
  await expect(run()).rejects.toMatchObject({ status: 403 });
  const filtered = await setup(false, true);
  filtered.request.selection = request.selection;
  filtered.request.fields = ['name'];
  await expect(filtered.run()).rejects.toMatchObject({ status: 403 });
  filtered.request.fields = ['city'];
  filtered.permissions.fields = filtered.permissions.fields.filter(
    (k) => k !== 'city',
  );
  await expect(filtered.run()).rejects.toMatchObject({ status: 403 });
});

async function proposalFixture(
  options: {
    chat?: boolean;
    open?: boolean;
    company?: boolean;
    inputLimit?: number;
    budget?: boolean | 'wrongProfile';
    goals?: readonly ['O1', 'O5'];
    customerRules?: boolean;
  } = {},
) {
  const fixture = await setup(
    false,
    options.chat,
    {
      ...(options.goals && { goals: [...options.goals] }),
    },
    options.company,
  );
  const { db, q, actor, request, first, mandate, insert, run } = fixture;
  if (options.chat && !options.company) {
    request.selection = {
      mode: 'dynamic',
      filter: { field: 'city', equals: 'East' },
    };
  }
  if (options.customerRules) {
    const rules = [first, randomUUID()].map((customerId, i) => ({
      id: randomUUID(),
      customerId,
      scope: 'customer',
      priority: 1,
      kind: 'term',
      key: 'Article',
      value: i ? 'OTHER_ACCOUNT_ONLY' : 'LOCAL_TERM_ONLY',
      source: 'Synthetic',
      approved: true,
      until: '',
    }));
    await q
      .updateTable('officeProfileData')
      .set({
        model: JSON.stringify({
          info: { name: 'Example', kind: 0, private: false },
          tables: [],
          receipts: [],
          rules,
        }),
      })
      .where('profileId', '=', request.profileId)
      .execute();
  }
  const receipt = options.open === false ? undefined : (await run()).receipt;
  const runId = receipt?.runId ?? '1'.repeat(64);
  const identity = {
    personId: actor.id,
    mandateId: mandate.id,
    profileId: request.profileId,
    runId,
    operationId: runId,
  };
  const id = 'local/test';
  const fallback = 'local/fallback';
  const write = (setting: string, value: unknown) =>
    insert('crmSettings', {
      id: setting,
      value: JSON.stringify(value),
      updatedAt: '1',
    });
  await write(officeModelPolicyId('editor'), {
    version: 1,
    primary: id,
    fallbacks: [fallback],
    regions: ['test'],
    grants: [id, fallback].map((key) => ({
      key,
      provider: 'local',
      region: 'test',
      contexts: ['manual'],
      dataTypes: ['text', 'crm'],
      tools: [],
    })),
  });
  const budgetId = modelAuthorizationId(identity);
  if (options.budget !== false) {
    await write(budgetId, {
      personId: actor.id,
      mandateId: mandate.id,
      profileId:
        options.budget === 'wrongProfile' ? randomUUID() : request.profileId,
      enabled: true,
      price: {
        modelId: id,
        version: 'v1',
        input: '2',
        output: '5',
        tools: '0',
      },
      maximum: { input: options.inputLimit ?? 4000, output: 800 },
      limits: {
        day: '30000',
        mandate: '30000',
        profile: '30000',
        person: '30000',
        run: '30000',
      },
      timeoutMs: 1000,
    });
  }
  const resolveActor = vi.fn<() => Promise<Actor | null>>(async () => actor);
  const answer = vi.fn(async (_call: ModelCall) => 'Synthetic proposal');
  const catalog = vi.fn(async () => ({
    services: [
      {
        name: 'local',
        provider: 'local',
        models: [
          { value: 'test', kind: 'chat' },
          { value: 'fallback', kind: 'chat' },
        ],
      },
    ],
  }));
  const languageModel = vi.fn(async (model: unknown) =>
    languageModelOf(model, answer),
  );
  const agents = {
    models: { gateway: { catalog, languageModel } },
  } as unknown as Agents;
  const proposal = { action: 'propose', request, runId, expectedRevision: 1 };
  const controller = new AbortController();
  return {
    ...fixture,
    first,
    identity,
    budgetId,
    answer,
    resolveActor,
    catalog,
    languageModel,
    proposal,
    controller,
    review: () =>
      reviewCompanyProposal(db, resolveActor, proposal, controller.signal),
    preview: () =>
      previewCompanyProposal(db, resolveActor, proposal, controller.signal),
    charge: () =>
      readManualCharge(db, resolveActor, proposal, controller.signal),
    confirmed: (id: string) =>
      officeManualProposal(
        db,
        agents,
        resolveActor,
        proposal,
        controller.signal,
        id,
      ),
    propose: () =>
      officeManualProposal(
        db,
        agents,
        resolveActor,
        proposal,
        controller.signal,
      ),
    cost: () => readOfficeCost(db, identity),
    removeBudget: () =>
      q.deleteFrom('crmSettings').where('id', '=', budgetId).execute(),
  };
}

it.each([false, true])(
  'returns one paid text proposal from the checked CRM projection (dialog %s)',
  async (chat) => {
    const { answer, propose, cost, q, first, run, proposal } =
      await proposalFixture({ chat });
    const original = await q.selectFrom('crmCompanies').selectAll().execute();
    expect(await propose()).toMatchObject({
      status: 'ready',
      text: 'Synthetic proposal',
      receipt: { charged: '7' },
    });
    expect(answer).toHaveBeenCalledOnce();
    const [call] = answer.mock.calls[0];
    expect(call.system).toContain('Review');
    expect(call.system).not.toContain('Secret request');
    expect(JSON.parse(call.prompt)).toEqual({
      input: JSON.stringify({
        request: 'Secret request',
        entity: 'companies',
        context: { name: 'Protected ' + first, city: 'East' },
        targets: [{ name: 'Protected ' + first, city: 'East' }],
      }),
      documents: [],
    });
    expect(await propose()).toMatchObject({ status: 'replay' });
    await run('resume');
    expect(await propose()).toEqual({ status: 'blocked' });
    proposal.expectedRevision = 2;
    expect(await propose()).toMatchObject({ status: 'replay' });
    expect(answer).toHaveBeenCalledOnce();
    expect(await cost()).toMatchObject({ charged: '7' });
    expect(await q.selectFrom('crmCompanies').selectAll().execute()).toEqual(
      original,
    );
  },
);

it.each([
  { open: false },
  { budget: false },
  { budget: 'wrongProfile' },
  { goals: ['O1', 'O5'] },
] as const)(
  'requires a stored read-only run and an explicit budget for its actual profile %#',
  async (options) => {
    const { propose, answer, languageModel } = await proposalFixture(options);
    expect(await propose()).toEqual({ status: 'blocked' });
    expect(languageModel).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  },
);

it('denies a forged profile, a changed payload and an expired or substituted session', async () => {
  const { propose, proposal, languageModel, resolveActor, actor } =
    await proposalFixture();
  const originalProfile = proposal.request.profileId;
  proposal.request.profileId = randomUUID();
  expect(await propose()).toEqual({ status: 'blocked' });
  proposal.request.profileId = originalProfile;
  const originalPayload = proposal.request.payload;
  proposal.request.payload = 'Substituted';
  expect(await propose()).toEqual({ status: 'blocked' });
  proposal.request.payload = originalPayload;
  resolveActor.mockResolvedValueOnce(null);
  expect(await propose()).toEqual({ status: 'blocked' });
  resolveActor
    .mockResolvedValueOnce(actor)
    .mockResolvedValueOnce({ ...actor, id: 'user2' });
  expect(await propose()).toEqual({ status: 'blocked' });
  expect(languageModel).not.toHaveBeenCalled();
});

it('does not substitute an offered fallback for the paid model', async () => {
  const { propose, catalog, languageModel } = await proposalFixture();
  const { services } = await catalog();
  catalog.mockResolvedValue({
    services: [{ ...services[0], models: services[0].models.slice(1) }],
  });
  expect(await propose()).toEqual({ status: 'blocked' });
  expect(languageModel).not.toHaveBeenCalled();
});

it('checks CRM access at the adapter after the last catalog lookup', async () => {
  const { propose, catalog, answer, permissions, cost } =
    await proposalFixture();
  const offered = await catalog();
  catalog
    .mockResolvedValueOnce(offered)
    .mockResolvedValueOnce(offered)
    .mockImplementationOnce(async () => {
      permissions.fields = permissions.fields.filter((key) => key !== 'name');
      return offered;
    });
  expect(await propose()).toEqual({ status: 'blocked' });
  expect(answer).not.toHaveBeenCalled();
  expect(await cost()).toMatchObject({ status: 'settled', charged: '0' });
});

it.each([
  'rights',
  'profile',
  'definition',
  'run',
  'budget',
  'session',
] as const)(
  'suppresses an already-paid answer after %s changes during generation',
  async (change) => {
    const {
      propose,
      answer,
      q,
      actor,
      request,
      resolveActor,
      run,
      removeBudget,
      cost,
    } = await proposalFixture();
    answer.mockImplementationOnce(async () => {
      switch (change) {
        case 'rights':
          await q
            .deleteFrom('userPreferences')
            .where('userId', '=', actor.id)
            .execute();
          break;
        case 'profile':
          await q
            .updateTable('officeProfileData')
            .set({ revision: 2 })
            .where('profileId', '=', request.profileId)
            .execute();
          break;
        case 'definition':
          await q
            .updateTable('officeFlowVersions')
            .set({ definition: '{}' })
            .where('flowId', '=', request.flowId)
            .execute();
          break;
        case 'run':
          await run('cancel');
          break;
        case 'budget':
          await removeBudget();
          break;
        case 'session':
          resolveActor.mockResolvedValue(null);
          break;
      }
      return 'Revoked text';
    });
    expect(await propose()).toEqual({ status: 'blocked' });
    expect(await cost()).toMatchObject({ charged: '7' });
    expect(answer).toHaveBeenCalledOnce();
  },
);

it('stops an aborted explicit request before resolving a session or reserving cost', async () => {
  const { propose, controller, resolveActor, languageModel, cost } =
    await proposalFixture();
  controller.abort();
  expect(await propose()).toEqual({ status: 'blocked' });
  expect(resolveActor).not.toHaveBeenCalled();
  expect(languageModel).not.toHaveBeenCalled();
  expect(await cost()).toBeUndefined();
});

it('previews the authorized company and price without reserving or invoking a model', async () => {
  const f = await proposalFixture({ company: true });
  const preview = await f.preview();
  expect(preview).toMatchObject({
    name: 'Protected ' + f.first,
    localReview: {
      status: 'ready',
      companyId: f.first,
      rules: [],
      stamp: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
    city: 'East',
    ceiling: '12000',
    tariff: 'v1',
    instruction: 'Review',
  });
  expect(f.answer).not.toHaveBeenCalled();
  expect(f.catalog).not.toHaveBeenCalled();
  expect(await f.confirmed('0'.repeat(64))).toEqual({ status: 'blocked' });
  expect(f.answer).not.toHaveBeenCalled();
  expect(await f.confirmed(preview!.reviewId)).toMatchObject({
    status: 'ready',
  });
  expect(f.answer).toHaveBeenCalledOnce();
});
it('binds local customer rules without expanding provider access', async () => {
  const f = await proposalFixture({ company: true, customerRules: true });
  const preview = await f.preview();
  expect(preview?.localReview?.rules.map((r) => r.value)).toEqual([
    'LOCAL_TERM_ONLY',
  ]);
  expect(JSON.stringify(preview)).not.toContain('OTHER_ACCOUNT_ONLY');
  expect(await f.confirmed(preview!.reviewId)).toMatchObject({
    status: 'ready',
  });
  expect(JSON.stringify(f.answer.mock.calls)).not.toMatch(
    /OTHER_ACCOUNT_ONLY|LOCAL_TERM_ONLY/,
  );
});

it('blocks a stale review when only the customer vocabulary was changed', async () => {
  const f = await proposalFixture({ company: true, customerRules: true });
  const preview = await f.preview();
  expect(preview?.localReview?.rules[0]?.value).toBe('LOCAL_TERM_ONLY');
  const profile = await f.q
    .selectFrom('officeProfileData')
    .select('model')
    .where('profileId', '=', f.request.profileId)
    .executeTakeFirstOrThrow();
  const model =
    typeof profile.model === 'string'
      ? JSON.parse(profile.model)
      : profile.model;
  model.rules[0].value = 'NEW_LOCAL_TERM';
  await f.q
    .updateTable('officeProfileData')
    .set({ model: JSON.stringify(model) })
    .where('profileId', '=', f.request.profileId)
    .execute();
  expect(await f.confirmed(preview!.reviewId)).toEqual({ status: 'blocked' });
  expect(f.answer).not.toHaveBeenCalled();
  expect(await f.cost()).toBeUndefined();
});

it('does not dispatch on a stale tariff review or preview an unapproved profile', async () => {
  const f = await proposalFixture({ company: true });
  const p = await f.preview();
  await f.q
    .updateTable('crmSettings')
    .set({ updatedAt: '2' })
    .where('id', '=', f.budgetId)
    .execute();
  expect(await f.confirmed(p!.reviewId)).toEqual({ status: 'blocked' });
  expect(f.answer).not.toHaveBeenCalled();
  expect(
    await (
      await proposalFixture({ company: true, budget: 'wrongProfile' })
    ).preview(),
  ).toBeNull();
});

it('denies the preview after the stored policy is removed, with no gateway call', async () => {
  const f = await proposalFixture({ company: true });
  expect(await f.preview()).toMatchObject({
    provider: 'local',
    region: 'test',
  });
  await f.q
    .deleteFrom('crmSettings')
    .where('id', '=', officeModelPolicyId('editor'))
    .execute();
  expect(await f.preview()).toBeNull();
  expect(f.catalog).not.toHaveBeenCalled();
  expect(f.answer).not.toHaveBeenCalled();
});

it('reads only a current authorized charge without a second invocation', async () => {
  const f = await proposalFixture({ company: true });
  expect(await f.charge()).toBeNull();
  const p = await f.preview();
  await f.confirmed(p!.reviewId);
  expect(await f.charge()).toEqual({
    status: 'settled',
    maximum: '12000',
    charged: '7',
    priceVersion: 'v1',
  });
  f.resolveActor.mockResolvedValue(null);
  expect(await f.charge()).toBeNull();
  expect(f.answer).toHaveBeenCalledOnce();
});

it('declines an oversized company request before offering consent or reserving funds', async () => {
  const f = await proposalFixture({ company: true, inputLimit: 300 });
  expect(await f.preview()).toBeNull();
  expect(await f.cost()).toBeUndefined();
  expect(f.catalog).not.toHaveBeenCalled();
  expect(f.answer).not.toHaveBeenCalled();
});

it('provides local guidance only while the original company remains authorized', async () => {
  const failed = await proposalFixture({ company: true, inputLimit: 300 });
  expect(await failed.review()).toEqual({ reason: 'inputSize' });
  failed.resolveActor.mockResolvedValue(null);
  expect(await failed.review()).toBeNull();
  const f = await proposalFixture({ company: true, budget: false });
  expect(await f.review()).toEqual({ reason: 'modelGrant' });
  expect(await f.preview()).toBeNull();
  expect(f.catalog).not.toHaveBeenCalled();
});

it('checks the same company, policy, budget and consent on a marked dialog launch', async () => {
  const f = await proposalFixture({ company: true, chat: true });
  const preview = await f.preview();
  expect(preview).toMatchObject({
    name: 'Protected ' + f.first,
    ceiling: '12000',
  });
  expect(f.answer).not.toHaveBeenCalled();
  expect(await f.confirmed(preview!.reviewId)).toMatchObject({
    status: 'ready',
  });
  expect(await f.charge()).toMatchObject({ charged: '7' });
  expect(f.answer).toHaveBeenCalledOnce();
});
it('refuses a confirmed assistant launch after the administrator has turned chat off', async () => {
  const f = await proposalFixture({ company: true, chat: true });
  const preview = await f.preview();
  await f.q
    .insertInto('crmSettings')
    .values({
      id: 'agents',
      value: JSON.stringify({ assistant: { enabled: false } }),
      updatedAt: '2',
    })
    .execute();
  expect(await f.confirmed(preview!.reviewId)).toMatchObject({
    status: 'blocked',
  });
  expect(await f.preview()).toBeNull();
  expect(f.answer).not.toHaveBeenCalled();
  expect(await f.cost()).toBeUndefined();
});

it.each([
  ['manual', ['DE', 'AT']],
  ['dialog', ['DE', 'AT']],
  ['manual', ['FR', 'JP']],
  ['dialog', ['FR', 'JP']],
] as const)(
  'restricts the %s run by the persisted CRM company country %j and requires field access',
  async (start, countries) => {
    const f = await setup(false, start === 'dialog', {}, true, [...countries]);
    const rows = [
      { id: f.first, country: countries[0] },
      { id: f.second, country: countries[1] },
      { id: randomUUID(), country: 'CH' },
      { id: randomUUID(), country: null },
      { id: randomUUID(), country: '' },
    ];
    for (const [i, row] of rows.entries()) {
      if (i < 2)
        await f.q
          .updateTable('crmCompanies')
          .set({ country: row.country, city: 'Group' })
          .where('id', '=', row.id)
          .execute();
      else {
        await f.insert('crmCompanies', {
          ...row,
          name: 'Synthetic',
          city: 'Group',
          ownerId: f.actor.id,
          updatedAt: new Date().toISOString(),
        });
        await f.insert('officeAcqMembers', {
          id: randomUUID(),
          companyId: row.id,
          mandateId: f.mandate.id,
          externalId: row.id,
          industry: 'X',
        });
      }
    }
    const allowed = rows.slice(0, 2).map((row) => row.id);
    const selection =
      start === 'manual'
        ? { mode: 'marked' as const, ids: allowed }
        : {
            mode: 'dynamic' as const,
            filter: { field: 'city', equals: 'Group' },
          };
    const request = { ...f.request, selection };
    const run = (id = f.first, chosen: typeof selection = selection) =>
      officeManualContext(f.db, f.actor, {
        action: 'start',
        request: {
          ...request,
          operationId: randomUUID(),
          selection: chosen,
          context: { entity: 'companies', id },
        },
      });
    await expect(run()).rejects.toMatchObject({ status: 403 });
    f.permissions.fields.push('country');

    const pinned = { ...request, operationId: randomUUID() };
    const opened = await officeManualContext(f.db, f.actor, {
      action: 'start',
      request: pinned,
    });
    if (!('live' in opened)) throw Error('Expected authorized company targets');
    expect(opened.live.targets.map((target) => target.id).sort()).toEqual(
      [...allowed].sort(),
    );
    expect(
      opened.live.targets.every((target) => !('country' in target.values)),
    ).toBe(true);
    for (const { id } of rows.slice(2)) {
      await expect(run(id)).rejects.toMatchObject({ status: 403 });
      if (selection.mode === 'marked')
        await expect(
          run(f.first, { mode: 'marked', ids: [f.first, id] }),
        ).rejects.toMatchObject({ status: 403 });
    }
    // A module launch cannot use this revision without the CRM company selection.
    await expect(
      f.db.transaction(({ query }) =>
        activeDefinition(query, f.actor, f.request.profileId, f.request),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await f.q
      .updateTable('crmCompanies')
      .set({ country: null })
      .where('id', '=', f.first)
      .execute();
    await expect(
      officeManualContext(f.db, f.actor, {
        action: 'check',
        expectedRevision: 1,
        request: pinned,
      }),
    ).rejects.toMatchObject({ status: 403 });
  },
);
