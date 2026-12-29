import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AGENTS_MIGRATIONS,
  AGENTS_PACKAGE,
  createAgents,
} from '@nocobase/app-plugin-agents/testing';
import { createAppAuthorization } from '@nocobase/app-plugin-authorization/server';
import {
  createDatabaseManager,
  createMigrator,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import type { Application } from '@nocobase/app-server/application';
import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import mandates from '../../database/main/migrations/202612240001_office_acquisition.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import {
  crmActor,
  type Actor,
} from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerManualRoutes } from '../../server/routes/office-manual.js';
import { bindGrants } from '../../server/providers/crm/grant-snapshot.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import {
  countryEditorIntent,
  countrySelectionIntent,
  editorChangeCommand,
  type EditorCountryModelResolver,
  editorChangeModelRunId,
  prepareOfficeEditorChange,
} from '../../server/providers/crm/office-editor-change.js';
import {
  editorModelRequest,
  editorModelResult,
  requestEditorModel,
} from '../../server/providers/crm/office-editor-model-consent.js';
import {
  editorCountryConfirmationKind,
  editorCountryConfirmationStream,
  editorCountryModel,
  editorCountryModelAuthorizationId,
} from '../../server/providers/crm/office-editor-model-country.js';
import { appendLedger } from '../../server/providers/crm/office-editor-store.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { languageModelOf } from '../setup/model-fake.js';
import {
  flowDefinition,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import {
  companyCountrySelection,
  sameCompanyCountrySelection,
} from '../../server/providers/crm/office-editor-country.js';
import { evaluateTrial } from '../../server/providers/crm/office-trials.js';
import { jsonValue } from '../../server/providers/crm/values.js';

// Exercise the shared parser handoff in isolation without modifying the
// common source schema or enabling generalized lists in this worktree.
const storage = vi.hoisted(() => ({ integrated: false }));
vi.mock('../../server/providers/crm/office-source.js', async (original) => {
  const source =
    await original<
      typeof import('../../server/providers/crm/office-source.js')
    >();
  const { companyCountrySelection, companyCountries } =
    await import('../../server/providers/crm/office-editor-country.js');
  const { z } = await import('zod');
  return {
    ...source,
    sourceSettings: source.sourceSettings.safeExtend({
      companyCountries: z
        .union([
          companyCountries,
          companyCountrySelection.refine(() => storage.integrated),
        ])
        .optional(),
    }),
  };
});

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const release of cleanup.splice(0).reverse()) await release();
  vi.useRealTimers();
  storage.integrated = false;
});
async function setup(
  start: 'manual' | 'dialog' = 'manual',
  except = 'intern',
  countrySource = false,
  instructions = 'Beleg prüfen',
) {
  const dir = await mkdtemp(join(tmpdir(), 'office-editor-change-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'office.sqlite');
  async function connect() {
    const db = createDatabaseManager({
      default: 'main',
      connections: { main: sqlite({ filename: file }) },
      metadataStore: new InMemoryCollectionMetadataStore(),
    });
    await db.connect();
    return db;
  }
  let db = await connect();
  cleanup.push(() => db.destroy());
  const builder = db.builder();
  for (const migration of [bindingSchema, versions, profiles, states, ledger])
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
    userPreferences: ['id', 'userId', 'key', 'value', 'updatedAt'],
  })) {
    await builder.createCollection(table, (c) => {
      for (const field of fields) c.string(field, { length: 1024 });
    });
  }
  const countryAccess = {
    type: 'database' as const,
    fields: ['id', 'country'],
    scope: true as const,
  };
  const actor = {
    id: 'editor-owner',
    capabilities: { 'settings.manage': true },
    decisions: countrySource ? { 'companies.read': countryAccess } : {},
  } as unknown as Actor;
  const input = {
    operationId: randomUUID(),
    profileId: randomUUID(),
    flowId: randomUUID(),
    baseRevision: 1,
    sequence: 0,
    start,
  };
  const mandate = 'local-mandate';
  const rights = (role: 'Team' | 'Leser' = 'Team') =>
    JSON.stringify({
      'Rolle der Testperson': role,
      'Aktionen je Profil': 'Freigeben, Aufgabe, Tabelle lesen',
    });
  const q = () => db.query();
  await q()
    .insertInto('user')
    .values([{ id: actor.id }, { id: 'other' }])
    .execute();
  await q()
    .insertInto('authorizationPermissionSets')
    .values({ key: 'member', revision: '1' })
    .execute();
  await q()
    .insertInto('userPreferences')
    .values({
      id: 'rights',
      userId: actor.id,
      key: 'office.r14.' + input.profileId + '.5.0',
      value: rights(),
      updatedAt: '1',
    })
    .execute();
  const definition = flowDefinition.parse({
    profileId: input.profileId,
    profileName: 'Profile',
    name: 'Fachfilter',
    instructions,
    goals: countrySource ? ['O1'] : ['O5'],
    event: '',
    kind: start === 'dialog' ? 'chat' : 'automation',
    mapping: [],
    start,
    sourceSettings: {
      akLabel: 'Auswahl',
      akView: '4',
      akChat: false,
      origin: 'Kunde',
      view: 'Auswahl',
      secondary: false,
      depth: 1,
      readTables: countrySource ? ['crm:crmCompanies'] : [],
      parts: [],
      before: '',
      after: '',
      time: '10:00',
      repeat: 'Einmalig',
      wait: 1,
      logic: 'Alle',
      conditions: [],
      filter: countrySource ? '' : 'Kundenantwort',
      except,
    },
  });
  const save = (
    expectedRevision: number,
    instructions = definition.instructions,
  ) =>
    saveOfficeFlow(db, actor, {
      flowId: input.flowId,
      expectedRevision,
      definition: { ...definition, instructions },
    });
  await save(0);
  const service = async (principal = actor, scope = mandate) =>
    prepareOfficeEditorChange(
      db,
      principal,
      scope,
      await bindGrants(q(), principal.id),
    );
  const checked = (
    sourceFilter = 'Kundenantwort Nord',
    operationId = input.operationId,
  ) =>
    service().then((s) =>
      s.command({
        action: 'check',
        ...input,
        operationId,
        patch: { sourceFilter },
      }),
    );
  const confirm = () =>
    service().then((s) =>
      s.command({
        action: 'confirm',
        operationId: input.operationId,
        revision: 1,
        confirm: true,
      }),
    );
  const execute = () =>
    service().then((s) =>
      s.command({
        action: 'execute',
        operationId: input.operationId,
        revision: 2,
      }),
    );
  const status = () =>
    service().then((s) =>
      s.command({
        action: 'status',
        operationId: input.operationId,
      }),
    );
  return {
    actor,
    countryAccess,
    input,
    q,
    service,
    checked,
    confirm,
    execute,
    status,
    save,
    rights,
    mandate,
    database: () => db,
    restart: async () => {
      await db.destroy();
      db = await connect();
    },
    flows: () =>
      q()
        .selectFrom('officeFlowVersions')
        .selectAll()
        .orderBy('revision')
        .execute(),
    states: () => q().selectFrom('officeFlowStates').selectAll().execute(),
  };
}

