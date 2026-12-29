import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';
import { randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { expect, it } from 'vitest';
import profileBindings from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import profileData from '../../database/main/migrations/202612180003_office_profile_data.js';
import flowVersions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import flowStates from '../../database/main/migrations/202612180006_office_flow_states.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  inspectStoredReferences,
  referenceIndex,
  reconcileOriginals,
} from '../../server/providers/crm/office-reference-index.js';
import {
  flowDefinition,
  listOfficeFlows,
} from '../../server/providers/crm/office-flows.js';
it('T02 T03 indexes both directions without name repair, writes or ordinal joins', () => {
  const profileId = randomUUID(),
    table = randomUUID(),
    field = randomUUID();
  const binding = { table, field, type: 'Text' };
  const row = {
    source: 'Alt.Text',
    table: 'Alt',
    field: 'Text',
    binding,
    sourceBinding: binding,
  };
  const draft = {
    flowId: randomUUID(),
    expectedRevision: 2,
    definition: flowDefinition.parse({
      profileId,
      profileName: 'Test',
      name: 'Plan',
      instructions: 'Prüfen',
      kind: 'automation',
      goals: ['O2'],
      start: 'manual',
      event: '',
      mapping: [row],
    }),
  };
  const current = { id: field, type: 'Text', name: 'Neu' };
  const tables = [
    {
      id: 'profile:' + table,
      name: 'Neuer Name',
      read: ['Neu'],
      update: ['Neu'],
      readable: [current],
      bindings: [current],
    },
  ];
  const before = structuredClone(draft);
  const scan = () => referenceIndex(profileId, [draft], tables);
  const report = scan();
  expect(scan()).toEqual(report);
  expect(report.issues).toEqual([]);
  const edge = report.refs.find((r) => r.kind === 'source')!;
  expect(report.forward.get(edge.from)).toContain(edge);
  expect(report.backward.get(edge.to)).toHaveLength(2);
  expect(draft).toEqual(before);
  expect(
    referenceIndex(profileId, [draft], []).issues.map((i) => i.issue),
  ).toEqual(['unavailable', 'unavailable']);
  const currentType = { ...current, type: 'Datum' };
  const changedType = {
    ...tables[0],
    readable: [currentType],
    bindings: [currentType],
  };
  expect(
    referenceIndex(profileId, [draft], [changedType]).issues.map(
      ({ issue }) => issue,
    ),
  ).toEqual(['type-changed', 'type-changed']);
  expect(
    referenceIndex(
      profileId,
      [draft],
      [{ ...changedType, read: [], update: [] }],
    ).issues.map(({ issue }) => issue),
  ).toEqual(['unavailable', 'unavailable']);
  draft.definition.mapping.push(row, {
    source: '2',
    table: 'Neuer Name',
    field: 'Neu',
  });
  expect(scan().issues.map((i) => i.issue)).toEqual([
    'duplicate',
    'positional',
    'legacy',
  ]);
  expect(
    referenceIndex(randomUUID(), [draft], tables).issues.map((i) => i.issue),
  ).toEqual(['foreign']);
  const ambiguous = referenceIndex(
    profileId,
    [draft],
    [...tables, { ...tables[0], id: 'profile:' + randomUUID() }],
  );
  expect(ambiguous.issues.map((i) => i.issue)).toEqual([
    'duplicate',
    'positional',
    'ambiguous',
  ]);
});
it('T03 compares only original IDs in the same provider account and mandate', () => {
  const expected = Array.from({ length: 699 }, (_, i) => ({
    mandate: 'synthetic',
    account: 'A',
    provider: 'fixture',
    originalId: String(i),
  }));
  const observed = expected.slice(1).reverse();
  const first = reconcileOriginals(expected, observed);
  expect(first.differences).toEqual([
    {
      id: JSON.stringify(['synthetic', 'fixture', 'A', '0']),
      expected: 1,
      observed: 0,
      issue: 'missing',
    },
  ]);
  expect(reconcileOriginals(expected, observed)).toEqual(first);
  expect(reconcileOriginals(expected, expected).matched).toBe(true);
  expect(
    reconcileOriginals(expected, [
      ...observed,
      { ...expected[0], account: 'B' },
    ]).matched,
  ).toBe(false);
  for (const original of [
    { ...expected[0], mandate: 'another' },
    { ...expected[0], provider: 'other-provider' },
    { ...expected[0], originalId: '000' },
  ]) {
    expect(
      reconcileOriginals(expected, [...observed, original])
        .differences.map(({ issue }) => issue)
        .sort(),
    ).toEqual(['missing', 'unexpected']);
  }
  expect(
    reconcileOriginals(expected, [...observed, observed[0]]).differences.some(
      (i) => i.issue === 'duplicate',
    ),
  ).toBe(true);
  expect(
    reconcileOriginals(expected, [
      ...observed,
      { ...expected[0], provider: '' },
    ]).invalid,
  ).toBe(1);
});

