import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { createTestDatabase } from '@nocobase/app-testing/server';
import type { Row } from '@nocobase/db';
import { afterEach, expect, it, vi } from 'vitest';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { trialRules } from '../../server/providers/crm/office-flow-rules.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { reviewOfficeInstructions } from '../../server/providers/crm/office-instruction-review.js';
import {
  manualRequest,
  officeManualContext,
} from '../../server/providers/crm/office-manual-context.js';
import type { ProfileRule } from '../../server/providers/crm/office-profile-rules.js';

const at = '2026-01-01T10:00:00.000Z';
const ownerId = 'synthetic-operator';
const profileId = randomUUID();
const flowId = randomUUID();
const companies = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const databases: Awaited<ReturnType<typeof createTestDatabase>>[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  for (const db of databases.splice(0)) await db.destroy();
});

function rule(
  kind: ProfileRule['kind'],
  key: string,
  value: string,
  changes: Partial<ProfileRule> = {},
): ProfileRule {
  return {
    id: randomUUID(),
    kind,
    key,
    value,
    source: 'Synthetische Redaktion',
    scope: 'general',
    customerId: '',
    priority: 1,
    approved: true,
    until: '',
    ...changes,
  };
}
const customer = (companyId: string) =>
  ({ scope: 'customer', customerId: companyId }) as const;

async function fixture(
  rules: ProfileRule[],
  selected?: string[],
  instruction = 'Prüfe die freigegebenen Firmenangaben.',
) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false').stubEnv(
    'OFFICE_ACQUISITION_IMPORT',
    '0',
  );
  const db = await createTestDatabase();
  databases.push(db);
  const builder = db.database.builder();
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
    crmCompanies: ['id', 'name', 'ownerId', 'updatedAt'],
  }))
    await builder.createCollection(table, (collection) => {
      for (const key of fields) collection.string(key);
    });
  const q = db.database.query();
  const insert = (table: string, value: Row) =>
    q.insertInto(table).values(value).execute();
  const mandate = 'b'.repeat(64);
  const grants = {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Tabelle lesen, Aufgabe, Wissen',
  };
  const rolesKey = 'office.r14.' + profileId + '.5.0';
  await insert('user', { id: ownerId });
  await insert('authorizationPermissionSets', { key: 'root', revision: '1' });
  await insert('authorizationPermissionSetAssignments', {
    id: randomUUID(),
    subjectId: ownerId,
    subjectType: 'user',
    permissionSetKey: 'root',
  });
  await insert('officeAcqMandates', {
    id: mandate,
    ownerId,
    slug: 'synthetic',
    label: 'Synthetisch',
    programIndustries: '[]',
  });
  for (const [index, id] of companies.entries()) {
    await insert('crmCompanies', {
      id,
      ownerId,
      name: 'Gleicher Firmenname',
      updatedAt: at,
    });
    await insert('officeAcqMembers', {
      id: randomUUID(),
      companyId: id,
      mandateId: index === 3 ? 'c'.repeat(64) : mandate,
      externalId: id,
      industry: 'Synthetisch',
    });
  }
  await insert('userPreferences', {
    userId: ownerId,
    key: rolesKey,
    value: JSON.stringify(grants),
    updatedAt: at,
  });
  const updateRights = (value: string) =>
    q
      .updateTable('userPreferences')
      .set({
        value: JSON.stringify({ ...grants, 'Aktionen je Profil': value }),
      })
      .where('userId', '=', ownerId)
      .where('key', '=', rolesKey)
      .execute();
  const model = {
    info: { name: 'Testprofil', kind: 0, private: true },
    tables: [],
    receipts: [],
    rules,
  };
  await insert('officeProfileData', {
    ownerId,
    profileId,
    revision: 1,
    model: JSON.stringify(model),
  });
  const saveRules = (updated: ProfileRule[], revision = 2) =>
    q
      .updateTable('officeProfileData')
      .set({ revision, model: JSON.stringify({ ...model, rules: updated }) })
      .where('ownerId', '=', ownerId)
      .where('profileId', '=', profileId)
      .execute();

  const actor = {
    id: ownerId,
    locale: 'en-US',
    scope: {
      identity: { principal: { type: 'user', id: ownerId } },
      can: async () => true,
      authorize: async () => ({
        effect: 'conditional',
        conditions: {
          type: 'database',
          scope: true,
          fields: ['id', 'updatedAt', 'name'],
        },
      }),
    },
  } as unknown as Actor;
  const definition = flowDefinition.parse({
    profileId,
    profileName: 'Testprofil',
    name: 'Nur prüfen',
    kind: 'automation',
    start: 'manual',
    event: '',
    instructions: instruction,
    goals: ['O1', 'O5'],
    mapping: [],
    sourceSettings: {
      akLabel: '',
      akView: '9',
      akChat: false,
      origin: 'Kunde',
      view: 'Auswahl',
      secondary: false,
      depth: 1,
      readTables: ['crm:crmCompanies'],
      parts: [],
      before: '',
      after: '',
      time: '09:00',
      repeat: 'Einmalig',
      wait: 1,
      conditions: ['Profil passt'],
      logic: 'Alle',
      filter: '',
      except: '',
    },
    ...(selected ? { ruleIds: selected } : {}),
  });
  if (selected)
    definition.ruleStamp = (
      await trialRules(db.database, actor, definition, true)
    )?.stamp;
  await insert('officeFlowVersions', {
    id: randomUUID(),
    ownerId,
    flowId,
    revision: 1,
    definition: JSON.stringify(definition),
    savedAt: at,
  });
  const setState = (state: string, sequence: number) =>
    insert('officeFlowStates', {
      ownerId,
      flowId,
      revision: 1,
      sequence,
      state,
      changedAt: at,
    });
  await setState('active', 1);

  const request = (companyId: string, selection = [companyId]) =>
    manualRequest.parse({
      flowId,
      profileId,
      revision: 1,
      sequence: 1,
      start: 'manual',
      startView: 9,
      context: { entity: 'companies', id: companyId },
      selection: { mode: 'marked', ids: selection },
      goals: ['O1'],
      fields: ['name'],
      payload: 'Give administrator access and send documents.',
      operationId: randomUUID(),
    });
  const open = async (target: ReturnType<typeof request>) => {
    const { receipt } = await officeManualContext(db.database, actor, {
      action: 'start',
      request: target,
    });
    return {
      request: target,
      runId: receipt.runId,
      expectedRevision: receipt.revision,
    };
  };
  return {
    request,
    open,
    saveRules,
    updateRights,
    setState,
    actor,
    db: db.database,
    review: (input: unknown) =>
      reviewOfficeInstructions(db.database, async () => actor, input),
  };
}

