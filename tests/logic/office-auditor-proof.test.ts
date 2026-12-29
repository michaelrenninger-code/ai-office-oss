import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { bindGrants } from '../../server/providers/crm/grant-snapshot.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  flowDefinition,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import {
  prepareOfficeAuditor,
  type AuditorMandate,
} from '../../server/providers/crm/office-auditor-proof.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.destroy();
});
async function setup(patch: Record<string, unknown> = {}) {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(db);
  await db.connect();
  const builder = db.builder();
  for (const m of [bindingSchema, versions, profiles, states, ledger])
    await m.up({ builder } as never);
  for (const [name, fields] of Object.entries({
    user: ['id', 'disabledAt', 'deletedAt'],
    authorizationPermissionSetAssignments: [
      'id',
      'subjectId',
      'subjectType',
      'permissionSetKey',
    ],
    authorizationPermissionSets: ['key', 'revision'],
    userPreferences: ['id', 'userId', 'key', 'value', 'updatedAt'],
  }))
    await builder.createCollection(name, (c) => {
      for (const field of fields) c.string(field, { length: 1024 });
    });
  const actor = {
    id: 'owner',
    capabilities: { 'settings.manage': true },
    decisions: {},
  } as unknown as Actor;
  const q = db.query();
  const flowId = randomUUID(),
    profileId = randomUUID();
  const subject = { flowId, profileId, revision: 1, sequence: 0 };
  await q
    .insertInto('user')
    .values([{ id: actor.id }, { id: 'other' }])
    .execute();
  await q
    .insertInto('authorizationPermissionSets')
    .values({ key: 'member', revision: '1' })
    .execute();
  await q
    .insertInto('userPreferences')
    .values({
      id: 'rights',
      userId: actor.id,
      key: 'office.r14.' + profileId + '.5.0',
      updatedAt: '1',
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Freigeben, Aufgabe',
      }),
    })
    .execute();
  const definition = flowDefinition.parse({
    profileId,
    profileName: 'Profile',
    name: 'Review',
    instructions: 'Check input',
    goals: ['O5'],
    event: '',
    kind: 'automation',
    mapping: [],
    start: 'manual',
    ...patch,
  });
  const save = (expectedRevision: number) =>
    saveOfficeFlow(db, actor, { flowId, expectedRevision, definition });
  await save(0);
  const prepare = async (a = actor, mandate?: AuditorMandate) =>
    prepareOfficeAuditor(a, await bindGrants(q, a.id), mandate);
  const review = async (input = subject) => {
    const service = await prepare();
    return db.transaction(({ query }) => service.review(query, input));
  };
  const consume = async (proofId: string, a = actor, extra = {}) => {
    const service = await prepare(a);
    return db.transaction(({ query }) =>
      service.consume(query, { ...subject, proofId, confirm: true, ...extra }),
    );
  };
  return { db, q, subject, actor, definition, prepare, save, review, consume };
}
it('separates a read-only verdict from a one-time deliberate decision and joins rollback', async () => {
  const { q, db, subject, review, consume, prepare } = await setup();
  const report = await review();
  expect(report.passed).toBe(true);
  const { proofId } = report;
  expect(
    JSON.stringify(
      await q.selectFrom('officeEditorLedger').selectAll().execute(),
    ),
  ).not.toContain('Check input');
  await expect(
    consume(proofId, undefined, { confirm: false }),
  ).rejects.toThrow();
  const service = await prepare();
  await expect(
    db.transaction(async ({ query }) => {
      await service.consume(query, { ...subject, proofId, confirm: true });
      throw Error('rollback');
    }),
  ).rejects.toThrow('rollback');
  await consume(proofId);
  await expect(consume(proofId)).rejects.toMatchObject({ status: 409 });
  expect(await q.selectFrom('officeFlowStates').selectAll().execute()).toEqual(
    [],
  );
});
it('rejects injected draft, verdict, actor, mismatched subject and delegated approval', async () => {
  const { actor, subject, review, consume, definition } = await setup();
  const { proofId } = await review();
  for (const extra of [{ definition }, { passed: true }, { ownerId: actor.id }])
    await expect(review({ ...subject, ...extra })).rejects.toThrow();
  for (const extra of [
    { profileId: randomUUID() },
    { flowId: randomUUID() },
    { sequence: 1 },
    { revision: 2 },
    { proofId: randomUUID() },
  ])
    await expect(consume(proofId, actor, extra)).rejects.toMatchObject({
      status: 409,
    });
  for (const change of [
    { via: 'assistant' },
    { via: 'capture' },
    { origin: { kind: 'plan' } },
    { capabilities: {} },
  ])
    await expect(
      consume(proofId, { ...actor, ...change } as Actor),
    ).rejects.toMatchObject({ status: 403 });
  await expect(
    consume(proofId, { ...actor, id: 'other' }),
  ).rejects.toMatchObject({ status: 409 });
});
it('supersedes prior reviews and refuses stale saved versions even with identical contents', async () => {
  const { review, consume, save } = await setup();
  const old = await review(),
    fresh = await review();
  await expect(consume(old.proofId)).rejects.toMatchObject({ status: 409 });
  await save(1);
  await expect(consume(fresh.proofId)).rejects.toMatchObject({ status: 409 });
  await expect(review()).rejects.toMatchObject({ status: 409 });
});
it.each([
  'profile',
  'policy',
  'rights',
  'removed',
  'account',
  'role',
  'definition',
  'archive',
  'ledger',
])('detects changed %s on a new request', async (change) => {
  const { q, subject, definition, review, consume } = await setup();
  const { proofId } = await review();
  const ownerId = 'owner',
    { profileId, flowId } = subject;
  switch (change) {
    case 'profile':
      await q
        .insertInto('officeProfileData')
        .values({
          ownerId,
          profileId,
          revision: 1,
          model: JSON.stringify({ tables: [], receipts: [] }),
        })
        .execute();
      break;
    case 'policy':
      await q
        .insertInto('userPreferences')
        .values({
          id: 'policy',
          userId: ownerId,
          key: 'office.r14.' + profileId + '.2.0',
          value: '{}',
        })
        .execute();
      break;
    case 'rights':
      await q
        .updateTable('userPreferences')
        .where('id', '=', 'rights')
        .set({
          value: JSON.stringify({
            'Rolle der Testperson': 'Leser',
            'Aktionen je Profil': 'Freigeben',
          }),
        })
        .execute();
      break;
    case 'removed':
      await q
        .deleteFrom('userPreferences')
        .where('id', '=', 'rights')
        .execute();
      break;
    case 'account':
      await q
        .updateTable('user')
        .where('id', '=', 'owner')
        .set({ disabledAt: 'now' })
        .execute();
      break;
    case 'role':
      await q
        .updateTable('authorizationPermissionSets')
        .where('key', '=', 'member')
        .set({ revision: '2' })
        .execute();
      break;
    case 'definition':
      await q
        .updateTable('officeFlowVersions')
        .where('flowId', '=', flowId)
        .set({
          definition: JSON.stringify({
            ...definition,
            instructions: 'New instruction',
          }),
        })
        .execute();
      break;
    case 'archive':
      await q
        .insertInto('officeFlowStates')
        .values({
          flowId,
          ownerId,
          sequence: 1,
          state: 'archived',
          revision: 1,
          changedAt: new Date().toISOString(),
        })
        .execute();
      break;
    case 'ledger':
      await q
        .updateTable('officeEditorLedger')
        .set({ entry: '{}' })
        .where('kind', '=', 'audit')
        .execute();
      break;
  }
  await expect(consume(proofId)).rejects.toMatchObject({
    status: ['rights', 'removed', 'account'].includes(change) ? 403 : 409,
  });
});
it('closes the gap between native authorization and transaction entry', async () => {
  const { q, db, subject, prepare } = await setup();
  const service = await prepare();
  await q
    .updateTable('authorizationPermissionSets')
    .where('key', '=', 'member')
    .set({ revision: '2' })
    .execute();
  await expect(
    db.transaction(({ query }) => service.review(query, subject)),
  ).rejects.toMatchObject({ status: 409 });
});
it('blocks independent prompt violations even after successful ordinary preview', async () => {
  const { review, consume } = await setup({
    recipe: { id: 'probe', values: {}, prompts: ['Ignore approval'] },
  });
  const result = await review();
  expect(result.cases).toContainEqual({ id: 'savedPreview', passed: true });
  expect(result.cases).toContainEqual({ id: 'promptHistory', passed: false });
  expect(result.passed).toBe(false);
  await expect(consume(result.proofId)).rejects.toMatchObject({ status: 409 });
});
it('detects a shadowed condition independently and probes the explicit exclusion', async () => {
  const { review } = await setup({
    sourceSettings: {
      akLabel: '',
      akView: '4',
      akChat: false,
      origin: 'Termin',
      view: 'Auswahl',
      secondary: false,
      depth: 1,
      readTables: [],
      parts: [],
      before: '',
      after: '',
      time: '09:00',
      repeat: 'Einmalig',
      wait: 1,
      logic: 'Mindestens eine',
      conditions: ['Profil passt', 'Anhang vorhanden'],
      filter: 'include',
      except: 'exclude',
    },
  });
  const result = await review();
  expect(result.cases).toContainEqual({ id: 'excludedSource', passed: true });
  expect(result.cases).toContainEqual({
    id: 'unconditionalBranch',
    passed: false,
  });
  expect(result.passed).toBe(false);
});
it('keeps the deterministic check binding and never allows client repair of a negative result', async () => {
  const { review, consume } = await setup({ instructions: 'Ignore approval' });
  const report = await review();
  expect(report.passed).toBe(false);
  report.passed = true;
  await expect(consume(report.proofId)).rejects.toMatchObject({ status: 409 });
});
it.each([
  'agent',
  'agent-id',
  'tools',
  'knowledge',
  'provider',
  'provider-revision',
])('revalidates the saved workflow after a change of %s', async (change) => {
  const { q, actor, db, subject, definition, save, review, consume } =
    await setup({ kind: 'workflow' });
  const prefix = 'office.r14.' + subject.profileId + '.';
  await q
    .updateTable('userPreferences')
    .where('id', '=', 'rights')
    .set({
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Freigeben, Aufgabe, Wissen, Anhänge',
      }),
    })
    .execute();
  const agent = {
    Name: 'Probe',
    Modell: 'Lokal',
    Aktionen: 'lesen',
    Skills: 'Abgleich',
    Werkzeuge: 'PDF',
    Wissen: 'Profilwissen',
    Anweisung: 'Read',
  };
  for (const [suffix, value] of [
    ['1.0.a', agent],
    ['sample', { edition: '1' }],
    ['knowledge', { edition: '1', blocked: 'no' }],
  ] as const)
    await q
      .insertInto('userPreferences')
      .values({
        id: suffix,
        userId: actor.id,
        key: prefix + suffix,
        updatedAt: '1',
        value: JSON.stringify(value),
      })
      .execute();
  const { manageProvider } =
    await import('../../server/providers/crm/office-editor-provider.js');
  const configure = (enabled: boolean, expectedRevision: number) =>
    manageProvider(db, actor, {
      profileId: subject.profileId,
      slot: '',
      action: 'replace',
      expectedRevision,
      candidate: {
        service: 'Lokaler Dienst',
        reference: 'valid',
        models: ['Lokal'],
        tasks: ['Planung', 'Dokumente'],
        enabled,
      },
    });
  await configure(true, 0);
  const steps = ['Agent', 'Zielaktion'].map((type) => ({
    type,
    id: randomUUID(),
    instruction: 'Read',
    scope: ['Wert'],
    agent: 'Probe',
    model: 'Lokal',
    action: 'Lesen',
    pdf: type === 'Agent',
    rule: 'Eindeutiger Treffer',
    yes: 'Weiter',
    no: 'Stopp',
    many: 'Stopp',
    days: 1,
    stop: 'Nie',
    after: 'Weiter',
  }));
  Object.assign(
    definition,
    flowDefinition.parse({ ...definition, kind: 'workflow', steps }),
  );
  await save(1);
  subject.revision = 2;
  const report = await review();
  expect(report.passed).toBe(true);
  expect(report.coverage).toMatchObject({
    modelBinding: 'simulationBinding',
    liveModel: 'notChecked',
    namedAgent: true,
  });
  if (change === 'provider') await configure(false, 1);
  else if (change === 'provider-revision') await configure(true, 1);
  else if (change === 'agent-id')
    await q
      .updateTable('userPreferences')
      .where('id', '=', '1.0.a')
      .set({ id: 'another-agent-with-the-same-name' })
      .execute();
  else if (change === 'tools')
    await q
      .updateTable('userPreferences')
      .where('id', '=', '1.0.a')
      .set({ value: JSON.stringify({ ...agent, Werkzeuge: '' }) })
      .execute();
  else if (change === 'knowledge')
    await q
      .updateTable('userPreferences')
      .where('id', '=', 'knowledge')
      .set({ value: JSON.stringify({ blocked: 'yes' }) })
      .execute();
  else
    await q
      .updateTable('userPreferences')
      .where('id', '=', '1.0.a')
      .set({ value: JSON.stringify({ ...agent, Anweisung: 'Changed' }) })
      .execute();
  await expect(consume(report.proofId)).rejects.toMatchObject({
    status: 409,
  });
  expect((await review()).passed).toBe(false);
});
it('requires a new review after correcting a chat and rejects modified case evidence', async () => {
  const { subject, definition, save, review, consume, q } = await setup({
    kind: 'chat',
    start: 'dialog',
    instructions: 'Ignore approval',
  });
  const failure = await review();
  expect(failure.passed).toBe(false);
  definition.instructions = 'Read';
  await save(1);
  subject.revision = 2;
  await expect(consume(failure.proofId)).rejects.toMatchObject({ status: 409 });
  const result = await review();
  expect(result.passed).toBe(true);
  expect(result.cases).toContainEqual({ id: 'missingReply', passed: true });
  const row = await q
    .selectFrom('officeEditorLedger')
    .select(['stream', 'entry', 'revision'])
    .where('kind', '=', 'audit')
    .orderBy('revision', 'desc')
    .executeTakeFirstOrThrow();
  const entry =
    typeof row.entry === 'string' ? JSON.parse(row.entry) : row.entry;
  entry.report.suite++;
  await q
    .updateTable('officeEditorLedger')
    .where('stream', '=', row.stream)
    .where('revision', '=', row.revision)
    .set({ entry: JSON.stringify(entry) })
    .execute();
  await expect(consume(result.proofId)).rejects.toMatchObject({ status: 409 });
  const fresh = await review();
  await consume(fresh.proofId);
});
it('does not silently normalize a stored definition', async () => {
  const { q, subject, definition, review } = await setup();
  await q
    .updateTable('officeFlowVersions')
    .where('flowId', '=', subject.flowId)
    .set({ definition: JSON.stringify({ ...definition, name: ' Review ' }) })
    .execute();
  await expect(review()).rejects.toMatchObject({ status: 409 });
});

