import { compareFields } from '../../server/providers/crm/office-measure.js';
import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { afterEach, expect, it } from 'vitest';
import type { z } from 'zod';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { inspectStoredReferences } from '../../server/providers/crm/office-reference-index.js';
import {
  profileModelForReader,
  probeTables,
  profileChange,
  profileTables,
  readProfile,
  updateProfile,
} from '../../server/providers/crm/office-profile.js';

const actor = {
  id: 'editor',
  locale: 'de-DE',
  scope: { can: async () => false },
  capabilities: { 'settings.manage': true },
} as unknown as Actor;
const databaseList: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  for (const db of databaseList.splice(0)) await db.destroy();
});

const column = (type = 'Dezimalzahl', recordValue = '0012') => ({
  id: randomUUID(),
  name: 'Wert',
  type,
  read: true,
  write: true,
  options: {
    fieldEN: '',
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '',
    recordValue,
    visible: ['Leitung'] as ('Leitung' | 'Vertrieb')[],
    legacy: false,
  },
});
const tableWith = (...fields: ReturnType<typeof column>[]) => ({
  id: randomUUID(),
  name: 'Messwerte',
  kind: 'Eigene Tabelle',
  fields,
});

async function setup(table = tableWith(column())) {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databaseList.push(db);
  await db.connect();
  const builder = db.builder();
  for (const migration of [
    bindingSchema,
    profiles,
    versions,
    states,
    ledger,
    evidenceMigration,
  ])
    await migration.up({ builder } as never);
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId').notNull();
    c.string('key').notNull();
    c.json('value');
    c.primary(['userId', 'key']);
  });
  const profileId = randomUUID();
  const read = () => readProfile(db, actor, profileId);
  const persisted = () =>
    db.query().selectFrom('officeProfileData').selectAll().execute();
  type Change = z.infer<typeof profileChange>['change'];
  const write = (revision: number, change: Change) =>
    db.transaction(({ query }) =>
      updateProfile({ query: () => query }, actor, {
        profileId,
        revision,
        change,
      }),
    );
  const field = table.fields[0];
  const revise = (
    revision: number,
    patch: Partial<Extract<Change, { action: 'reviseColumn' }>>,
  ) =>
    write(revision, {
      action: 'reviseColumn',
      table: table.id,
      field: field.id,
      name: field.name,
      options: field.options,
      ...patch,
    });
  await write(0, { action: 'schema', tables: [table] });
  return { db, table, field, profileId, read, persisted, write, revise };
}

it.each(['0.000000000000000000000001', '9007199254740993,1', '12.0'])(
  'refuses a lexical fraction without rounding or writing anything (%s)',
  async (value) => {
    const { revise, persisted } = await setup(
      tableWith(column('Dezimalzahl', value)),
    );
    const before = await persisted();
    await expect(revise(1, { newType: 'Ganzzahl' })).rejects.toMatchObject({
      code: 'conflict',
      status: 409,
    });
    expect(await persisted()).toEqual(before);
  },
);

it('preserves leading zeros and large integers across exact conversions and rejects stale revisions', async () => {
  const f = column('Ganzzahl', '00090071992547409931234567890');
  f.options.initial = '-0004';
  const { field, revise, read } = await setup(tableWith(f));
  await revise(1, { newType: 'Dezimalzahl' });
  await expect(revise(1, { name: 'Alt' })).rejects.toMatchObject({
    status: 409,
  });
  await revise(2, { newType: 'Ganzzahl', name: 'Messung' });
  expect(await read()).toMatchObject({
    revision: 3,
    model: {
      fieldRevisions: { [field.id]: { type: 3, display: 3, value: 1 } },
      tables: [
        {
          fields: [
            {
              id: field.id,
              name: 'Messung',
              type: 'Ganzzahl',
              options: f.options,
            },
          ],
        },
      ],
    },
  });
});

it('retains the lexical value of legacy decimal fields when moving to the current decimal type', async () => {
  const legacy = column('Zahl', '0009007199254740993,01');
  const { field, revise, read, persisted } = await setup(tableWith(legacy));
  await revise(1, { newType: 'Dezimalzahl' });
  const before = await persisted();
  await expect(revise(2, { newType: 'Ganzzahl' })).rejects.toMatchObject({
    status: 409,
  });
  expect(await persisted()).toEqual(before);
  expect(await read()).toMatchObject({
    revision: 2,
    model: {
      fieldRevisions: { [field.id]: { type: 2, value: 1 } },
      tables: [
        {
          fields: [
            { id: field.id, type: 'Dezimalzahl', options: legacy.options },
          ],
        },
      ],
    },
  });
});