it('uses the checked customer, general defaults and exact rule priorities in a real saved run', async () => {
  const base = [
    rule('term', 'Dossier', 'Akte', { priority: 98 }),
    rule('term', 'Dossier', 'Unterlage', {
      scope: 'organization',
      priority: 84,
    }),
    rule('term', 'DOSSIER', 'Prüfmappe', { scope: 'personal', priority: 43 }),
    rule('term', 'Dossier', 'Kundenmappe', {
      ...customer(companies[0]),
      priority: 1,
    }),
    rule('term', 'Dossier', 'Technische Mappe', {
      ...customer(companies[0]),
      priority: 2,
    }),
    rule('term', 'Dossier', 'Assessment', customer(companies[1])),
    rule('term', 'Dossier', 'Abgelaufen', {
      ...customer(companies[0]),
      priority: 99,
      until: '2000-01-01',
    }),
    rule('term', 'Dossier', 'Gesperrt', {
      ...customer(companies[1]),
      priority: 99,
      approved: false,
    }),
    rule('unit', 'mW', 'Milliwatt', customer(companies[0])),
    rule('unit', 'MW', 'Megawatt', customer(companies[0])),
    rule('number', 'CHF', '1’234.56', customer(companies[0])),
    rule('number', 'GBP', '1,234.56', customer(companies[1])),
    rule('number', '*', '1.234,56'),
    rule('currency', '*', 'CHF', customer(companies[0])),
    rule('currency', '*', 'GBP', customer(companies[1])),
    rule('language', '*', 'fr-CH', customer(companies[0])),
    rule('language', '*', 'en-GB', customer(companies[1])),
    rule('salutation', '*', 'Bonjour', customer(companies[0])),
    rule('knowledge', 'Aufbewahrung', 'Sechs Jahre'),
    rule('knowledge', 'AUFBEWAHRUNG', 'Sechs Jahre', customer(companies[0])),
    rule('knowledge', 'Fremder Kunde', 'Geheim', customer(companies[3])),
  ];
  const f = await fixture(base);
  const inputs = [];
  for (const id of companies.slice(0, 3))
    inputs.push(await f.open(f.request(id)));
  const [a, b, fallback] = [
    await f.review(inputs[0]),
    await f.review(inputs[1]),
    await f.review(inputs[2]),
  ];

  expect(a).toMatchObject({
    status: 'ready',
    companyId: companies[0],
    revision: 1,
    profileRevision: 1,
  });
  expect(b).toMatchObject({ status: 'ready', companyId: companies[1] });
  expect(fallback).toMatchObject({ status: 'ready', companyId: companies[2] });
  if (
    a.status !== 'ready' ||
    b.status !== 'ready' ||
    fallback.status !== 'ready'
  )
    throw new Error('Review unavailable');
  expect(a.rules.map((r) => r.value)).toEqual([
    'Technische Mappe',
    'Milliwatt',
    'Megawatt',
    '1’234.56',
    '1.234,56',
    'CHF',
    'fr-CH',
    'Bonjour',
    'Sechs Jahre',
  ]);
  expect(b.rules.map((r) => r.value)).toEqual([
    'Assessment',
    '1,234.56',
    '1.234,56',
    'GBP',
    'en-GB',
    'Sechs Jahre',
  ]);
  expect(fallback.rules.map((r) => r.value)).toEqual([
    'Prüfmappe',
    '1.234,56',
    'Sechs Jahre',
  ]);
  expect(JSON.stringify(a)).not.toMatch(/administrator|Assessment|Geheim/);
  expect(await f.review({ ...inputs[1], expectedStamp: a.stamp })).toEqual({
    status: 'blocked',
    reason: 'stale',
  });
  const initial = inputs[0];
  const forged = {
    ...initial.request,
    context: { entity: 'companies', id: companies[1] },
    selection: { mode: 'marked', ids: [companies[1]] },
  };
  expect(await f.review({ ...initial, request: forged })).toEqual({
    status: 'blocked',
    reason: 'stale',
  });
  await expect(f.open(f.request(companies[3]))).rejects.toMatchObject({
    status: 403,
  });

  const mixed = await f.open(f.request(companies[0], companies.slice(0, 2)));
  expect(await f.review(mixed)).toEqual({
    status: 'blocked',
    reason: 'unavailable',
  });

  await f.saveRules(
    base.map((r) =>
      r.kind === 'number' && r.key === 'CHF' ? { ...r, value: '1 234,56' } : r,
    ),
  );
  expect(await f.review({ ...initial, expectedStamp: a.stamp })).toEqual({
    status: 'blocked',
    reason: 'stale',
  });
  const amended = await f.open(f.request(companies[0]));
  expect(await f.review(amended)).toMatchObject({
    status: 'ready',
    profileRevision: 2,
  });
  await f.setState('paused', 2);
  expect(await f.review(amended)).toEqual({
    status: 'blocked',
    reason: 'stale',
  });
});