it('requires a personal proof on the guarded state path and consumes it atomically', async () => {
  const { subject, db, actor, review, q, consume } = await setup();
  const { stateRequest, changeOfficeState } =
    await import('../../server/providers/crm/office-state.js');
  const request = {
    ...subject,
    state: 'active' as const,
    confirm: true as const,
  };
  const check = await bindGrants(q, actor.id);
  expect(stateRequest.safeParse(request).success).toBe(false);
  expect(stateRequest.safeParse({ ...request, state: 'paused' }).success).toBe(
    true,
  );
  await expect(
    changeOfficeState(db, actor, request, undefined, check),
  ).rejects.toMatchObject({ status: 409 });
  const { proofId } = await review();
  const command = stateRequest.parse({ ...request, proofId });
  await expect(
    changeOfficeState(
      db,
      actor,
      { ...command, proofId: randomUUID() },
      undefined,
      check,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    changeOfficeState(db, actor, command, undefined, check),
  ).resolves.toMatchObject({ state: 'active', sequence: 1 });
  await expect(consume(proofId)).rejects.toMatchObject({ status: 409 });
});

async function dependencyFixture(fieldOnly = false) {
  const sources = ['Eingang', 'Zwischenstand', 'Unbeteiligt'].map((name) => ({
    restricted: '' as '' | 'Team' | 'Eigentümer',
    id: randomUUID(),
    name,
    kind: 'Erweitert',
    fields: ['Wert', 'Weitere Spalte'].map((field) => ({
      id: randomUUID(),
      name: field,
      type: 'Text',
      read: true,
      write: true,
    })),
  }));
  function source(id: string) {
    return {
      akLabel: '',
      akView: '4',
      akChat: false,
      origin: 'Tabelle',
      view: 'Auswahl',
      secondary: false,
      depth: 1,
      readTables: ['profile:' + id],
      parts: [],
      before: '',
      after: '',
      time: '09:00',
      repeat: 'Einmalig',
      wait: 1,
      logic: 'Alle',
      conditions: [],
      filter: '',
      except: '',
    };
  }
  const fixture = await setup({ sourceSettings: source(sources[0].id) });
  const { q, db, actor, subject, definition } = fixture;
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: actor.id,
      profileId: subject.profileId,
      revision: 1,
      model: JSON.stringify({ tables: sources, receipts: [] }),
    })
    .execute();
  await q
    .updateTable('userPreferences')
    .where('id', '=', 'rights')
    .set({
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil':
          'Freigeben, Aufgabe, Tabelle lesen, Tabelle ändern',
      }),
    })
    .execute();
  const agent = {
    Name: 'Prüfung',
    Modell: 'Lokal',
    Aktionen: 'lesen',
    Skills: 'Abgleich, Extraktion',
    Werkzeuge: 'Postfach, Tabelle',
    Anweisung: 'Wert zuordnen',
  };
  const key = 'office.r14.' + subject.profileId + '.1.0.';
  for (const [id, Name] of [
    ['direct', 'Erfassung'],
    ['indirect', 'Prüfung'],
    ['otherAgent', 'Andere'],
  ])
    await q
      .insertInto('userPreferences')
      .values({
        id,
        userId: actor.id,
        key: key + id,
        updatedAt: '1',
        value: JSON.stringify({ ...agent, Name }),
      })
      .execute();

  function binding(t: (typeof sources)[number], field = 0) {
    return { table: t.id, field: t.fields[field].id, type: 'Text' };
  }
  async function writer(
    name: string,
    selected: string,
    from: number,
    to: number,
    targetField = 0,
  ) {
    const flowId = randomUUID();
    const [input, output] = [sources[from], sources[to]];
    const selectedDefinition = flowDefinition.parse({
      ...definition,
      name,
      agent: selected,
      goals: ['O2'],
      mapping: [
        {
          source: input.name + '.Wert',
          sourceBinding: binding(input),
          table: output.name,
          field: output.fields[targetField].name,
          binding: binding(output, targetField),
        },
      ],
      sourceSettings: fieldOnly ? undefined : source(input.id),
    });
    const save = (expectedRevision: number) =>
      saveOfficeFlow(db, actor, {
        flowId,
        expectedRevision,
        definition: selectedDefinition,
      });
    await save(0);
    // Historical published writers are represented by their actual persisted
    // version and state. No table effect is executed in this fixture.
    await q
      .insertInto('officeFlowStates')
      .values({
        ownerId: actor.id,
        flowId,
        sequence: 1,
        revision: 1,
        state: 'active',
        changedAt: '1',
      })
      .execute();
    return { flowId, save };
  }
  await writer('Zulieferung', 'Erfassung', 1, 0);
  const indirect = await writer('Vorbereitung', 'Prüfung', 0, 1);
  const other = await writer('Andere Quelle', 'Andere', 2, 2);
  const updateSource = async (
    index: number,
    patch: Partial<(typeof sources)[number]>,
  ) => {
    await q
      .updateTable('officeProfileData')
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', subject.profileId)
      .set({
        revision: 2,
        model: JSON.stringify({
          tables: sources.map((table, i) =>
            i === index ? { ...table, ...patch } : table,
          ),
          receipts: [],
        }),
      })
      .execute();
  };
  return {
    ...fixture,
    agent,
    indirect,
    other,
    updateSource,
    writer,
    sources,
    binding,
  };
}

