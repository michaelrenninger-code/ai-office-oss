import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import { randomUUID } from 'node:crypto';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import { createTestDatabase } from '@nocobase/app-testing/server';
import type { Row } from '@nocobase/db';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  manualRequest,
  officeManualContext,
} from '../../server/providers/crm/office-manual-context.js';
import { manualModelTurn } from '../../server/providers/crm/office-manual-model.js';
import { officeManualProposal } from '../../server/providers/crm/office-manual-proposal.js';
import { recordActivation } from '../../server/providers/crm/office-modul-activation.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeEach(async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  database = await createTestDatabase();
  await ledger.up({ builder: database.database.builder() } as never);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await database.destroy();
});

const personId = 'user1';
const mandateId = 'a'.repeat(64);
const profileId = 'e0442aa5-8134-43ee-ae11-c9ecf3272627';
const price = {
  modelId: 'local/test',
  version: 'v1',
  input: '2',
  output: '5',
  tools: '0',
};
const identity = {
  personId,
  mandateId,
  profileId,
  runId: 'run',
  operationId: 'operation',
};
const cost = {
  ...identity,
  price,
  maximum: { input: 4000, output: 800, tools: 0, retries: 0 },
  limits: {
    day: '30000',
    mandate: '30000',
    profile: '30000',
    person: '30000',
    run: '30000',
  },
};
const receipt = () => readOfficeCost(database.database, identity);
const usage = { input: 2, output: 1, tools: 0 };
const binding = { cost, stamp: 'confirmed' };

it('books final usage once even when the response text is unusable', async () => {
  const ask = vi.fn(async () => ({ text: '   ', usage }));
  const run = () =>
    manualModelTurn(
      database.database,
      {
        resolve: async () => binding,
        ask,
      },
      new AbortController().signal,
    );
  await expect(run()).resolves.toEqual({ status: 'blocked' });
  await expect(receipt()).resolves.toMatchObject({
    status: 'settled',
    charged: '9',
  });
  await expect(run()).resolves.toMatchObject({ status: 'replay' });
  expect(ask).toHaveBeenCalledOnce();
});

it('treats usage exceeding the reservation as unresolved and keeps the hold', async () => {
  const db = database.database;
  const budget = { ...cost, limits: { ...cost.limits, day: '12000' } };
  const signal = new AbortController().signal;
  const ask = vi.fn(async () => ({
    text: 'Unconfirmed',
    usage: { ...usage, output: cost.maximum.output + 1 },
  }));
  await expect(
    manualModelTurn(
      db,
      { resolve: async () => ({ ...binding, cost: budget }), ask },
      signal,
    ),
  ).resolves.toEqual({ status: 'pending' });
  await expect(receipt()).resolves.toMatchObject({
    status: 'pending',
    reason: 'invalidOutput',
    charged: null,
  });
  await expect(
    manualModelTurn(
      db,
      {
        resolve: async () => ({
          ...binding,
          cost: { ...budget, operationId: 'next' },
        }),
        ask,
      },
      signal,
    ),
  ).rejects.toMatchObject({ code: 'limit', scope: 'day' });
  expect(ask).toHaveBeenCalledOnce();
});

it('skips reservation when the request is aborted while checking pinned knowledge', async () => {
  const controller = new AbortController();
  const context = vi.fn();
  const knowledge = {
    resume: async () => {
      controller.abort();
      return { status: 'ready' };
    },
    context,
  } as unknown as NonNullable<
    Parameters<typeof manualModelTurn>[1]['knowledge']
  >;
  const ask = vi.fn();
  await expect(
    manualModelTurn(
      database.database,
      {
        resolve: async () => ({ ...binding, knowledgeVersion: 'pinned' }),
        knowledge,
        ask,
      },
      controller.signal,
    ),
  ).resolves.toEqual({ status: 'blocked' });
  await expect(receipt()).resolves.toBeUndefined();
  expect(context).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
});