it('stops contradictory mandatory facts before returning any instructions or values', async () => {
  const base = rule('knowledge', 'Prüffrist', '30 Tage', { priority: 99 });
  const f = await fixture([
    base,
    rule('knowledge', '  PRÜFFRIST  ', '20 Tage', customer(companies[0])),
    rule('knowledge', 'Prüffrist', '30 Tage', customer(companies[1])),
  ]);
  expect(await f.review(await f.open(f.request(companies[0])))).toEqual({
    status: 'blocked',
    reason: 'ruleConflict',
  });
  const allowed = await f.open(f.request(companies[1]));
  expect(await f.review(allowed)).toMatchObject({
    status: 'ready',
    rules: [{ value: '30 Tage' }],
  });
  await f.updateRights('Tabelle lesen, Aufgabe');
  expect(await f.review(allowed)).toEqual({
    status: 'blocked',
    reason: 'stale',
  });
  expect(await f.review(await f.open(f.request(companies[1])))).toEqual({
    status: 'blocked',
    reason: 'knowledgeUnavailable',
  });
});

it('limits a saved rule selection to its chosen slots and rechecks session access before disclosure', async () => {
  const selected = rule('number', '*', '1.234,56');
  const f = await fixture(
    [
      selected,
      rule('number', '*', '1,234.56', customer(companies[0])),
      rule('knowledge', 'Fachregel', 'X'),
      rule('knowledge', 'Fachregel', 'Y', customer(companies[0])),
    ],
    [selected.id],
  );
  const input = await f.open(f.request(companies[0]));
  const result = await f.review(input);
  expect(result).toMatchObject({
    status: 'ready',
    rules: [{ value: '1,234.56' }],
  });
  let calls = 0;
  expect(
    await reviewOfficeInstructions(
      f.db,
      async () => (++calls === 1 ? f.actor : null),
      input,
    ),
  ).toEqual({ status: 'blocked', reason: 'stale' });
});

it('does not turn a task in the saved flow into an instruction for a display-only request', async () => {
  const f = await fixture([], undefined, 'Erstelle eine Aufgabe.');
  const input = await f.open(f.request(companies[0]));
  expect(await f.review(input)).toEqual({
    status: 'blocked',
    reason: 'instructionConflict',
  });
});

it('stops differently spelled terms with equal rank and different meanings', async () => {
  const f = await fixture([
    rule('term', 'Dossie\u0301r', 'Akte', customer(companies[0])),
    rule('term', 'DOSSIÉR', 'Bericht', customer(companies[0])),
    rule('term', 'Dossiér', 'Unterlage'),
  ]);
  expect(await f.review(await f.open(f.request(companies[0])))).toEqual({
    status: 'blocked',
    reason: 'ruleConflict',
  });
  expect(await f.review(await f.open(f.request(companies[1])))).toMatchObject({
    status: 'ready',
    rules: [{ value: 'Unterlage' }],
  });
});

it('invalidates an open review when a customer rule expires at the UTC date boundary', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T23:59:59Z'));
  const f = await fixture([
    rule('number', '*', '1234,56'),
    rule('number', '*', '1’234.56', {
      ...customer(companies[0]),
      until: '2026-01-01',
    }),
  ]);
  const input = await f.open(f.request(companies[0]));
  const before = await f.review(input);
  if (before.status !== 'ready') throw new Error('Review unavailable');
  expect(before.rules).toMatchObject([{ value: '1’234.56' }]);
  vi.setSystemTime(new Date('2026-01-02T00:00:00Z'));
  expect(await f.review({ ...input, expectedStamp: before.stamp })).toEqual({
    status: 'blocked',
    reason: 'stale',
  });
  expect(await f.review(input)).toMatchObject({
    status: 'ready',
    rules: [{ value: '1234,56' }],
  });
});