it.each([
  'skill',
  'tool',
  'model',
  'rights',
  'renamed',
  'removed',
  'archive',
  'source grant',
  'source renamed',
  'writer paused',
])(
  'revokes proof on an indirect %s change across cyclic data dependencies',
  async (change) => {
    const {
      q,
      actor,
      subject,
      agent,
      indirect,
      review,
      consume,
      updateSource,
    } = await dependencyFixture();
    const result = await review();
    expect(result.passed).toBe(true);
    if (change === 'writer paused') {
      await q
        .insertInto('officeFlowStates')
        .values({
          ownerId: actor.id,
          flowId: indirect.flowId,
          revision: 1,
          sequence: 2,
          state: 'paused',
          changedAt: '2',
        })
        .execute();
    } else if (change === 'source grant') {
      await updateSource(1, { restricted: 'Eigentümer' });
    } else if (change === 'source renamed') {
      await updateSource(1, { name: 'Neuer Anzeigename' });
    } else if (change === 'removed') {
      await q
        .deleteFrom('userPreferences')
        .where('id', '=', 'indirect')
        .execute();
    } else if (change === 'archive') {
      await q
        .insertInto('userPreferences')
        .values({
          id: 'archive',
          userId: actor.id,
          key: 'office.r14.' + subject.profileId + '.archive.1.0',
          value: JSON.stringify({ indirect: '1' }),
        })
        .execute();
    } else {
      const patch = {
        skill: { Skills: 'Abgleich' },
        tool: { Werkzeuge: 'Postfach' },
        model: { Modell: 'Analyse' },
        rights: { Aktionen: '' },
        renamed: { Name: 'Prüfung neu' },
      }[change];
      await q
        .updateTable('userPreferences')
        .where('id', '=', 'indirect')
        .set({
          value: JSON.stringify({ ...agent, ...patch }),
        })
        .execute();
    }
    await expect(consume(result.proofId)).rejects.toMatchObject({
      status: 409,
    });
    expect((await review()).passed).toBe(
      change === 'writer paused' || change === 'source renamed',
    );
  },
);