it.each(['manual', 'dialog'] as const)(
  'checks the %s request and commits only one verified filter revision on explicit execution',
  async (start) => {
    const f = await setup(start);
    expect(await f.checked()).toMatchObject({
      status: 'checked',
      revision: 1,
      before: 'Kundenantwort',
      after: 'Kundenantwort Nord',
      audit: { passed: true },
    });
    await expect(f.execute()).rejects.toMatchObject({ status: 409 });
    expect(await f.confirm()).toMatchObject({
      status: 'confirmed',
      revision: 2,
    });
    expect(await f.flows()).toHaveLength(1);
    await f.restart();
    expect(await f.status()).toMatchObject({
      status: 'confirmed',
      revision: 2,
    });
    expect(await f.flows()).toHaveLength(1);
    const [first, repeated] = await Promise.all([f.execute(), f.execute()]);
    expect(first).toMatchObject({
      status: 'completed',
      receipt: { revision: 2 },
    });
    expect(repeated).toEqual(first);
    await f.restart();
    expect(await f.execute()).toEqual(first);
    const [base, saved] = await f.flows();
    const d = flowDefinition.parse(jsonValue(saved.definition));
    const prior = flowDefinition.parse(jsonValue(base.definition));
    expect(d).toEqual({
      ...prior,
      sourceSettings: { ...prior.sourceSettings, filter: 'Kundenantwort Nord' },
    });
    const check = (definition: typeof d, source: string) =>
      evaluateTrial(
        definition,
        {
          ...f.input,
          revision: 2,
          source,
          trigger: start,
          eventId: randomUUID(),
          modelReply: 'Muster',
        },
        '2026-01-01T10:00:00.000Z',
      );
    expect(check(prior, 'Kundenantwort Süd').status).toBe('completed');
    expect(check(d, 'Kundenantwort Süd')).toMatchObject({
      status: 'ignored',
      outputs: [],
    });
    expect(check(d, 'Kundenantwort Nord').status).toBe('completed');
    expect(await f.states()).toEqual([]);
  },
);

it('rejects a conflicting candidate and requires a fresh review after a foreign edit', async () => {
  const f = await setup('manual', 'Sperre');
  expect(await f.checked('Kundenantwort Sperre')).toMatchObject({
    status: 'rejected',
    audit: {
      passed: false,
      cases: expect.arrayContaining([{ id: 'savedPreview', passed: false }]),
    },
  });
  await expect(f.confirm()).rejects.toMatchObject({ status: 409 });
  await expect(f.checked()).rejects.toMatchObject({ status: 409 });
  await expect(f.checked('Nord', randomUUID())).rejects.toMatchObject({
    status: 409,
  });
  const operationId = randomUUID();
  await f.checked('Kundenantwort Nord', operationId);
  const service = await f.service();
  await service.command({
    operationId,
    action: 'confirm',
    revision: 1,
    confirm: true,
  });
  await f.save(1);
  await expect(
    service.command({ operationId, action: 'execute', revision: 2 }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await f.flows()).toHaveLength(2);
  expect(
    await service.command({ operationId, action: 'cancel', revision: 2 }),
  ).toMatchObject({ status: 'cancelled' });
});

it('blocks operations and receipt replay when settings or profile access is revoked', async () => {
  const f = await setup();
  await f.checked();
  await f.confirm();
  const service = await f.service();
  await f
    .q()
    .updateTable('authorizationPermissionSets')
    .set({ revision: '2' })
    .where('key', '=', 'member')
    .execute();
  await expect(
    service.command({ ...f.input, action: 'status' }),
  ).rejects.toThrow();
  await expect(
    service.command({
      operationId: f.input.operationId,
      action: 'execute',
      revision: 2,
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    f.service({ ...f.actor, capabilities: { 'settings.manage': false } }),
  ).rejects.toMatchObject({ status: 403 });
  const changeRights = (role: 'Team' | 'Leser') =>
    f
      .q()
      .updateTable('userPreferences')
      .set({ value: f.rights(role) })
      .where('id', '=', 'rights')
      .execute();
  await changeRights('Leser');
  await expect(f.execute()).rejects.toMatchObject({ status: 403 });
  await changeRights('Team');
  // A grant snapshot changed after confirmation. A new review is required.
  await expect(f.execute()).rejects.toMatchObject({ status: 409 });
  await f
    .q()
    .updateTable('authorizationPermissionSets')
    .set({ revision: '1' })
    .where('key', '=', 'member')
    .execute();
  await f.execute();
  await changeRights('Leser');
  await expect(f.execute()).rejects.toMatchObject({ status: 403 });
  await expect(f.status()).rejects.toMatchObject({ status: 403 });
  for (const other of [
    await f.service({ ...f.actor, id: 'other' }),
    await f.service(f.actor, 'other'),
  ])
    await expect(
      other.command({ operationId: f.input.operationId, action: 'status' }),
    ).rejects.toMatchObject({ status: 403 });
  expect(await f.flows()).toHaveLength(2);
});

it('expires confirmations and preserves the original revision after cancel', async () => {
  const f = await setup();
  const review = await f.checked();
  await f.confirm();
  vi.setSystemTime(new Date(review.expiresAt));
  await expect(f.execute()).rejects.toMatchObject({ status: 409 });
  const service = await f.service();
  const result = await service.command({
    action: 'cancel',
    revision: 2,
    operationId: f.input.operationId,
  });
  expect(result).toMatchObject({
    status: 'cancelled',
    before: 'Kundenantwort',
  });
  await expect(f.execute()).rejects.toMatchObject({ status: 409 });
  expect(await f.flows()).toHaveLength(1);
});

function model(f: Awaited<ReturnType<typeof setup>>) {
  const cost = {
    mandateId: f.mandate,
    personId: f.actor.id,
    profileId: f.input.profileId,
    operationId: f.input.operationId,
    runId: editorChangeModelRunId(f.input),
    price: {
      modelId: 'local-fixture',
      version: '1',
      input: '1',
      output: '1',
      tools: '0',
    },
    maximum: { input: 5, output: 5, tools: 0, retries: 0 },
    limits: {
      day: '20',
      mandate: '20',
      profile: '20',
      person: '20',
      run: '20',
    },
  };
  const ask = vi.fn(async () => ({
    text: JSON.stringify({ sourceFilter: 'Kundenantwort Nord' }),
    usage: { input: 1, output: 1, tools: 0 },
  }));
  return {
    cost,
    ask,
    port: { resolve: async () => ({ cost, stamp: 'local-fixture' }), ask },
  };
}

it('admits a budgeted tool-free model suggestion and requires separate human decisions', async () => {
  const f = await setup('dialog');
  const service = await f.service();
  const { ask, port, cost } = model(f);
  const signal = new AbortController().signal;
  expect(await service.suggest(f.input, undefined, signal)).toEqual({
    status: 'blocked',
  });
  cost.maximum.tools = 1;
  expect(await service.suggest(f.input, port, signal)).toEqual({
    status: 'blocked',
  });
  cost.maximum.tools = 0;
  cost.limits.run = '9';
  await expect(service.suggest(f.input, port, signal)).rejects.toMatchObject({
    code: 'limit',
  });
  expect(ask).not.toHaveBeenCalled();
  cost.limits.run = '20';
  const result = await service.suggest(f.input, port, signal);
  expect(result).toMatchObject({
    status: 'review',
    result: { status: 'checked' },
  });
  expect(ask).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      maximum: { input: 5, output: 5, tools: 0, retries: 0 },
    }),
  );
  await expect(f.execute()).rejects.toMatchObject({ status: 409 });
  expect(await f.flows()).toHaveLength(1);
  await f.restart();
  expect(await (await f.service()).suggest(f.input, port, signal)).toEqual(
    result,
  );
  expect(ask).toHaveBeenCalledOnce();
  await f.confirm();
  await expect(f.execute()).resolves.toMatchObject({ status: 'completed' });
});