it('settles zero on abort after reservation and gives no dispatch permit on replay', async () => {
  const controller = new AbortController();
  const resolve = vi
    .fn()
    .mockResolvedValueOnce(binding)
    .mockImplementation(async () => {
      controller.abort();
      return binding;
    });
  const ask = vi.fn();
  await expect(
    manualModelTurn(database.database, { resolve, ask }, controller.signal),
  ).resolves.toEqual({ status: 'blocked' });
  await expect(receipt()).resolves.toMatchObject({
    status: 'settled',
    charged: '0',
  });
  await expect(
    manualModelTurn(
      database.database,
      { resolve, ask },
      new AbortController().signal,
    ),
  ).resolves.toMatchObject({ status: 'replay' });
  expect(ask).not.toHaveBeenCalled();
});

it('withholds output after an in-flight abort but settles definitive late usage', async () => {
  const controller = new AbortController();
  const ask = vi.fn(async () => {
    controller.abort();
    return { text: 'Late reply', usage };
  });
  await expect(
    manualModelTurn(
      database.database,
      { resolve: async () => binding, ask },
      controller.signal,
    ),
  ).resolves.toEqual({ status: 'blocked' });
  await expect(receipt()).resolves.toMatchObject({
    status: 'settled',
    charged: '9',
  });
  expect(ask).toHaveBeenCalledOnce();
});

async function proposalFixture(
  scope: 'day' | 'mandate' | 'profile' | 'person',
) {
  const db = database.database;
  const builder = db.builder();
  for (const migration of [
    bindingSchema,
    versions,
    profiles,
    states,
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
    crmCompanies: ['id', 'name', 'ownerId', 'updatedAt'],
  })) {
    await builder.createCollection(table, (collection) => {
      for (const field of fields) collection.string(field);
    });
  }

  await builder.createCollection('crmSettings', (collection) => {
    collection.string('id', { length: 64 });
    collection.primary('id');
    collection.json('value');
    collection.string('updatedAt');
  });

  const q = db.query();
  const insert = (table: string, value: Row) =>
    q.insertInto(table).values(value).execute();
  const at = new Date().toISOString();
  const companyId = randomUUID();
  await insert('user', { id: personId });
  await insert('authorizationPermissionSets', { key: 'root', revision: '1' });
  await insert('authorizationPermissionSetAssignments', {
    id: randomUUID(),
    subjectId: personId,
    subjectType: 'user',
    permissionSetKey: 'root',
  });
  await insert('officeAcqMandates', {
    id: mandateId,
    slug: 'synthetic',
    ownerId: personId,
    label: 'Synthetic',
    programIndustries: '[]',
  });
  await insert('crmCompanies', {
    id: companyId,
    name: 'Synthetic',
    ownerId: personId,
    updatedAt: at,
  });
  await insert('officeAcqMembers', {
    id: randomUUID(),
    companyId,
    mandateId,
    externalId: companyId,
    industry: 'X',
  });
  await insert('officeProfileData', {
    ownerId: personId,
    profileId,
    revision: 1,
    model: JSON.stringify({
      info: { name: 'Synthetic', kind: 0, private: false },
      tables: [],
      receipts: [],
    }),
  });
  await insert('userPreferences', {
    userId: personId,
    key: 'office.r14.' + profileId + '.5.0',
    updatedAt: at,
    value: JSON.stringify({
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Tabelle lesen',
    }),
  });
  const actor = {
    id: personId,
    locale: 'en-US',
    scope: {
      identity: { principal: { type: 'user', id: personId } },
      can: async () => true,
      authorize: async () => ({
        effect: 'conditional',
        conditions: {
          type: 'database',
          scope: true,
          fields: ['id', 'name', 'updatedAt'],
        },
      }),
    },
  } as unknown as Actor;

  const confirmation = Promise.withResolvers<string>();
  const entered = Promise.withResolvers<void>();
  const answer = vi.fn(async (_call: ModelCall) => {
    entered.resolve();
    return confirmation.promise;
  });
  const agents = {
    models: {
      gateway: {
        catalog: async () => ({
          services: [
            {
              name: 'local',
              provider: 'local',
              models: [{ value: 'test', kind: 'chat' }],
            },
          ],
        }),
        languageModel: async (model: unknown) => languageModelOf(model, answer),
      },
    },
  } as unknown as Agents;

  const start = async (mode: 'manual' | 'dialog') => {
    const flowId = randomUUID();
    const definition = flowDefinition.parse({
      name: 'Synthetic review',
      profileId,
      profileName: 'Synthetic',
      instructions: 'Summarize',
      goals: ['O1'],
      start: mode,
      kind: mode === 'dialog' ? 'chat' : 'automation',
      event: '',
      mapping: [],
      sourceSettings: {
        akLabel: '',
        akView: '4',
        akChat: true,
        origin: 'Tabelle',
        view: 'Auswahl',
        depth: 1,
        secondary: false,
        readTables: ['crm:crmCompanies'],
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
    });
    const version = { flowId, ownerId: personId, revision: 1 };
    await insert('officeFlowVersions', {
      ...version,
      id: randomUUID(),
      definition: JSON.stringify(definition),
      savedAt: at,
    });
    await insert('officeFlowStates', {
      ...version,
      sequence: 1,
      state: 'active',
      changedAt: at,
    });
    await recordActivation(
      q,
      personId,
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
      definition,
    );
    const request = manualRequest.parse({
      flowId,
      profileId,
      revision: 1,
      sequence: 1,
      start: mode,
      startView: mode === 'dialog' ? 16 : 4,
      context: { entity: 'companies', id: companyId },
      goals: ['O1'],
      fields: ['name'],
      selection: { mode: 'marked', ids: [companyId] },
      payload: 'Summarize the company',
      operationId: randomUUID(),
    });
    const { receipt } = await officeManualContext(db, actor, {
      action: 'start',
      request,
    });
    const identity = {
      personId,
      mandateId,
      profileId,
      runId: receipt.runId,
      operationId: receipt.runId,
    };
    return {
      identity,
      propose: (runId = receipt.runId) =>
        officeManualProposal(
          db,
          agents,
          async () => actor,
          {
            action: 'propose',
            request,
            runId,
            expectedRevision: receipt.revision,
          },
          new AbortController().signal,
        ),
    };
  };

  const button = await start('manual');
  const dialog = await start('dialog');
  const write = (id: string, value: unknown) =>
    insert('crmSettings', { id, value: JSON.stringify(value), updatedAt: at });
  await write(modelAuthorizationId(button.identity), {
    enabled: true,
    personId,
    mandateId,
    profileId,
    price,
    maximum: { input: cost.maximum.input, output: cost.maximum.output },
    limits: { ...cost.limits, [scope]: '12000' },
    timeoutMs: 2000,
  });
  await write(officeModelPolicyId('editor'), {
    version: 1,
    primary: price.modelId,
    fallbacks: [],
    regions: ['test'],
    grants: [
      {
        key: price.modelId,
        provider: 'local',
        region: 'test',
        contexts: ['manual'],
        dataTypes: ['crm', 'text'],
        tools: [],
      },
    ],
  });
  return { db, button, dialog, answer, entered, confirmation };
}