it('checks existing selections before removal and permits a staged replacement', async () => {
  const f = column('Auswahlliste', 'Blau');
  f.options.choices = 'Blau, Rot';
  const { revise, read, persisted } = await setup(tableWith(f));
  const before = await persisted();
  await expect(
    revise(1, {
      options: { ...f.options, choices: 'Rot', recordValue: 'Rot' },
    }),
  ).rejects.toMatchObject({
    detail: expect.stringContaining('Existing profile values'),
  });
  expect(await persisted()).toEqual(before);
  await revise(1, { options: { ...f.options, recordValue: 'Rot' } });
  await revise(2, {
    options: { ...f.options, choices: 'Rot', recordValue: 'Rot' },
  });
  expect((await read()).model.tables[0].fields[0].options?.choices).toBe('Rot');
});

it('T02 T03 adopts legacy choice values once and keeps them bound across relabelling and sorting', async () => {
  const choice = column('Auswahlliste', 'Blau');
  choice.options.choices = 'Blau, Rot';
  const { db, table, profileId, read, persisted, revise } = await setup(
    tableWith(choice),
  );
  const inspect = () =>
    inspectStoredReferences(db, { ...actor, decisions: {} }, profileId);
  const baseline = await persisted();
  const old = await inspect();
  expect(old.fieldBindings).toEqual([
    {
      tableId: table.id,
      fieldId: choice.id,
      kind: 'selection',
      status: 'legacy',
    },
  ]);
  expect(old.issues).toContainEqual(
    expect.objectContaining({ kind: 'selection', issue: 'legacy' }),
  );
  expect(await inspect()).toEqual(old);
  expect(await persisted()).toEqual(baseline);

  const blue = randomUUID();
  const red = randomUUID();
  const selection = {
    version: 1 as const,
    items: [
      { id: blue, label: 'Blau' },
      { id: red, label: 'Rot' },
    ],
    initialIds: [],
    recordIds: [blue],
  };
  const options = { ...choice.options, selection };
  await expect(
    revise(1, {
      options: {
        ...options,
        recordValue: 'Rot',
        selection: { ...selection, recordIds: [red] },
      },
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await persisted()).toEqual(baseline);
  await revise(1, { options });
  const adopted = (await read()).model;
  const renamed = {
    ...options,
    choices: 'Rot, Azur',
    recordValue: 'Azur',
    selection: {
      ...selection,
      items: [
        { id: red, label: 'Rot' },
        { id: blue, label: 'Azur' },
      ],
    },
  };
  await revise(2, { options: renamed });
  const revised = (await read()).model;
  expect(revised.tables[0].fields[0].options).toMatchObject(renamed);
  expect(revised.tableRevisions).toEqual(adopted.tableRevisions);
  expect(revised.fieldRevisions?.[choice.id]).toMatchObject({
    display: 3,
    value: adopted.fieldRevisions?.[choice.id].value,
  });
  const now = await persisted();
  await expect(
    revise(3, { options: { ...renamed, recordValue: 'Rot' } }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    revise(3, {
      options: {
        ...renamed,
        choices: 'Rot',
        recordValue: 'Rot',
        selection: {
          ...renamed.selection,
          items: [renamed.selection.items[0]],
          recordIds: [red],
        },
      },
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(revise(3, { options: choice.options })).rejects.toMatchObject({
    status: 409,
  });
  expect(await persisted()).toEqual(now);
  const audited = await inspect();
  expect(audited.fieldBindings).toEqual([
    {
      tableId: table.id,
      fieldId: choice.id,
      kind: 'selection',
      status: 'bound',
      optionIds: [blue, red].sort(),
    },
  ]);
  const sourceKey = JSON.stringify([
    'field',
    profileId,
    'profile:' + table.id,
    choice.id,
  ]);
  expect(audited.forward.get(sourceKey)).toHaveLength(2);
  for (const id of [blue, red]) {
    const targetKey = JSON.stringify([
      'option',
      profileId,
      'profile:' + table.id,
      choice.id,
      id,
    ]);
    expect(audited.backward.get(targetKey)).toEqual([
      { from: sourceKey, to: targetKey, kind: 'selection' },
    ]);
  }
  expect(JSON.stringify(audited.refs)).not.toMatch(/Blau|Rot|recordIds/);
  expect(await inspect()).toEqual(audited);
  expect(await persisted()).toEqual(now);
  const redacted = profileModelForReader(revised, true, {
    role: 'Eigentümer',
    canReadTables: false,
  });
  expect(redacted.tables[0].fields[0].options).toMatchObject({
    recordValue: '',
    selection: { recordIds: [] },
  });
  await revise(3, {
    options: {
      ...renamed,
      recordValue: 'Rot',
      selection: { ...renamed.selection, recordIds: [red] },
    },
  });
  await revise(4, {
    options: {
      ...renamed,
      choices: 'Rot',
      recordValue: 'Rot',
      selection: {
        ...renamed.selection,
        items: [renamed.selection.items[0]],
        recordIds: [red],
      },
    },
  });
  expect(
    (await read()).model.tables[0].fields[0].options?.selection?.retiredIds,
  ).toEqual([blue]);
  await expect(revise(5, { options: renamed })).rejects.toMatchObject({
    status: 409,
  });
});

it('T02 T03 keeps a relation on its UUID across a rename and rejects a foreign target or a missing mirror', async () => {
  const { db, table, profileId, read, write, persisted } = await setup();
  const relation = {
    ...column('Beziehung', 'Original-Bezug'),
    name: 'Verweis',
  };
  const target = { ...tableWith(column()), name: 'Fachziel' };
  const options = {
    ...relation.options,
    relation: target.name,
    relationTableId: target.id,
  };
  const schema = [
    target,
    { ...table, fields: [...table.fields, { ...relation, options }] },
  ];
  await expect(
    write(1, { action: 'schema', tables: [schema[1]] }),
  ).rejects.toMatchObject({ status: 403 });
  await write(1, { action: 'schema', tables: schema });
  const before = (await read()).model;
  await write(2, {
    action: 'reviseTable',
    table: target.id,
    name: 'Umbenannt',
    restricted: '',
  });
  const after = (await read()).model;
  expect(
    after.tables.find(({ id }) => id === table.id)?.fields[1].options,
  ).toMatchObject({
    relation: 'Umbenannt',
    relationTableId: target.id,
    recordValue: 'Original-Bezug',
  });
  expect(after.tableRevisions?.[table.id]).toBe(
    before.tableRevisions?.[table.id],
  );
  const snapshot = await persisted();
  const revise = (next: typeof options) =>
    write(3, {
      action: 'reviseColumn',
      table: table.id,
      field: relation.id,
      name: relation.name,
      options: next,
    });
  await expect(
    revise({ ...options, relationTableId: randomUUID() }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(revise(options)).rejects.toMatchObject({ status: 409 });
  const inspect = () =>
    inspectStoredReferences(db, { ...actor, decisions: {} }, profileId);
  const audit = await inspect();
  expect(audit.fieldBindings).toEqual([
    {
      tableId: table.id,
      fieldId: relation.id,
      kind: 'relationship',
      status: 'bound',
      targetTableId: target.id,
    },
  ]);
  const targetKey = JSON.stringify([
    'table',
    profileId,
    'profile:' + target.id,
  ]);
  const sourceKey = JSON.stringify([
    'field',
    profileId,
    'profile:' + table.id,
    relation.id,
  ]);
  expect(audit.backward.get(targetKey)).toEqual([
    { from: sourceKey, to: targetKey, kind: 'relationship' },
  ]);
  expect(audit.forward.get(sourceKey)).toEqual(audit.backward.get(targetKey));
  expect(await inspect()).toEqual(audit);
  expect(await persisted()).toEqual(snapshot);
});

it('checks every evidence page and retains order values and history on denial', async () => {
  const { db, field, table, profileId, read, persisted, revise } =
    await setup();
  const unrelated = randomUUID();
  const partitionId = 'case';
  const sources = Array.from({ length: 101 }, (_, index) => {
    const id = String(index).padStart(3, '0');
    return {
      id,
      revision: 1,
      partitionId,
      data: JSON.stringify({
        scope: {
          userId: actor.id,
          profileId: index === 99 ? randomUUID() : profileId,
        },
        fields: index === 99 ? [field.id] : [],
        active: index < 100,
        lines: [
          {
            tableId: table.id,
            requestedDateFieldId: unrelated,
            requestedDate: null,
          },
        ],
      }),
    };
  });
  await db
    .query()
    .insertInto('officeEvidenceSources')
    .values(sources)
    .execute();
  const objects = sources.map(({ id, revision, partitionId }) => ({
    id,
    revision,
    partitionId,
    data: JSON.stringify({
      operation: 'field',
      value: {
        userId: actor.id,
        tableId: table.id,
        profileId: id === '099' ? randomUUID() : profileId,
        values: { [id === '099' ? field.id : unrelated]: '0002,5' },
      },
    }),
  }));
  await db
    .query()
    .insertInto('officeEvidenceObjects')
    .values(objects)
    .execute();
  await revise(1, { newType: 'Ganzzahl' });
  const before = await persisted();
  const expectConflict = () =>
    expect(
      revise(2, { newType: 'Dezimalzahl', name: 'Nicht speichern' }),
    ).rejects.toMatchObject({
      status: 409,
      detail: expect.stringContaining('incompatible'),
    });
  const source = sources[100];
  const replaceSource = (data: string, revision: number) =>
    db
      .query()
      .updateTable('officeEvidenceSources')
      .set({ data, revision })
      .where('id', '=', source.id)
      .execute();
  await replaceSource(
    JSON.stringify({
      scope: { userId: actor.id, profileId },
      active: false,
      lines: [
        {
          tableId: table.id,
          requestedDateFieldId: field.id,
          requestedDate: '0002,5',
        },
      ],
    }),
    2,
  );
  await expectConflict();
  await replaceSource(
    JSON.stringify({
      scope: { userId: actor.id, profileId },
      active: true,
      fields: [field.id],
      lines: [],
    }),
    3,
  );
  await expect(revise(2, { newType: 'Dezimalzahl' })).rejects.toMatchObject({
    status: 409,
    detail: expect.stringContaining('order evidence adapter'),
  });
  await replaceSource(source.data, 4);

  const object = objects[100];
  const replaceObject = (data: string, revision: number) =>
    db
      .query()
      .updateTable('officeEvidenceObjects')
      .set({ data, revision })
      .where('id', '=', object.id)
      .execute();
  await replaceObject(object.data.replace(unrelated, field.id), 2);
  await expectConflict();
  await replaceObject(object.data, 3);

  const events = sources.map(({ id, revision, partitionId }) => ({
    id,
    revision,
    partitionId,
    data: JSON.stringify({
      operation: 'field',
      subject: id,
      owner: actor.id,
      change: {
        fieldId: id === '100' ? field.id : unrelated,
        before: null,
        after: '0002,5',
      },
    }),
  }));
  await db.query().insertInto('officeEvidenceEvents').values(events).execute();
  await expectConflict();
  const { model } = await read();
  const archived = model.tables.map((t) => ({
    ...t,
    fields: t.fields.map((f) => ({
      ...f,
      read: false,
      write: false,
      archived: true,
    })),
  }));
  await expect(
    probeTables(db, actor, { revision: 2, profileId, tables: archived }),
  ).rejects.toMatchObject({
    status: 409,
    detail: expect.stringContaining('order evidence adapter'),
  });
  expect(await persisted()).toEqual(before);
  expect(
    await db.query().selectFrom('officeEvidenceEvents').select('id').execute(),
  ).toHaveLength(101);
});

it('T02 T03 indexes only authorized keys and parent joins in both directions without changing stored data', async () => {
  const parent = tableWith(column());
  const join = column();
  const child = {
    ...tableWith(join),
    name: 'Positionen',
    parent: parent.id,
    remote: parent.fields[0].id,
    join: join.id,
    link: '1 : n' as const,
    key: [join.id],
  };
  const { db, profileId, write, persisted } = await setup(parent);
  await write(1, { action: 'schema', tables: [parent, child] });
  const before = await persisted();
  const inspect = () =>
    inspectStoredReferences(db, { ...actor, decisions: {} }, profileId);
  const report = await inspect();
  const from = JSON.stringify(['table', profileId, 'profile:' + child.id]);
  const edges = report.forward.get(from)!;
  expect(edges.map((edge) => edge.kind).sort()).toEqual([
    'join',
    'key',
    'parent',
    'remote',
  ]);
  for (const edge of edges)
    expect(report.backward.get(edge.to)).toContainEqual(edge);
  expect(await inspect()).toEqual(report);
  await db
    .query()
    .insertInto('userPreferences')
    .values({
      userId: actor.id,
      key: profileRightsKey(profileId),
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Tabelle lesen',
      }),
    })
    .execute();
  const limited = await inspect();
  expect(JSON.stringify(limited.refs)).not.toContain(child.id);
  expect(limited.forward.has(from)).toBe(false);
  expect(await persisted()).toEqual(before);
});

it('keeps linked profile reads closed when the role or its parent field is unavailable', async () => {
  const parent = tableWith(column());
  const child = {
    ...tableWith(column()),
    name: 'Positionswerte',
    parent: parent.id,
    remote: parent.fields[0].id,
  };
  const neutral = { ...tableWith(column()), name: 'Weitere Tabelle' };
  const legacy = { ...neutral.fields[0], options: undefined };
  const { write, read, profileId } = await setup(parent);
  await write(1, {
    action: 'schema',
    tables: [parent, child, { ...neutral, fields: [legacy] }],
  });
  const { model } = await read();
  const ids = (role: string) =>
    profileTables(model, profileId, role).map(({ id }) => id);
  expect(ids('Eigentümer')).toContain('profile:' + child.id);
  expect(ids('Team')).not.toContain('profile:' + child.id);
  expect(ids('Team')).toContain('profile:' + neutral.id);
  expect(ids('')).toEqual([]);
  const orphan = { ...child, parent: undefined };
  expect(
    profileTables({ ...model, tables: [orphan] }, profileId, 'Eigentümer'),
  ).toEqual([]);
});

it('blocks linked keys and retains archived field IDs and values', async () => {
  const f = column();
  const t = { ...tableWith(f), key: [f.id] };
  const linked = await setup(t);
  await expect(linked.revise(1, { newType: 'Ganzzahl' })).rejects.toMatchObject(
    { detail: expect.stringContaining('key or relationship') },
  );

  const free = await setup();
  const archived = {
    ...free.table,
    fields: [{ ...free.field, archived: true, read: false, write: false }],
  };
  await free.write(1, { action: 'schema', tables: [archived] });
  await free.write(2, {
    action: 'archiveTable',
    table: free.table.id,
    confirm: true,
  });
  await expect(
    free.write(3, { action: 'schema', tables: [free.table] }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await free.read()).toMatchObject({
    revision: 3,
    model: { tables: [], archivedTables: [archived] },
  });
});

it('uses the active flow revision and permits changes to an unrelated UUID', async () => {
  const { db, table, profileId, field, revise } = await setup(
    tableWith(column(), {
      ...column(),
      name: 'Andere',
    }),
  );
  const flowId = randomUUID();
  for (const [index, target] of table.fields.entries()) {
    const definition = flowDefinition.parse({
      name: 'Prüfung',
      profileId,
      profileName: 'Probe',
      kind: 'workflow',
      start: 'manual',
      event: '',
      instructions: 'Prüfen',
      goals: ['O2'],
      mapping: [
        {
          source: 'crmCompanies.industry',
          table: table.name,
          field: target.name,
          binding: { table: table.id, field: target.id, type: target.type },
        },
      ],
    });
    await db
      .query()
      .insertInto('officeFlowVersions')
      .values({
        id: randomUUID(),
        flowId,
        revision: index + 1,
        ownerId: actor.id,
        savedAt: '2026-12-26T00:00:00Z',
        definition: JSON.stringify(definition),
      })
      .execute();
  }
  const state = (sequence: number, revision: number) =>
    db
      .query()
      .insertInto('officeFlowStates')
      .values({
        ownerId: actor.id,
        flowId,
        revision,
        sequence,
        state: 'active',
        changedAt: '2026-12-26T00:00:00Z',
      })
      .execute();
  await state(1, 1);
  await expect(
    revise(1, { field: field.id, newType: 'Ganzzahl' }),
  ).rejects.toMatchObject({
    status: 409,
    detail: expect.stringContaining('flow revision'),
  });
  await state(2, 2);
  await expect(
    revise(1, { field: field.id, newType: 'Ganzzahl' }),
  ).resolves.toMatchObject({ revision: 2 });
});

it('protects leading zeros in text and rejects unverified native type changes', async () => {
  const local = await setup(tableWith(column('Text', '00042')));
  const native = await setup({
    ...tableWith(column('Dezimalzahl', '42')),
    kind: 'Erweitert',
  });
  const before = await native.persisted();
  await expect(local.revise(1, { newType: 'Ganzzahl' })).rejects.toMatchObject({
    status: 409,
  });
  await expect(native.revise(1, { newType: 'Ganzzahl' })).rejects.toMatchObject(
    {
      status: 409,
      detail: expect.stringContaining(
        'no verified profile-owned conversion path',
      ),
    },
  );
  expect(await native.persisted()).toEqual(before);
  await expect(local.revise(1, { name: 'Kennnummer' })).resolves.toMatchObject({
    revision: 2,
  });
});

it('B2-P masks revoked values and preserves them by id through an allowed schema rename', async () => {
  const { db, read, profileId, write, field, table, revise } = await setup();
  const key = profileRightsKey(profileId);
  await db
    .query()
    .insertInto('userPreferences')
    .values({
      key,
      userId: actor.id,
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Tabelle lesen',
      }),
    })
    .execute();
  const current = await read();
  const view = profileModelForReader(current.model, true, current);
  expect(view.tables[0].fields[0].options?.recordValue).toBe('');
  const next = {
    ...view.tables[0],
    fields: [{ ...view.tables[0].fields[0], name: 'Debitorennummer' }],
  };
  await expect(
    write(1, {
      action: 'schema',
      tables: [
        {
          ...table,
          fields: [
            { ...field, options: { ...field.options, recordValue: '0123' } },
          ],
        },
      ],
    }),
  ).rejects.toMatchObject({ status: 403 });
  await write(1, { action: 'schema', tables: view.tables });
  await revise(2, {
    name: next.fields[0].name,
    options: next.fields[0].options,
  });
  const retained = await read();
  expect(retained.model.tables[0].fields[0]).toMatchObject({
    id: field.id,
    name: 'Debitorennummer',
    options: { recordValue: '0012' },
  });
  expect(
    profileModelForReader(retained.model, true, {
      role: 'Eigentümer',
      canReadTables: false,
    }).tables[0].fields[0].options?.recordValue,
  ).toBe('');
  expect(
    profileModelForReader(retained.model, true, {
      role: 'Eigentümer',
      canReadTables: true,
    }).tables[0].fields[0].options?.recordValue,
  ).toBe('0012');
});

it('T04 keeps the original quantity, bindings and value revision on a display change', async () => {
  const original = column('Dezimalzahl', '1000');
  const measure = {
    version: 1,
    original: 'kg',
    display: 'kg',
    precision: 3,
  } as const;
  const options = { ...original.options, measure };
  const { revise, read, field, persisted } = await setup(
    tableWith({ ...original, options }),
  );
  const before = await read();
  const display = { ...measure, display: 't' } as const;
  await revise(1, { options: { ...options, measure: display } });
  const current = await read();
  expect(current.model.fieldRevisions?.[field.id]).toEqual({
    display: 2,
    type: 1,
    value: 1,
  });
  expect(current.model.tableRevisions).toEqual(before.model.tableRevisions);
  expect(current.model.tables[0].fields[0].options).toEqual({
    ...options,
    measure: display,
  });
  expect(profileTables(current.model)[0].readable).toMatchObject([
    { id: field.id, measure: display },
  ]);
  const shown = profileModelForReader(current.model, true, {
    role: 'Eigentümer',
    canReadTables: true,
  }).tables[0].fields[0];
  const calculation = compareFields(
    [
      {
        id: shown.id,
        name: shown.name,
        config: shown.options!.measure!,
        value: shown.options!.recordValue,
      },
    ],
    { ...display, precision: 0 },
    '1',
  );
  expect(calculation.rows[0]).toMatchObject({
    id: field.id,
    original: { value: '1000', unit: 'kg' },
    display: { value: '1', unit: 't', rounded: false },
    comparison: 0,
  });
  expect(calculation.total.value).toBe('1');
  const snapshot = await persisted();
  for (const next of [
    { ...display, display: 'm' as const },
    { ...display, original: 't' as const },
    undefined,
  ]) {
    await expect(
      revise(2, { options: { ...options, measure: next } }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await persisted()).toEqual(snapshot);
  }
});

it('indexes visible order field consumers and protects retained history with missing source provenance', async () => {
  const hidden = { ...column(), name: 'Vertraulicher Wert' };
  const visible = column();
  visible.options.visible = ['Leitung', 'Vertrieb'];
  const { db, table, profileId, persisted, revise } = await setup(
    tableWith(visible, hidden),
  );
  const query = db.query();
  const partitionId = randomUUID();
  const foreignPartition = randomUUID();
  const sourceId = randomUUID();
  const foreignSource = randomUUID();
  const row = (id: string, value: unknown, partition = partitionId) => ({
    id,
    revision: 1,
    partitionId: partition,
    data: JSON.stringify(value),
  });
  const principal = { userId: actor.id, profileId };
  const fieldId = visible.id;
  const tableId = table.id;
  const line = {
    tableId,
    requestedDateFieldId: fieldId,
    requestedDate: 'Quelle privat',
  };
  await query
    .insertInto('officeEvidenceSources')
    .values([
      row(sourceId, {
        scope: principal,
        fields: [fieldId, hidden.id, fieldId],
        lines: [line, line],
      }),
      row(
        foreignSource,
        {
          scope: { ...principal, profileId: randomUUID() },
          fields: [fieldId],
          lines: [line],
        },
        foreignPartition,
      ),
    ])
    .execute();
  const objectId = randomUUID();
  await query
    .insertInto('officeEvidenceObjects')
    .values(
      row(objectId, {
        operation: 'field',
        value: {
          ...principal,
          tableId,
          values: { [fieldId]: '0002', [hidden.id]: 'Vertraulich' },
        },
      }),
    )
    .execute();
  const eventId = randomUUID();
  const orphanId = randomUUID();
  const foreignEvent = randomUUID();
  const mismatchedEvent = randomUUID();
  const wrongTableEvent = randomUUID();
  const event = (subject: string, fieldId: string, tableId?: string) => ({
    subject,
    owner: actor.id,
    operation: 'field',
    change: { fieldId, tableId, before: null, after: '0002,5' },
  });
  await query
    .insertInto('officeEvidenceEvents')
    .values([
      row(eventId, event(sourceId, fieldId)),
      row(orphanId, event(randomUUID(), fieldId, tableId)),
      row(
        foreignEvent,
        event(foreignSource, fieldId, tableId),
        foreignPartition,
      ),
      row(mismatchedEvent, event(sourceId, fieldId), foreignPartition),
      row(wrongTableEvent, event(sourceId, fieldId, randomUUID())),
    ])
    .execute();
  const before = await persisted();
  const inspect = () =>
    inspectStoredReferences(db, { ...actor, decisions: {} }, profileId);
  const target = JSON.stringify([
    'field',
    profileId,
    'profile:' + tableId,
    fieldId,
  ]);
  const audit = await inspect();
  expect(await inspect()).toEqual(audit);
  const consumers = audit.backward.get(target);
  expect(consumers?.map(({ kind }) => kind)).toEqual([
    'order-grant',
    'order-line',
    'order-object',
    'order-history',
  ]);
  for (const edge of consumers ?? [])
    expect(audit.forward.get(edge.from)).toContainEqual(edge);
  const edges = JSON.stringify(audit.refs);
  expect(edges).toContain(eventId);
  for (const excluded of [
    orphanId,
    foreignSource,
    foreignEvent,
    mismatchedEvent,
    wrongTableEvent,
    'Quelle privat',
    'Vertraulich',
    '0002,5',
  ])
    expect(edges).not.toContain(excluded);

  await query
    .insertInto('userPreferences')
    .values({
      key: profileRightsKey(profileId),
      userId: actor.id,
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Tabelle lesen',
      }),
    })
    .execute();
  expect(JSON.stringify((await inspect()).refs)).not.toContain(hidden.id);
  expect((await inspect()).backward.get(target)).toEqual(consumers);
  await query
    .deleteFrom('userPreferences')
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(profileId))
    .execute();

  // Without a source head, the retained table-bound history still blocks a type change.
  await query
    .deleteFrom('officeEvidenceObjects')
    .where('id', '=', objectId)
    .execute();
  await query
    .deleteFrom('officeEvidenceSources')
    .where('id', '=', sourceId)
    .execute();
  const history = () =>
    query
      .selectFrom('officeEvidenceEvents')
      .selectAll()
      .orderBy('id')
      .execute();
  const storedHistory = await history();
  expect((await inspect()).backward.get(target)).toBeUndefined();
  await expect(revise(1, { newType: 'Ganzzahl' })).rejects.toMatchObject({
    status: 409,
    detail: expect.stringContaining(
      'Stored order evidence contains incompatible values',
    ),
  });
  expect(await persisted()).toEqual(before);
  expect(await history()).toEqual(storedHistory);
});