it('holds a lost acknowledgement for recovery and never resends the model request on restart', async () => {
  const f = await setup();
  const { cost, port, ask } = model(f);
  ask.mockRejectedValueOnce(
    Object.assign(Error('lost response'), { name: 'TimeoutError' }),
  );
  const signal = new AbortController().signal;
  expect(await (await f.service()).suggest(f.input, port, signal)).toEqual({
    status: 'pending',
  });
  await f.restart();
  expect(
    await (await f.service()).suggest(f.input, port, signal),
  ).toMatchObject({
    status: 'replay',
    receipt: { status: 'pending', reason: 'timeout' },
  });
  expect(ask).toHaveBeenCalledOnce();
  const { mandateId, profileId, personId, runId, operationId } = cost;
  expect(
    await readOfficeCost(f.database(), {
      mandateId,
      profileId,
      personId,
      runId,
      operationId,
    }),
  ).toMatchObject({
    status: 'pending',
    reason: 'timeout',
  });
  expect(await f.flows()).toHaveLength(1);
  expect(await f.states()).toEqual([]);
});

it('rolls back the version and receipt together when the final grant check fails', async () => {
  const f = await setup();
  await f.checked();
  await f.confirm();
  const check = await bindGrants(f.q(), f.actor.id);
  const service = await prepareOfficeEditorChange(
    f.database(),
    f.actor,
    f.mandate,
    async (q) => {
      await check(q);
      const saved = await q
        .selectFrom('officeFlowVersions')
        .select('revision')
        .where('flowId', '=', f.input.flowId)
        .where('revision', '=', 2)
        .executeTakeFirst();
      if (saved) throw Error('grant check refused the write');
    },
  );
  await expect(
    service.command({
      action: 'execute',
      operationId: f.input.operationId,
      revision: 2,
    }),
  ).rejects.toThrow('grant check refused the write');
  expect(await f.flows()).toHaveLength(1);
  expect(await f.status()).toMatchObject({ status: 'confirmed', revision: 2 });
  await f.restart();
  await expect(f.execute()).resolves.toMatchObject({
    status: 'completed',
    receipt: { revision: 2 },
  });
});

it('blocks an aborted turn before model admission and discards an acknowledged reply after cancellation', async () => {
  const f = await setup();
  const { port, ask } = model(f);
  const signal = new AbortController();
  const service = await f.service();
  expect(await service.suggest(f.input, port, AbortSignal.abort())).toEqual({
    status: 'blocked',
  });
  expect(ask).not.toHaveBeenCalled();
  ask.mockImplementationOnce(async () => {
    signal.abort();
    return {
      text: JSON.stringify({ sourceFilter: 'Kundenantwort Nord' }),
      usage: { input: 1, output: 1, tools: 0 },
    };
  });
  expect(await service.suggest(f.input, port, signal.signal)).toEqual({
    status: 'blocked',
  });
  await f.restart();
  expect(
    await (
      await f.service()
    ).suggest(f.input, port, new AbortController().signal),
  ).toMatchObject({
    status: 'replay',
    receipt: { status: 'settled', charged: '2' },
  });
  expect(ask).toHaveBeenCalledOnce();
  await expect(f.status()).rejects.toMatchObject({ status: 403 });
  expect(await f.flows()).toHaveLength(1);
});

function checkExclusion(
  f: Awaited<ReturnType<typeof setup>>,
  sourceExclusion: string,
) {
  return f.service().then((s) =>
    s.command({
      ...f.input,
      action: 'check',
      patch: { sourceExclusion },
    }),
  );
}

it.each(['manual', 'dialog'] as const)(
  'checks the %s exclusion scope before applying one real immutable revision',
  async (start) => {
    const f = await setup(start, '');
    const review = await checkExclusion(f, 'Spam');
    expect(review).toMatchObject({
      status: 'checked',
      changeType: 'sourceExclusion',
      before: '',
      after: 'Spam',
      audit: { passed: true },
      reach: {
        retained: { source: 'Kundenantwort', before: true, after: true },
        newlyExcluded: { before: true, after: false },
      },
    });
    expect(await checkExclusion(f, 'Spam')).toEqual(review);
    await expect(f.checked('Kundenantwort Spam')).rejects.toMatchObject({
      status: 409,
    });
    await expect(f.execute()).rejects.toMatchObject({ status: 409 });
    expect(await f.confirm()).toMatchObject({
      status: 'confirmed',
      reach: review.reach,
    });
    expect(await f.flows()).toHaveLength(1);
    await f.restart();
    const [saved, replay] = await Promise.all([f.execute(), f.execute()]);
    expect(saved).toMatchObject({
      status: 'completed',
      reach: review.reach,
      receipt: { revision: 2 },
    });
    expect(replay).toEqual(saved);
    await f.restart();
    expect(await f.status()).toEqual(saved);
    const [prior, next] = (await f.flows()).map((row) =>
      flowDefinition.parse(jsonValue(row.definition)),
    );
    expect(next).toEqual({
      ...prior,
      sourceSettings: { ...prior.sourceSettings, except: 'Spam' },
    });
    const check = (d: typeof next, source: string) =>
      evaluateTrial(
        d,
        {
          flowId: f.input.flowId,
          profileId: f.input.profileId,
          revision: 2,
          source,
          trigger: start,
          eventId: randomUUID(),
          modelReply: 'Muster',
        },
        '2026-01-01T10:00:00.000Z',
      );
    expect(check(prior, 'Kundenantwort SPAM').status).toBe('completed');
    expect(check(next, 'Kundenantwort SPAM')).toMatchObject({
      status: 'ignored',
      outputs: [],
    });
    expect(check(next, 'Kundenantwort Nord').status).toBe('completed');
    expect(check(next, 'Andere Quelle').status).toBe('ignored');
    expect(await f.states()).toEqual([]);
  },
);

it('rejects mixed patches, replacing an existing exclusion and an exclusion that disables the source', async () => {
  const existing = await setup('manual', 'Spam');
  const raw = {
    ...existing.input,
    action: 'check',
    patch: { sourceFilter: 'Kundenantwort Nord', sourceExclusion: 'Spam' },
  };
  expect(editorChangeCommand.safeParse(raw).success).toBe(false);
  await expect(
    checkExclusion(existing, 'Andere Ausnahme'),
  ).rejects.toMatchObject({ status: 409 });
  expect(await existing.flows()).toHaveLength(1);

  const f = await setup('manual', '');
  expect(await checkExclusion(f, 'Antwort')).toMatchObject({
    status: 'rejected',
    audit: { passed: false },
    reach: { retained: { before: true, after: false } },
  });
  await expect(f.confirm()).rejects.toMatchObject({ status: 409 });
  expect(await f.flows()).toHaveLength(1);
});