it.each([
  ['day', 'button'],
  ['mandate', 'dialog'],
  ['profile', 'button'],
  ['person', 'dialog'],
] as const)(
  'shares the %s limit between a button and a chat proposal',
  async (scope, first) => {
    const { db, button, dialog, answer, entered, confirmation } =
      await proposalFixture(scope);
    const [winner, loser] =
      first === 'button' ? [button, dialog] : [dialog, button];
    // A proposal cannot go out with an unconfirmed run identifier.
    await expect(winner.propose('0'.repeat(64))).resolves.toEqual({
      status: 'blocked',
    });
    expect(answer).not.toHaveBeenCalled();

    const active = winner.propose();
    try {
      await Promise.race([
        entered.promise,
        active.then((result) => {
          throw new Error('Stopped before provider: ' + result.status);
        }),
      ]);
      await expect(readOfficeCost(db, winner.identity)).resolves.toMatchObject({
        status: 'reserved',
        maximum: '12000',
      });
      await expect(loser.propose()).resolves.toEqual({ status: 'blocked' });
      await expect(readOfficeCost(db, loser.identity)).resolves.toBeUndefined();
      await expect(winner.propose()).resolves.toMatchObject({
        status: 'replay',
      });
      expect(answer).toHaveBeenCalledOnce();
    } finally {
      confirmation.resolve('Synthetic answer');
    }
    await expect(active).resolves.toMatchObject({
      status: 'ready',
      receipt: { charged: '7', priceVersion: 'v1' },
    });
    await expect(loser.propose()).resolves.toEqual({ status: 'blocked' });
    expect(answer).toHaveBeenCalledOnce();
  },
);