it('isolates routes across revisions even when a step identifier survives editing', () => {
  const profileId = randomUUID(),
    flowId = randomUUID(),
    source = randomUUID(),
    end = randomUUID();
  const base = flowDefinition.parse({
    profileId,
    profileName: 'Test',
    name: 'Plan',
    instructions: 'Prüfen',
    kind: 'automation',
    goals: ['O1'],
    start: 'manual',
    event: '',
    mapping: [],
  });
  const first = {
    ...officeStepDefaults(),
    id: source,
    type: 'Regel' as const,
    instruction: 'Lesen',
    routes: { next: end },
  };
  const last = {
    ...officeStepDefaults(),
    id: end,
    type: 'Zielaktion' as const,
    instruction: 'Ablegen',
  };
  const versions = [[first, last], [first], [first, last, last]].map(
    (steps, i) => ({
      flowId,
      expectedRevision: i + 1,
      definition: { ...base, steps },
    }),
  );
  const before = structuredClone(versions);
  const audit = referenceIndex(profileId, versions, []);
  const routes = audit.refs.filter((r) => r.kind === 'next');
  expect(new Set(routes.map((r) => r.from)).size).toBe(3);
  expect(new Set(routes.map((r) => r.to)).size).toBe(3);
  expect(routes.map((r) => r.issue)).toEqual([
    undefined,
    'unavailable',
    'duplicate',
  ]);
  expect(audit.forward.get(routes[0].from)).toEqual([routes[0]]);
  expect(
    audit.issues.filter((r) => r.kind === 'step' && r.issue === 'duplicate'),
  ).toHaveLength(2);
  expect(referenceIndex(profileId, versions, [])).toEqual(audit);
  expect(versions).toEqual(before);
});