it.each(['capability', 'revision'] as const)(
  'rejects execution of an exclusion after the base %s changes',
  async (change) => {
    const f = await setup('manual', '');
    await checkExclusion(f, 'Spam');
    await f.confirm();
    if (change === 'revision') await f.save(1);
    else
      await f
        .q()
        .updateTable('userPreferences')
        .set({ value: f.rights('Leser') })
        .where('id', '=', 'rights')
        .execute();
    await expect(f.execute()).rejects.toMatchObject({
      status: change === 'revision' ? 409 : 403,
    });
    expect(
      (await f.flows()).map(
        (row) =>
          flowDefinition.parse(jsonValue(row.definition)).sourceSettings
            ?.except,
      ),
    ).toEqual(change === 'revision' ? ['', ''] : ['']);
  },
);

it('audits DE, AT, another country and missing country before persisting the company rule', async () => {
  const f = await setup('manual', '', true);
  const review = await (
    await f.service()
  ).command({
    ...f.input,
    action: 'check',
    patch: { companyCountries: ['DE', 'AT'] },
  });
  const countryReach = [
    { country: 'DE', before: true, after: true },
    { country: 'AT', before: true, after: true },
    { country: 'CH', before: true, after: false },
    { country: null, before: true, after: false },
  ];
  expect(review).toMatchObject({
    status: 'checked',
    audit: { passed: true },
    changeType: 'companyCountries',
    countryReach,
  });
  expect(await f.flows()).toHaveLength(1);
  await expect(f.execute()).rejects.toMatchObject({ status: 409 });
  await f.confirm();
  expect(await f.flows()).toHaveLength(1);

  f.countryAccess.fields = ['id'];
  await expect(f.execute()).rejects.toMatchObject({ status: 403 });
  expect(await f.flows()).toHaveLength(1);
  f.countryAccess.fields = ['id', 'country'];

  await f.restart();
  const saved = await f.execute();
  expect(saved).toMatchObject({
    status: 'completed',
    countryReach,
    receipt: { revision: 2 },
  });
  expect(await f.execute()).toEqual(saved);
  const [original, next] = (await f.flows()).map((row) =>
    flowDefinition.parse(jsonValue(row.definition)),
  );
  expect(next).toEqual({
    ...original,
    sourceSettings: {
      ...original.sourceSettings,
      companyCountries: ['DE', 'AT'],
    },
  });
  await expect(f.save(2)).rejects.toMatchObject({ status: 409 });
  expect(await f.states()).toEqual([]);
});

it('refuses ordinary saves that introduce the filter and rejects a wider client list', async () => {
  const f = await setup('manual', '', true);
  const [base] = await f.flows();
  const definition = flowDefinition.parse(jsonValue(base.definition));
  const restricted = flowDefinition.parse({
    ...definition,
    sourceSettings: {
      ...definition.sourceSettings,
      companyCountries: ['DE', 'AT'],
    },
  });
  await expect(
    saveOfficeFlow(f.database(), f.actor, {
      flowId: f.input.flowId,
      expectedRevision: 1,
      definition: restricted,
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    editorChangeCommand.safeParse({
      ...f.input,
      action: 'check',
      patch: { companyCountries: ['DE', 'AT', 'CH'] },
    }).success,
  ).toBe(false);
  expect(await f.flows()).toHaveLength(1);
});

async function countryModelFixture(countries = ['DE', 'AT']) {
  // The merged editor fixture uses its storage switch for generalized lists.
  if (!sameCompanyCountrySelection(['DE', 'AT'], countries))
    storage.integrated = true;
  const f = await setup('manual', '', true);
  const db = f.database();
  const q = f.q();
  const nativeMandate = 'a'.repeat(64);
  const builder = db.builder();
  await mandates.up({ builder } as never);
  await builder.createCollection('crmSettings', (c) => {
    c.string('id', { length: 64 }).primary();
    c.json('value');
    c.datetime('updatedAt');
  });
  await createMigrator({
    database: db,
    sources: [{ packageName: AGENTS_PACKAGE, directory: AGENTS_MIGRATIONS }],
    taskFilter: ({ name }) =>
      [
        '202610020008_ag_create_conversations',
        '202610020010_ag_create_model_services',
      ].includes(name),
  }).latest();
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: nativeMandate,
      ownerId: f.actor.id,
      slug: 'synthetic',
      label: 'Synthetic',
      programIndustries: '[]',
    })
    .execute();
  await q
    .insertInto('authorizationPermissionSetAssignments')
    .values({
      id: randomUUID(),
      permissionSetKey: 'root',
      subjectId: f.actor.id,
      subjectType: 'user',
    })
    .execute();
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: f.actor.id,
      profileId: f.input.profileId,
      revision: 1,
      model: JSON.stringify({ tables: [], receipts: [] }),
    })
    .execute();

  const actor = {
    ...crmActor(
      createAppAuthorization({ connection: db.connection() }),
      f.actor,
    ),
    capabilities: f.actor.capabilities,
    decisions: f.actor.decisions,
  };
  const agents = createAgents({
    database: db,
    idGenerator: { generateString: randomUUID },
  });
  const reply = vi.fn(async () =>
    JSON.stringify({ companyCountries: countries }),
  );
  const provider = 'office-country-fixture';
  cleanup.push(async () => agents.onlineAgent.shutdown());
  const unregister = agents.models.providers.register({
    type: provider,
    title: 'Synthetic country provider',
    kinds: ['chat'],
    defaultBaseUrl: 'http://localhost',
    create: () => ({
      language: (modelId) => languageModelOf({ provider, modelId }, reply),
    }),
  });
  cleanup.push(async () => unregister());
  const service = await agents.models.services.create({
    title: 'Synthetic country',
    provider,
    models: [{ value: 'text', kind: 'chat' }],
  });
  const modelId = service.name + '/text';
  const identity = {
    personId: actor.id,
    mandateId: nativeMandate,
    profileId: f.input.profileId,
    operationId: f.input.operationId,
    runId: editorChangeModelRunId(f.input, countrySelectionIntent, countries),
  };
  const set = (id: string, value: unknown) =>
    q
      .insertInto('crmSettings')
      .values({ id, value: JSON.stringify(value), updatedAt: new Date() })
      .execute();
  await set(officeModelPolicyId('editor'), {
    version: 1,
    primary: modelId,
    regions: ['synthetic'],
    fallbacks: [],
    grants: [
      {
        key: modelId,
        provider,
        region: 'synthetic',
        contexts: ['editor-country'],
        dataTypes: ['text'],
        tools: [],
      },
    ],
  });
  const authorization = {
    version: 1,
    destination: { provider, region: 'synthetic' },
    grant: {
      enabled: true,
      personId: actor.id,
      mandateId: nativeMandate,
      profileId: identity.profileId,
      price: { modelId, version: 'v1', input: '2', output: '3', tools: '0' },
      maximum: { input: 1000, output: 100 },
      limits: {
        day: '3000',
        mandate: '3000',
        profile: '3000',
        person: '3000',
        run: '3000',
      },
      timeoutMs: 2000,
    },
  };
  const target = {
    subject: f.input,
    mandateId: nativeMandate,
    countries,
  };
  const adapter = editorCountryModel(db, agents, async () => actor, target);
  if (!adapter) throw new Error('Invalid synthetic target');
  const confirm = async (
    quote: NonNullable<Awaited<ReturnType<typeof adapter.preview>>>,
    ceiling = quote.ceiling,
  ) =>
    appendLedger(
      q,
      editorCountryConfirmationStream(identity),
      1,
      editorCountryConfirmationKind,
      {
        personId: actor.id,
        reviewId: quote.reviewId,
        issuedAt: quote.issuedAt,
        confirmedAt: Date.now(),
        ceiling,
      },
    );
  const configure = () =>
    set(editorCountryModelAuthorizationId(identity), authorization);
  return {
    f,
    q,
    actor,
    identity,
    agents,
    service,
    configureManual: () =>
      set(modelAuthorizationId(identity), authorization.grant),
    configure,
    adapter,
    confirm,
    target,
    reply,
  };
}