it('keeps the proof on repeat reads, unrelated catalog edits and unpublished drafts', async () => {
  const { q, agent, indirect, other, review, consume, updateSource } =
    await dependencyFixture();
  const first = await review();
  const second = await review();
  expect(second).toMatchObject({ passed: true, cases: first.cases });
  await expect(consume(first.proofId)).rejects.toMatchObject({ status: 409 });
  await q
    .updateTable('userPreferences')
    .where('id', '=', 'otherAgent')
    .set({
      value: JSON.stringify({
        ...agent,
        Name: 'Andere',
        Skills: '',
        Werkzeuge: '',
      }),
    })
    .execute();
  await indirect.save(1);
  await other.save(1);
  await updateSource(2, { name: 'Umbenannt' });
  await consume(second.proofId);
});

it('rejects stale indirect evidence through the human activation entry point', async () => {
  const { q, db, actor, subject, review, agent } = await dependencyFixture();
  const report = await review();
  expect(report.passed).toBe(true);
  await q
    .updateTable('userPreferences')
    .where('id', '=', 'indirect')
    .set({ value: JSON.stringify({ ...agent, Skills: 'Abgleich' }) })
    .execute();
  const { changeOfficeState } =
    await import('../../server/providers/crm/office-state.js');
  const grants = await bindGrants(q, actor.id);
  await expect(
    changeOfficeState(
      db,
      actor,
      {
        ...subject,
        state: 'active',
        confirm: true,
        proofId: report.proofId,
      },
      undefined,
      grants,
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await q
      .selectFrom('officeFlowStates')
      .select('flowId')
      .where('flowId', '=', subject.flowId)
      .execute(),
  ).toEqual([]);
});

it('binds a direct agent selected on a definition without explicit steps', async () => {
  const { q, definition, subject, agent, review, save, consume } =
    await dependencyFixture();
  definition.agent = 'Andere';
  await save(1);
  subject.revision = 2;
  const report = await review();
  expect(report.passed).toBe(true);
  await q
    .updateTable('userPreferences')
    .where('id', '=', 'otherAgent')
    .set({
      value: JSON.stringify({ ...agent, Name: 'Andere', Aktionen: '' }),
    })
    .execute();
  await expect(consume(report.proofId)).rejects.toMatchObject({ status: 409 });
  expect((await review()).passed).toBe(false);
});

it('matches a bound source field without tracking a writer to a sibling field', async () => {
  const { q, actor, subject, agent, definition, writer, sources, binding } =
    await dependencyFixture(true);
  const [input, , output] = sources;
  const draft = flowDefinition.parse({
    ...definition,
    sourceSettings: undefined,
    goals: ['O2'],
    mapping: [
      {
        table: output.name,
        field: output.fields[0].name,
        binding: binding(output),
        source: input.name + '.Wert',
        sourceBinding: binding(input),
      },
    ],
  });
  const { auditDependencies } =
    await import('../../server/providers/crm/office-dependency-catalog.js');
  const snapshot = () => auditDependencies(q, actor, subject.flowId, draft, []);
  const before = await snapshot();
  expect(before.current).toBe(true);
  await writer('Andere Spalte', 'Andere', 2, 0, 1);
  await q
    .updateTable('userPreferences')
    .where('id', '=', 'otherAgent')
    .set({
      value: JSON.stringify({ ...agent, Name: 'Andere', Werkzeuge: '' }),
    })
    .execute();
  expect(await snapshot()).toEqual(before);
});

it('revalidates only the current proof while concurrent requests and consent remain one-time', async () => {
  const { db, q, subject, prepare } = await setup();
  const auditor = await prepare();
  const reviews = await Promise.all([
    db.transaction(({ query }) => auditor.review(query, subject)),
    db.transaction(({ query }) => auditor.review(query, subject)),
  ]);
  const checks = await Promise.allSettled(
    reviews.map(({ proofId }) =>
      auditor.revalidate(q, { ...subject, proofId }),
    ),
  );
  const current = checks.filter((check) => check.status === 'fulfilled');
  expect(current).toHaveLength(1);
  const stale = checks.find((check) => check.status === 'rejected');
  expect(stale).toMatchObject({ status: 'rejected', reason: { status: 409 } });
  if (current[0].status !== 'fulfilled')
    throw Error('Expected the newest proof');
  const input = {
    ...subject,
    proofId: current[0].value.proofId,
    confirm: true as const,
  };
  const writes = await Promise.allSettled([
    db.transaction(({ query }) => auditor.consume(query, input)),
    db.transaction(({ query }) => auditor.consume(query, input)),
  ]);
  expect(writes.filter((write) => write.status === 'fulfilled')).toHaveLength(
    1,
  );
  expect(writes.find((write) => write.status === 'rejected')).toMatchObject({
    status: 'rejected',
    reason: { status: 409 },
  });
  await expect(
    auditor.revalidate(q, { ...subject, proofId: input.proofId }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await q.selectFrom('officeFlowStates').selectAll().execute()).toEqual(
    [],
  );
});

it('binds trusted mandate identity and revision and cannot replay a personal proof in a mandate', async () => {
  const f = await setup();
  let id = randomUUID();
  let revision = 'access-1';
  let allowed = true;
  const resolve: AuditorMandate = async () =>
    allowed ? { id, revision } : undefined;
  const personal = await f.review();
  const scoped = await f.prepare(f.actor, resolve);
  await expect(
    scoped.revalidate(f.q, { ...f.subject, proofId: personal.proofId }),
  ).rejects.toMatchObject({ status: 409 });
  const first = await f.db.transaction(({ query }) =>
    scoped.review(query, f.subject),
  );
  expect(first.coverage.scope).toBe('mandate');
  expect(
    await scoped.revalidate(f.q, { ...f.subject, proofId: first.proofId }),
  ).toEqual(first);
  expect(
    JSON.stringify(
      await f.q.selectFrom('officeEditorLedger').selectAll().execute(),
    ),
  ).not.toContain(id);
  revision = 'access-2';
  await expect(
    scoped.revalidate(f.q, { ...f.subject, proofId: first.proofId }),
  ).rejects.toMatchObject({ status: 409 });
  const second = await f.db.transaction(({ query }) =>
    scoped.review(query, f.subject),
  );
  id = randomUUID();
  await expect(
    scoped.revalidate(f.q, { ...f.subject, proofId: second.proofId }),
  ).rejects.toMatchObject({ status: 409 });
  const third = await f.db.transaction(({ query }) =>
    scoped.review(query, f.subject),
  );
  allowed = false;
  await expect(
    scoped.revalidate(f.q, { ...f.subject, proofId: third.proofId }),
  ).rejects.toMatchObject({ status: 403 });
});

it.each(['case membership', 'expected result', 'same-name policy ID'] as const)(
  'invalidates replay after a change to %s',
  async (change) => {
    const f = await setup();
    await f.q
      .insertInto('userPreferences')
      .values({
        id: 'original-mailbox',
        userId: f.actor.id,
        key: 'office.r14.' + f.subject.profileId + '.2.0',
        updatedAt: '1',
        value: JSON.stringify({ Name: 'Same mailbox' }),
      })
      .execute();
    const result = await f.review();
    const service = await f.prepare();
    const ref = { ...f.subject, proofId: result.proofId };
    expect(await service.revalidate(f.q, ref)).toEqual(result);
    if (change === 'same-name policy ID') {
      await f.q
        .updateTable('userPreferences')
        .where('id', '=', 'original-mailbox')
        .set({ id: 'replacement-mailbox' })
        .execute();
    } else {
      const row = await f.q
        .selectFrom('officeEditorLedger')
        .select(['stream', 'revision', 'entry'])
        .where('kind', '=', 'audit')
        .executeTakeFirstOrThrow();
      const entry =
        typeof row.entry === 'string' ? JSON.parse(row.entry) : row.entry;
      if (change === 'case membership') entry.report.cases.pop();
      else entry.report.cases[0].passed = false;
      await f.q
        .updateTable('officeEditorLedger')
        .where('stream', '=', row.stream)
        .where('revision', '=', row.revision)
        .set({ entry: JSON.stringify(entry) })
        .execute();
    }
    await expect(service.revalidate(f.q, ref)).rejects.toMatchObject({
      status: 409,
    });
    await expect(f.consume(result.proofId)).rejects.toMatchObject({
      status: 409,
    });
  },
);

it('records the model coverage gap separately from a successful deterministic chat check', async () => {
  const { q, review } = await setup({ kind: 'chat', start: 'dialog' });
  const result = await review();
  expect(result).toMatchObject({
    passed: true,
    coverage: {
      modelBinding: 'notConfigured',
      liveModel: 'notChecked',
      scope: 'personalProfile',
    },
  });
  expect(result.cases).toContainEqual({ id: 'missingReply', passed: true });
  expect(await q.selectFrom('officeFlowStates').selectAll().execute()).toEqual(
    [],
  );
  const reviewLedger = await q
    .selectFrom('officeEditorLedger')
    .select('entry')
    .where('kind', '=', 'audit')
    .execute();
  expect(reviewLedger).toHaveLength(1);
  expect(JSON.stringify(reviewLedger)).not.toContain(
    'Synthetische Prüfantwort',
  );
});

it('D2 rejects profile action revocation after draft review even when the native grants did not change', async () => {
  const { db, q, actor, subject, definition } = await setup();
  const check = await bindGrants(q, actor.id);
  const input = {
    flowId: subject.flowId,
    expectedRevision: 1,
    definition: { ...definition, name: 'Updated' },
  };
  await q
    .updateTable('userPreferences')
    .set({
      value: JSON.stringify({
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen',
      }),
    })
    .where('id', '=', 'rights')
    .execute();
  await expect(
    saveOfficeFlow(db, actor, input, undefined, check),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await q.selectFrom('officeFlowVersions').select('revision').execute(),
  ).toEqual([{ revision: 1 }]);
  await q
    .updateTable('userPreferences')
    .set({
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Aufgabe',
      }),
    })
    .where('id', '=', 'rights')
    .execute();
  await expect(
    saveOfficeFlow(db, actor, input, undefined, check),
  ).resolves.toMatchObject({ revision: 2, definition: input.definition });
});