it('T02 T03 reads the same saved history twice and verifies a rollback in a separate SQLite copy', async () => {
  const actor = {
    id: 'synthetic-inventory-editor',
    capabilities: { 'settings.manage': true },
    decisions: {},
    scope: { can: async () => false },
  } as unknown as Actor;
  const profileId = randomUUID();
  const otherProfile = randomUUID();
  const flowId = randomUUID();
  const table = randomUUID();
  const field = randomUUID();
  const savedAt = '2031-02-01T10:00:00.000Z';
  const binding = { table, field, type: 'Text' };
  const base = flowDefinition.parse({
    name: 'Synthetischer Ablauf',
    profileId,
    profileName: 'Prüfmandat',
    kind: 'automation',
    instructions: 'Beleg prüfen',
    start: 'manual',
    event: '',
    goals: ['O2'],
    mapping: [
      {
        source: 'Alt.Menge',
        table: 'Alt',
        field: 'Menge',
        sourceBinding: binding,
        binding,
      },
    ],
  });
  const draft = (
    revision: number,
    definition: unknown,
    ownerId = actor.id,
  ) => ({
    id: randomUUID(),
    ownerId,
    flowId,
    revision,
    savedAt,
    definition: JSON.stringify(definition),
  });
  const history = [
    draft(1, base),
    draft(2, {
      ...base,
      mapping: [{ source: '3', table: 'Alt', field: 'Menge' }],
    }),
    draft(3, {
      ...base,
      mapping: [
        { ...base.mapping[0], binding: { ...binding, field: randomUUID() } },
      ],
    }),
    draft(4, { ...base, profileId: otherProfile }),
    draft(5, base, 'another-editor'),
  ];
  const profile = {
    ownerId: actor.id,
    profileId,
    revision: 2,
    model: JSON.stringify({
      info: { name: 'Prüfmandat', kind: 0, private: false },
      receipts: [],
      tables: [
        {
          id: randomUUID(),
          name: 'Gleiche Beschriftung',
          kind: 'Eigene Tabelle',
          fields: [
            {
              id: randomUUID(),
              name: 'Wert',
              type: 'Text',
              read: true,
              write: true,
            },
          ],
        },
        {
          id: table,
          name: 'Aktuell',
          kind: 'Eigene Tabelle',
          fields: [
            { id: field, name: 'Wert', type: 'Text', read: true, write: true },
          ],
        },
      ],
    }),
  };
  const databases: DatabaseManagerForTest[] = [];
  async function createCopy() {
    const db = createDatabaseManager({
      default: 'main',
      connections: { main: sqlite({ filename: ':memory:' }) },
      metadataStore: new InMemoryCollectionMetadataStore(),
    });
    databases.push(db);
    await db.connect();
    const builder = db.builder();
    for (const migration of [
      profileBindings,
      profileData,
      flowVersions,
      flowStates,
      evidenceMigration,
    ])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (c) => {
      c.string('userId').notNull();
      c.string('key').notNull();
      c.json('value');
      c.primary(['userId', 'key']);
    });
    return db;
  }
  type DatabaseManagerForTest = ReturnType<typeof createDatabaseManager>;
  const stored = (db: DatabaseManagerForTest) =>
    db
      .query()
      .selectFrom('officeFlowVersions')
      .selectAll()
      .orderBy('revision')
      .execute();

  try {
    const db = await createCopy();
    await db.query().insertInto('officeProfileData').values(profile).execute();
    await db.query().insertInto('officeFlowVersions').values(history).execute();
    const before = await stored(db);
    const beforeProfile = await db
      .query()
      .selectFrom('officeProfileData')
      .selectAll()
      .execute();
    const normalRead = await listOfficeFlows(db, actor);
    const scan = () => inspectStoredReferences(db, actor, profileId);
    const first = await scan();
    expect(await scan()).toEqual(first);
    expect(first.profileRevision).toBe(2);
    expect(first.invalidRevisions).toEqual([]);
    expect(first.issues.map(({ issue }) => issue)).toEqual([
      'positional',
      'unavailable',
      'unavailable',
    ]);
    expect(first.refs.filter(({ kind }) => kind === 'profile')).toHaveLength(3);
    const originalField = JSON.stringify([
      'field',
      profileId,
      'profile:' + table,
      field,
    ]);
    expect(first.backward.get(originalField)).toHaveLength(3);
    await expect(
      inspectStoredReferences(
        db,
        { ...actor, id: 'another-editor' },
        profileId,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      inspectStoredReferences(db, { ...actor, capabilities: {} }, profileId),
    ).rejects.toMatchObject({ status: 403 });
    expect(await stored(db)).toEqual(before);
    expect(
      await db.query().selectFrom('officeProfileData').selectAll().execute(),
    ).toEqual(beforeProfile);
    expect(await listOfficeFlows(db, actor)).toEqual(normalRead);

    const restored = await createCopy();
    await restored
      .query()
      .insertInto('officeProfileData')
      .values(beforeProfile)
      .execute();
    await restored
      .query()
      .insertInto('officeFlowVersions')
      .values(before)
      .execute();
    expect(await listOfficeFlows(restored, actor)).toEqual(normalRead);
    expect(await inspectStoredReferences(restored, actor, profileId)).toEqual(
      first,
    );
    expect(await stored(restored)).toEqual(before);

    await restored
      .query()
      .insertInto('officeFlowVersions')
      .values(draft(6, { ...base, mapping: null }))
      .execute();
    const invalid = await inspectStoredReferences(restored, actor, profileId);
    expect(invalid.invalidRevisions).toEqual([{ flowId, revision: 6 }]);
    expect(invalid.refs).toEqual(first.refs);
    const scope = 'synthetic-inactive-mandate';
    await restored
      .query()
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        ownerId: actor.id,
        scope,
        revision: 1,
        config: JSON.stringify({ id: profileId, scope, draft: true }),
      })
      .execute();
    await expect(
      inspectStoredReferences(restored, actor, profileId),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    for (const db of databases) await db.destroy();
  }
});