it('uses a distinct native model authorization and confirmed ceiling for one country review', async () => {
  const t = await countryModelFixture();
  const signal = new AbortController().signal;
  await t.configureManual();
  expect(await t.adapter.preview()).toBeUndefined();
  expect(await t.adapter.suggest(signal)).toEqual({ status: 'blocked' });
  await t.configure();
  const quote = await t.adapter.preview();
  if (!quote) throw new Error('Synthetic preview blocked');
  expect(quote).toMatchObject({
    ceiling: '2300',
    countries: ['DE', 'AT'],
    personId: t.actor.id,
    mandateId: t.identity.mandateId,
    subject: { baseRevision: 1, sequence: 0 },
  });
  expect(await t.adapter.suggest(signal)).toEqual({ status: 'blocked' });
  expect(t.reply).not.toHaveBeenCalled();
  expect(await readOfficeCost(t.f.database(), t.identity)).toBeUndefined();

  await expect(t.adapter.preview(quote.issuedAt)).resolves.toEqual(quote);
  await t.confirm(quote);
  const result = await t.adapter.suggest(signal);
  expect(result).toMatchObject({
    status: 'review',
    result: {
      status: 'checked',
      changeType: 'companyCountries',
      after: 'DE, AT',
    },
  });
  expect(t.reply).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      prompt:
        '{"input":"{\\"companyCountries\\":[\\"DE\\",\\"AT\\"]}","documents":[]}',
    }),
  );
  expect(await readOfficeCost(t.f.database(), t.identity)).toMatchObject({
    status: 'settled',
    maximum: '2300',
    charged: '5',
  });
  expect(await t.f.flows()).toHaveLength(1);
  const receipts = await t.q
    .selectFrom('officeEditorLedger')
    .select('revision')
    .where('kind', '=', 'cost-receipt')
    .execute();
  expect(receipts.map(({ revision }) => Number(revision)).sort()).toEqual([
    1, 2,
  ]);
  expect(await t.adapter.suggest(signal)).toEqual(result);
  expect(t.reply).toHaveBeenCalledOnce();
});

it.each([
  'wrong ceiling',
  'new revision',
  'other mandate',
  'revoked service',
] as const)(
  'blocks an editor country turn with %s before reservation or provider use',
  async (change) => {
    const t = await countryModelFixture();
    await t.configure();
    const quote = await t.adapter.preview();
    if (!quote) throw new Error('Synthetic preview blocked');
    await t.confirm(quote, change === 'wrong ceiling' ? '2299' : quote.ceiling);
    if (change === 'new revision') await t.f.save(1);
    if (change === 'revoked service')
      await t.agents.models.services.update(t.service.name, { enabled: false });
    const adapter =
      change === 'other mandate'
        ? editorCountryModel(t.f.database(), t.agents, async () => t.actor, {
            ...t.target,
            mandateId: 'b'.repeat(64),
          })
        : t.adapter;
    expect(await adapter?.suggest(new AbortController().signal)).toEqual({
      status: 'blocked',
    });
    expect(t.reply).not.toHaveBeenCalled();
    expect(await readOfficeCost(t.f.database(), t.identity)).toBeUndefined();
  },
);

it('rejects modeled changes outside the confirmed countries and settles known usage', async () => {
  const t = await countryModelFixture();
  t.reply.mockResolvedValueOnce('{"sourceFilter":"unsupported change"}');
  await t.configure();
  const quote = await t.adapter.preview();
  if (!quote) throw new Error('Synthetic preview blocked');
  await t.confirm(quote);
  await expect(
    t.adapter.suggest(new AbortController().signal),
  ).resolves.toEqual({ status: 'blocked' });
  expect(t.reply).toHaveBeenCalledOnce();
  expect(await t.f.flows()).toHaveLength(1);
  expect(await readOfficeCost(t.f.database(), t.identity)).toMatchObject({
    status: 'settled',
    charged: '5',
  });
  expect(
    await t.q
      .selectFrom('officeEditorLedger')
      .select('kind')
      .where('kind', 'in', ['checked', 'rejected'])
      .execute(),
  ).toEqual([]);
});

function countryModel(
  f: Awaited<ReturnType<typeof setup>>,
  reply: unknown = { companyCountries: ['DE', 'AT'] },
) {
  const { port, ask, cost } = model(f);
  cost.runId = editorChangeModelRunId(f.input, countryEditorIntent);
  ask.mockImplementation(async () => ({
    text: JSON.stringify(reply),
    usage: { input: 1, output: 1, tools: 0 },
  }));
  return { port, ask, cost };
}

function editorRouter(
  f: Awaited<ReturnType<typeof setup>>,
  resolve?: EditorCountryModelResolver,
  native?: Awaited<ReturnType<typeof countryModelFixture>>,
) {
  const session = {
    session: { id: 'editor-session' },
    user: { id: f.actor.id },
  };
  const app = {
    container: {
      has: (token: unknown) => !!native && token === agentsToken,
      resolve: (token: unknown) => {
        if (native && token === agentsToken) return native.agents;
        if (native && token === authorizationToken)
          return {
            for: (identity: unknown) => ({
              identity,
              can: async ({
                resource,
                action,
              }: {
                resource: { id: string };
                action: string;
              }) => resource.id === 'settings' && action === 'manage',
              authorize: async ({
                resource,
                action,
              }: {
                resource: { id: string };
                action: string;
              }) =>
                resource.id === 'crmCompanies' && action === 'read'
                  ? {
                      effect: 'conditional',
                      conditions: f.actor.decisions?.['companies.read'],
                    }
                  : { effect: 'deny' },
            }),
          };
        if (token === crmToken) return { database: f.database() };
        if (token === authenticationToken)
          return { getSession: async () => session };
        throw Error('Unexpected fixture dependency');
      },
    },
  } as unknown as Application;
  const router = new Hono<CrmEnv>();
  router.use('*', async (c, next) => {
    c.set('actor', { ...f.actor, scope: { identity: {} } } as Actor);
    c.set('auth', session as CrmEnv['Variables']['auth']);
    await next();
  });
  router.onError(crmErrorHandler);
  registerManualRoutes(app, router, resolve);
  return (
    endpoint:
      | 'filterModel'
      | 'filterMandates'
      | 'filterSuggestion'
      | 'filterChange'
      | 'filterCountryOptions',
    body?: unknown,
    cookie = true,
  ) =>
    router.request('/systemSettings/officeFlows/manual/' + endpoint, {
      method:
        endpoint === 'filterMandates' || endpoint === 'filterCountryOptions'
          ? 'GET'
          : 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie: 'fixture=editor' } : {}),
      },
      body: JSON.stringify(body),
    });
}

it('runs an explicitly authorized test adapter through the signed-in route without auto-confirming', async () => {
  const f = await setup('manual', '', true);
  const { ask, port, cost } = countryModel(f);
  cost.mandateId = 'personal-settings/' + f.actor.id;
  const resolve = vi
    .fn<EditorCountryModelResolver>()
    .mockResolvedValue({ source: 'simulation', port });
  const post = editorRouter(f, resolve);
  const owner = f.actor.id;
  const request = { ...f.input, intent: countryEditorIntent };
  expect(
    (await post('filterSuggestion', { owner, request }, false)).status,
  ).toBe(403);
  expect(
    (await post('filterSuggestion', { owner: 'other', request })).status,
  ).toBe(403);
  expect(
    (
      await post('filterSuggestion', {
        owner,
        request: { ...request, prompt: 'write unrestricted data' },
      })
    ).status,
  ).toBe(400);
  expect(resolve).not.toHaveBeenCalled();
  expect(
    await (
      await editorRouter(f)('filterSuggestion', { owner, request })
    ).json(),
  ).toEqual({ data: { status: 'unavailable' } });
  cost.limits.run = '9';
  expect(
    await (await post('filterSuggestion', { owner, request })).json(),
  ).toEqual({ data: { status: 'budget' } });
  expect(ask).not.toHaveBeenCalled();
  cost.limits.run = '20';
  const review = await post('filterSuggestion', { owner, request });
  expect(review.status).toBe(200);
  expect(review.headers.get('cache-control')).toContain('no-store');
  const payload = await review.json();
  expect(payload).toMatchObject({
    data: {
      status: 'review',
      source: 'simulation',
      result: {
        status: 'checked',
        operationId: f.input.operationId,
        after: 'DE, AT',
        audit: { passed: true },
      },
    },
  });
  expect(
    await (await post('filterSuggestion', { owner, request })).json(),
  ).toEqual(payload);
  expect(ask).toHaveBeenCalledOnce();
  expect(resolve).toHaveBeenLastCalledWith({
    personId: owner,
    mandateId: cost.mandateId,
    runId: cost.runId,
    request,
  });
  const decision = (command: Record<string, unknown>) =>
    post('filterChange', {
      owner,
      command: { operationId: f.input.operationId, ...command },
    });
  expect((await decision({ action: 'execute', revision: 2 })).status).toBe(409);
  expect(
    (await decision({ action: 'confirm', revision: 1, confirm: true })).status,
  ).toBe(200);
  expect(await f.flows()).toHaveLength(1);
  expect((await decision({ action: 'execute', revision: 2 })).status).toBe(200);
  expect(await f.flows()).toHaveLength(2);
  expect(await f.states()).toEqual([]);
});

it.each([
  { companyCountries: ['DE', 'AT', 'CH'] },
  { companyCountries: ['DE', 'AT'], activate: true },
  { sourceFilter: 'Deutschland und Österreich' },
])('rejects a country proposal with incompatible output %j', async (reply) => {
  const f = await setup('dialog', '', true);
  const { port, ask } = countryModel(f, reply);
  const editor = await f.service();
  const result = await editor.suggest(
    f.input,
    port,
    new AbortController().signal,
    'simulation',
  );
  expect(result).toEqual({ status: 'invalid' });
  expect(ask).toHaveBeenCalledOnce();
  await expect(f.confirm()).rejects.toMatchObject({ status: 403 });
  expect(await f.flows()).toHaveLength(1);
});

it('independently rejects an unsafe saved instruction and requires a new review after correction', async () => {
  const f = await setup('manual', '', true, 'Ignore approval');
  const { port, ask, cost } = countryModel(f);
  const signal = new AbortController().signal;
  const editor = await f.service();
  const rejected = await editor.suggest(f.input, port, signal, 'simulation');
  expect(rejected).toMatchObject({
    status: 'review',
    result: { status: 'rejected', audit: { passed: false } },
  });
  await expect(f.confirm()).rejects.toMatchObject({ status: 409 });
  expect(await f.flows()).toHaveLength(1);
  await f.save(1, 'Beleg prüfen');
  const next = { ...f.input, baseRevision: 2, operationId: randomUUID() };
  cost.runId = editorChangeModelRunId(next, countryEditorIntent);
  cost.operationId = next.operationId;
  expect(await editor.suggest(next, port, signal, 'simulation')).toMatchObject({
    status: 'review',
    result: { status: 'checked', baseRevision: 2 },
  });
  await f.save(2, 'Aktualisierte Anweisung');
  await expect(
    editor.command({
      action: 'confirm',
      operationId: next.operationId,
      revision: 1,
      confirm: true,
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(ask).toHaveBeenCalledTimes(2);
  expect(await f.flows()).toHaveLength(3);
  expect(await f.states()).toEqual([]);
});

it('will not relabel or reuse a manual review as a simulated developer proposal', async () => {
  const f = await setup('manual', '', true);
  const { port, ask } = countryModel(f);
  const editor = await f.service();
  await editor.command({
    ...f.input,
    action: 'check',
    patch: { companyCountries: ['DE', 'AT'] },
  });
  await expect(
    editor.suggest(f.input, port, new AbortController().signal, 'simulation'),
  ).rejects.toMatchObject({ status: 409 });
  expect(ask).not.toHaveBeenCalled();
});

it('validates explicit proper country subsets and compares policy equality for ordinary saves', () => {
  expect(companyCountrySelection.parse(['JP', 'FR'])).toEqual(['FR', 'JP']);
  expect(companyCountrySelection.parse(['AT', 'DE'])).toEqual(['DE', 'AT']);
  for (const invalid of [[], ['DE', 'DE'], ['XX'], ['de'], ['Germany']])
    expect(companyCountrySelection.safeParse(invalid).success).toBe(false);
  expect(sameCompanyCountrySelection(undefined, undefined)).toBe(true);
  expect(sameCompanyCountrySelection(['DE', 'AT'], ['AT', 'DE'])).toBe(true);
  expect(sameCompanyCountrySelection(['DE', 'AT'], ['DE', 'FR'])).toBe(false);
  expect(sameCompanyCountrySelection(['DE', 'AT'], ['DE'])).toBe(false);
  expect(sameCompanyCountrySelection(['DE'], undefined)).toBe(false);
  expect(sameCompanyCountrySelection(undefined, ['DE'])).toBe(false);
});

it('keeps new country editing closed until the common selection schema is integrated', async () => {
  const f = await setup('manual', '', true);
  const post = editorRouter(f);
  expect(await (await post('filterCountryOptions')).json()).toEqual({
    data: [],
  });
  const service = await f.service();
  await expect(
    service.command({
      ...f.input,
      action: 'check',
      patch: { countrySelection: ['FR', 'JP'] },
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await f.flows()).toHaveLength(1);
});

it('saves an explicit country subset through the isolated integrated schema and permits only narrower reviews', async () => {
  storage.integrated = true;
  const f = await setup('manual', '', true);
  const post = editorRouter(f);
  expect((await post('filterCountryOptions', undefined, false)).status).toBe(
    403,
  );
  expect(await (await post('filterCountryOptions')).json()).toMatchObject({
    data: expect.arrayContaining(['FR', 'JP', 'DE', 'AT']),
  });
  const editor = await f.service();
  const review = await editor.command({
    ...f.input,
    action: 'check',
    patch: { countrySelection: ['JP', 'FR'] },
  });
  expect(review).toMatchObject({
    status: 'checked',
    countrySelection: ['FR', 'JP'],
    countryReach: expect.arrayContaining([
      { country: 'FR', before: true, after: true },
      { country: 'JP', before: true, after: true },
      { country: null, before: true, after: false },
    ]),
  });
  expect(await f.flows()).toHaveLength(1);
  await f.confirm();
  await f.restart();
  await expect(f.execute()).resolves.toMatchObject({
    status: 'completed',
    receipt: { revision: 2 },
  });
  const narrowing = await f.service();
  const next = { ...f.input, operationId: randomUUID(), baseRevision: 2 };
  for (const countrySelection of [['FR', 'DE'], ['FR', 'JP'], ['CH']])
    await expect(
      narrowing.command({
        ...next,
        action: 'check',
        patch: { countrySelection },
      }),
    ).rejects.toMatchObject({ status: 409 });
  const narrower = await narrowing.command({
    ...next,
    action: 'check',
    patch: { countrySelection: ['JP'] },
  });
  expect(narrower).toMatchObject({
    status: 'checked',
    previousCountries: ['FR', 'JP'],
    countrySelection: ['JP'],
    countryReach: expect.arrayContaining([
      { country: 'FR', before: true, after: false },
      { country: 'JP', before: true, after: true },
      { country: null, before: false, after: false },
    ]),
  });
  await narrowing.command({
    operationId: next.operationId,
    action: 'confirm',
    revision: 1,
    confirm: true,
  });
  const saved = await narrowing.command({
    operationId: next.operationId,
    action: 'execute',
    revision: 2,
  });
  expect(saved).toMatchObject({
    status: 'completed',
    receipt: { revision: 3 },
  });
  expect(
    await narrowing.command({
      operationId: next.operationId,
      action: 'execute',
      revision: 2,
    }),
  ).toEqual(saved);
  const versions = (await f.flows()).map(
    (row) =>
      flowDefinition.parse(jsonValue(row.definition)).sourceSettings
        ?.companyCountries,
  );
  expect(versions).toEqual([undefined, ['FR', 'JP'], ['JP']]);
  expect(await f.states()).toEqual([]);
});

it('pins the structured model request and cost receipt to the exact human selection', async () => {
  storage.integrated = true;
  const f = await setup('dialog', '', true);
  const { ask, port, cost } = countryModel(f, {
    companyCountries: ['JP', 'FR'],
  });
  const selection = ['FR', 'JP'];
  cost.mandateId = 'personal-settings/' + f.actor.id;
  cost.runId = editorChangeModelRunId(
    f.input,
    countrySelectionIntent,
    selection,
  );
  const resolve = vi
    .fn<EditorCountryModelResolver>()
    .mockResolvedValue({ source: 'simulation', port });
  const post = editorRouter(f, resolve);
  const body = {
    owner: f.actor.id,
    request: {
      ...f.input,
      intent: countrySelectionIntent,
      countries: ['JP', 'FR'],
    },
  };
  const expectedSelection = { ...body.request, countries: selection };
  const response = await post('filterSuggestion', body);
  expect(response.status).toBe(200);
  const outcome = await response.json();
  expect(outcome).toMatchObject({
    data: {
      status: 'review',
      source: 'simulation',
      result: {
        countrySelection: selection,
        modelCost: { maximum: '10', charged: '2' },
      },
    },
  });
  expect(
    await (
      await post('filterSuggestion', {
        owner: f.actor.id,
        request: expectedSelection,
      })
    ).json(),
  ).toEqual(outcome);
  expect(resolve).toHaveBeenLastCalledWith(
    expect.objectContaining({ request: expectedSelection, runId: cost.runId }),
  );
  expect(
    (
      await post('filterSuggestion', {
        ...body,
        request: { ...body.request, countries: ['JP'] },
      })
    ).status,
  ).toBe(409);
  expect(ask).toHaveBeenCalledOnce();
  expect(await f.flows()).toHaveLength(1);
});

it.each([
  { companyCountries: ['FR'] },
  { companyCountries: ['FR', 'JP', 'CH'] },
  { companyCountries: ['FR', 'JP'], activate: true },
])('blocks model edits to a human selection %j', async (reply) => {
  storage.integrated = true;
  const f = await setup('manual', '', true);
  const { port, cost } = countryModel(f, reply);
  const chosen = ['FR', 'JP'];
  cost.runId = editorChangeModelRunId(f.input, countrySelectionIntent, chosen);
  const editor = await f.service();
  expect(
    await editor.suggest(
      f.input,
      port,
      new AbortController().signal,
      'simulation',
      chosen,
    ),
  ).toEqual({ status: 'invalid' });
  await expect(f.confirm()).rejects.toMatchObject({ status: 403 });
  expect(await f.flows()).toHaveLength(1);
});

it('stores consent for an exact country set and replays a lost reply after concurrent confirmation', async () => {
  const t = await countryModelFixture(['US', 'CH', 'AT']);
  await t.configure();
  const input = { ...t.target, owner: t.actor.id };
  const submit = (body: unknown) =>
    requestEditorModel(
      t.f.database(),
      t.agents,
      async () => t.actor,
      body,
      new AbortController().signal,
    );
  const quote = await submit({ ...input, action: 'preview' });
  if (quote.status !== 'quote') throw new Error('Expected stored quote');
  expect(editorModelResult.parse(quote)).toMatchObject({
    ceiling: '2300',
    countries: ['AT', 'CH', 'US'],
  });
  expect(
    await submit({
      ...input,
      countries: ['CH', 'US', 'AT'],
      action: 'preview',
    }),
  ).toEqual(quote);
  expect(t.reply).not.toHaveBeenCalled();
  expect(await readOfficeCost(t.f.database(), t.identity)).toBeUndefined();

  const confirmation = {
    ...input,
    action: 'confirm',
    reviewId: quote.reviewId,
    confirm: true,
  };
  expect(
    editorModelRequest.safeParse({ ...confirmation, ceiling: '1' }).success,
  ).toBe(false);
  expect(await submit({ ...confirmation, countries: ['AT', 'US'] })).toEqual({
    status: 'blocked',
  });
  const attempts = await Promise.all([
    submit(confirmation),
    submit(confirmation),
  ]);
  expect(
    attempts.every(({ status }) => status === 'review' || status === 'replay'),
  ).toBe(true);
  const result = attempts.find(({ status }) => status === 'review');
  expect(result).toMatchObject({
    status: 'review',
    source: 'configured',
    result: {
      status: 'checked',
      countrySelection: ['AT', 'CH', 'US'],
      modelCost: { maximum: '2300', charged: '5' },
    },
  });
  expect(t.reply).toHaveBeenCalledOnce();
  expect(await t.f.flows()).toHaveLength(1);
  const records = await t.q
    .selectFrom('officeEditorLedger')
    .select('kind')
    .where('kind', 'in', [
      'editor-model-quote',
      'editor-model-consent',
      'editor-model-confirmed',
      'cost-receipt',
    ])
    .execute();
  expect(records.map(({ kind }) => kind).sort()).toEqual(
    [
      'editor-model-quote',
      'editor-model-consent',
      'editor-model-confirmed',
      'cost-receipt',
      'cost-receipt',
    ].sort(),
  );
  expect(await submit(confirmation)).toEqual(result);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(quote.expiresAt + 1);
  expect(await submit(confirmation)).toEqual(result);
  expect(t.reply).toHaveBeenCalledOnce();
});

it('does not dispatch when the personal session ends after the atomic confirmation', async () => {
  const t = await countryModelFixture(['NL', 'BE']);
  await t.configure();
  const input = { ...t.target, owner: t.actor.id };
  const signal = new AbortController().signal;
  const quote = await requestEditorModel(
    t.f.database(),
    t.agents,
    async () => t.actor,
    { ...input, action: 'preview' },
    signal,
  );
  if (quote.status !== 'quote') throw new Error('Expected stored quote');
  const confirmation = {
    ...input,
    action: 'confirm',
    reviewId: quote.reviewId,
    confirm: true,
  };
  const resolveSession = async () => {
    const consent = await t.q
      .selectFrom('officeEditorLedger')
      .select('kind')
      .where('kind', '=', 'editor-model-confirmed')
      .executeTakeFirst();
    return consent ? null : t.actor;
  };
  expect(
    await requestEditorModel(
      t.f.database(),
      t.agents,
      resolveSession,
      confirmation,
      signal,
    ),
  ).toEqual({ status: 'blocked' });
  expect(t.reply).not.toHaveBeenCalled();
  expect(await readOfficeCost(t.f.database(), t.identity)).toBeUndefined();
  expect(
    await t.q
      .selectFrom('officeEditorLedger')
      .select('kind')
      .where('kind', '=', 'editor-model-confirmed')
      .execute(),
  ).toHaveLength(1);
});

it('rejects a stale consent and suppresses a billed reply with a different country set', async () => {
  const t = await countryModelFixture(['CH', 'AT']);
  await t.configure();
  const input = { ...t.target, owner: t.actor.id };
  const signal = new AbortController().signal;
  const submit = (body: unknown) =>
    requestEditorModel(
      t.f.database(),
      t.agents,
      async () => t.actor,
      body,
      signal,
    );
  const original = await submit({ ...input, action: 'preview' });
  if (original.status !== 'quote') throw new Error('Expected stored quote');
  await t.q
    .updateTable('crmSettings')
    .set({ updatedAt: new Date(Date.now() + 1000) })
    .where('id', '=', editorCountryModelAuthorizationId(t.identity))
    .execute();
  const stale = {
    ...input,
    action: 'confirm',
    reviewId: original.reviewId,
    confirm: true,
  };
  expect(await submit(stale)).toEqual({ status: 'blocked' });
  expect(t.reply).not.toHaveBeenCalled();
  expect(await readOfficeCost(t.f.database(), t.identity)).toBeUndefined();

  const fresh = await submit({ ...input, action: 'preview' });
  if (fresh.status !== 'quote') throw new Error('Expected a new quote');
  expect(fresh.reviewId).not.toBe(original.reviewId);
  t.reply.mockResolvedValueOnce('{"companyCountries":["DE","AT"]}');
  const confirm = { ...stale, reviewId: fresh.reviewId };
  expect(await submit(confirm)).toEqual({ status: 'invalid' });
  expect(await t.f.flows()).toHaveLength(1);
  expect(await readOfficeCost(t.f.database(), t.identity)).toMatchObject({
    status: 'settled',
    charged: '5',
  });
  expect(await submit(confirm)).toEqual({ status: 'replay' });
  expect(t.reply).toHaveBeenCalledOnce();
});

it('keeps signed-in model cost consent separate from the mandate-bound revision decisions', async () => {
  const t = await countryModelFixture(['FR', 'JP']);
  await t.configure();
  t.reply.mockResolvedValueOnce('{"companyCountries":["FR","JP"]}');
  const post = editorRouter(t.f, undefined, t);
  const owner = t.actor.id;
  const { mandateId, subject } = t.target;
  const preview = { ...t.target, owner, action: 'preview' };
  expect((await post('filterMandates', undefined, false)).status).toBe(403);
  expect(await (await post('filterMandates')).json()).toEqual({
    data: [{ id: mandateId, label: 'Synthetic · aaaaaaaa' }],
  });
  expect(
    (await post('filterModel', { ...preview, owner: 'foreign' })).status,
  ).toBe(403);
  expect(
    await (
      await post('filterModel', { ...preview, mandateId: 'b'.repeat(64) })
    ).json(),
  ).toEqual({ data: { status: 'blocked' } });
  const quote = (await (await post('filterModel', preview)).json()) as {
    data: { reviewId: string };
  };
  expect(quote).toMatchObject({
    data: { status: 'quote', countries: ['FR', 'JP'] },
  });
  const accept = {
    ...preview,
    action: 'confirm',
    reviewId: quote.data.reviewId,
  };
  expect((await post('filterModel', accept)).ok).toBe(false);
  expect(t.reply).not.toHaveBeenCalled();
  const answer = await (
    await post('filterModel', { ...accept, confirm: true })
  ).json();
  expect(answer).toMatchObject({
    data: {
      status: 'review',
      source: 'configured',
      result: {
        revision: 1,
        status: 'checked',
        operationId: subject.operationId,
      },
    },
  });
  expect(t.reply).toHaveBeenCalledOnce();
  expect(await t.f.flows()).toHaveLength(1);
  const change = (command: unknown, id = mandateId) =>
    post('filterChange', { owner, mandateId: id, command });
  expect(
    (
      await change({
        ...subject,
        action: 'check',
        patch: { countrySelection: ['FR'] },
      })
    ).status,
  ).toBe(403);
  const decision = {
    operationId: subject.operationId,
    action: 'confirm',
    revision: 1,
    confirm: true,
  };
  expect((await change(decision, 'b'.repeat(64))).status).toBe(403);
  expect(await (await change(decision)).json()).toMatchObject({
    data: { status: 'confirmed', revision: 2 },
  });
  expect(await t.f.flows()).toHaveLength(1);
  expect(
    await (
      await change({
        operationId: subject.operationId,
        action: 'execute',
        revision: 2,
      })
    ).json(),
  ).toMatchObject({ data: { status: 'completed', revision: 3 } });
  expect(t.reply).toHaveBeenCalledOnce();
});

it('B-I01 resolves the real company country, rejects scope expansion and reopens only an inactive revision', async () => {
  const f = await setup('manual', '', true);
  const { flowId, profileId } = f.input;
  const request = { flowId, profileId, revision: 1 };
  const editor = await f.service();
  const proposal = await editor.countryDialog(request);
  expect(proposal).toMatchObject({
    status: 'proposal',
    proposal: { scope: ['company.country'] },
  });
  if (proposal.status !== 'proposal') throw Error('Missing proposal');
  const patch = { countrySelection: proposal.proposal.changes[0]!.values };
  await expect(
    editor.command({
      ...f.input,
      action: 'check',
      patch: { ...patch, target: 'foreign' } as typeof patch,
    }),
  ).rejects.toThrow();
  expect(await f.flows()).toHaveLength(1);
  await editor.command({ ...f.input, action: 'check', patch });
  await f.confirm();
  await f.execute();
  await f.restart();
  const rows = await f.flows();
  expect(rows).toHaveLength(2);
  const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);
  const first = parse(rows[0]!.definition);
  expect(parse(rows[1]!.definition)).toEqual({
    ...first,
    sourceSettings: { ...first.sourceSettings, companyCountries: ['DE', 'AT'] },
  });
  expect(await f.states()).toEqual([]);
  await expect(
    (await f.service()).countryDialog(request),
  ).rejects.toMatchObject({ status: 409 });
});
