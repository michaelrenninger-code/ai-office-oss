import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, afterEach } from 'vitest';
import {
  fenceFlow,
  proposeReviewed,
  transactReviewed,
  type EditorTarget,
  type Proposal,
} from '../../server/providers/crm/office-editor-ledger.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import { recordActivation } from '../../server/providers/crm/office-modul-activation.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
const directories: string[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.destroy();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
async function setup(filename = ':memory:') {
  const metadataStore = new InMemoryCollectionMetadataStore();
  const connect = async () => {
    const db = createDatabaseManager({
      default: 'main',
      connections: { main: sqlite({ filename }) },
      metadataStore,
    });
    databases.push(db);
    await db.connect();
    return db;
  };
  let db = await connect();
  const builder = db.builder();
  for (const m of [bindingSchema, versions, states, ledger])
    await m.up({ builder } as never);
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
    c.string('updatedAt');
  });
  await builder.createCollection('testEffects', (c) => {
    c.string('id');
    c.string('name');
    c.primary('id');
  });
  const actor = {
    id: 'u',
    capabilities: { 'settings.manage': true },
  } as unknown as Actor;
  const profileId = randomUUID(),
    flowId = randomUUID();
  const d = {
    profileId,
    profileName: 'Werk',
    name: 'Test',
    instructions: 'Prüfen',
    goals: ['O5'],
    event: '',
    kind: 'automation',
    mapping: [],
    start: 'manual',
  };
  await db
    .query()
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: actor.id,
      flowId,
      revision: 1,
      definition: JSON.stringify(d),
      savedAt: new Date().toISOString(),
    })
    .execute();
  await db
    .query()
    .insertInto('officeFlowStates')
    .values({
      ownerId: actor.id,
      flowId,
      revision: 1,
      sequence: 1,
      state: 'active',
      changedAt: new Date().toISOString(),
    })
    .execute();
  await db
    .query()
    .insertInto('userPreferences')
    .values({
      userId: actor.id,
      key: 'office.r14.' + profileId + '.5.0',
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Aufgabe, Freigeben',
      }),
    })
    .execute();
  const cursor = { id: 'one', revision: 1, at: '2020-01-01T10:00:00.000Z' };
  const proposal: Proposal = {
    start: {
      flowId,
      revision: 1,
      sequence: 1,
      tenantId: 't',
      profileId,
      actorId: 'u',
      cursor,
      eventId: JSON.stringify([cursor.id, cursor.revision, cursor.at]),
    },
    schedule: {
      start: '2020-01-01',
      end: '2020-01-03',
      time: '10:00',
      zone: 'UTC',
      everyDays: 1,
      except: [],
      gap: 'stop',
      fold: 'stop',
    },
    expiresAt: Date.now() + 60000,
    effects: ['a', 'b'].map((id) => ({
      operation: 'task',
      profileId,
      tenantId: 't',
      userId: 'u',
      targetId: id,
      relationshipId: 'r',
      businessId: id,
      revision: 1,
      sourceVersion: 'v1',
      ruleVersion: 'v1',
      payload: { id },
    })),
  };
  const access = {
    actor: true,
    profile: true,
    service: true,
    row: true,
    field: true,
    source: true,
    expiresAt: proposal.expiresAt,
  };
  const target: EditorTarget = {
    reload: async (_q, effect) => ({ effect, access }),
    apply: async (q, key, e) => {
      await q
        .insertInto('testEffects')
        .values({ id: key, name: e.targetId })
        .execute();
      return e.targetId;
    },
  };
  const propose = (prior?: { id: string; revision: number }) =>
    proposeReviewed(db, actor, 't', proposal, target, prior);
  const submit = (
    state: { id: string; revision: number },
    action: 'confirm' | 'execute' | 'cancel',
  ) =>
    transactReviewed(
      db,
      actor,
      't',
      { id: state.id, revision: state.revision, action },
      target,
    );
  const effects = () =>
    db.query().selectFrom('testEffects').select('name').execute();
  const save = (revision: number, sequence?: number) =>
    db.transaction(async ({ query: q }) => {
      const definition = flowDefinition.parse({
        ...d,
        name: 'Fassung ' + revision,
      });
      await q
        .insertInto('officeFlowVersions')
        .values({
          id: randomUUID(),
          ownerId: actor.id,
          flowId,
          revision,
          definition: JSON.stringify(definition),
          savedAt: new Date().toISOString(),
        })
        .execute();
      if (sequence === undefined) return;
      await fenceFlow(q, actor.id, 'profile:' + profileId);
      await fenceFlow(q, actor.id, flowId);
      await recordActivation(
        q,
        actor.id,
        { flowId, profileId, revision, sequence },
        {
          ok: true,
          reason: '',
          foreign: true,
          duplicate: true,
          ambiguous: true,
          empty: true,
          revoked: true,
          channels: [],
        },
        [],
        definition,
      );
      await q
        .insertInto('officeFlowStates')
        .values({
          ownerId: actor.id,
          flowId,
          revision,
          sequence,
          state: 'active',
          changedAt: new Date().toISOString(),
        })
        .execute();
    });
  const reopen = async () => {
    await db.destroy();
    databases.splice(databases.indexOf(db), 1);
    db = await connect();
  };
  return {
    actor,
    get db() {
      return db;
    },
    proposal,
    access,
    target,
    propose,
    submit,
    effects,
    save,
    reopen,
    connect,
  };
}
it('commits two operations and one cursor, returns the same receipt and rejects a different replay', async () => {
  const x = await setup();
  const pending = await x.propose();
  await expect(x.submit(pending, 'execute')).rejects.toThrow();
  const approved = await x.submit(pending, 'confirm');
  const result = await x.submit(approved, 'execute');
  expect(result.receipts).toEqual(['a', 'b']);
  expect(await x.submit(approved, 'execute')).toEqual(result);
  expect(await x.effects()).toHaveLength(2);
  expect(
    await x.db
      .query()
      .selectFrom('officeEditorLedger')
      .select('entry')
      .where('kind', '=', 'cursor')
      .execute(),
  ).toHaveLength(1);
  await expect(x.propose()).rejects.toThrow();
  x.access.row = false;
  await expect(x.submit(approved, 'execute')).rejects.toThrow();
});
it('rolls back both effects, receipts and consent consumption after a partial failure', async () => {
  const x = await setup();
  const a = await x.submit(await x.propose(), 'confirm');
  const apply = x.target.apply;
  x.target.apply = async (q, key, e) => {
    if (e.targetId === 'b') throw Error('offline');
    return apply(q, key, e);
  };
  await expect(x.submit(a, 'execute')).rejects.toThrow('offline');
  expect(await x.effects()).toEqual([]);
  x.target.apply = apply;
  expect((await x.submit(a, 'execute')).receipts).toHaveLength(2);
});
it('invalidates old approval after an answer and blocks stale profile, revoked rights or version', async () => {
  const x = await setup();
  const first = await x.submit(await x.propose(), 'confirm');
  x.proposal.effects[0].payload = { answer: 'new' };
  const second = await x.propose(first);
  await expect(x.submit(first, 'execute')).rejects.toThrow();
  x.access.field = false;
  await expect(x.submit(second, 'confirm')).rejects.toThrow();
  x.access.field = true;
  const current = await x.submit(second, 'confirm');
  await x.db
    .query()
    .insertInto('officeFlowStates')
    .values({
      ownerId: 'u',
      flowId: x.proposal.start.flowId,
      sequence: 2,
      revision: 1,
      state: 'paused',
      changedAt: new Date().toISOString(),
    })
    .execute();
  await expect(x.submit(current, 'execute')).rejects.toThrow();
  expect(await x.effects()).toEqual([]);
});
import {
  flowDefinition,
  listOfficeFlows,
} from '../../server/providers/crm/office-flows.js';
import { changeOfficeState } from '../../server/providers/crm/office-state.js';
it('keeps an active version while a new draft is edited and lets the owner pause it', async () => {
  const x = await setup();
  const { flowId, profileId } = x.proposal.start;
  const row = await x.db
    .query()
    .selectFrom('officeFlowVersions')
    .select('definition')
    .executeTakeFirst();
  await x.db
    .query()
    .insertInto('officeFlowVersions')
    .values({
      id: randomUUID(),
      ownerId: 'u',
      flowId,
      revision: 2,
      definition: row!.definition,
      savedAt: new Date().toISOString(),
    })
    .execute();
  const list = () => listOfficeFlows(x.db, x.actor);
  expect((await list()).filter((v) => v.active).map((v) => v.revision)).toEqual(
    [1],
  );
  const command = {
    flowId,
    profileId,
    revision: 1,
    sequence: 1,
    state: 'paused' as const,
    confirm: true as const,
  };
  await changeOfficeState(x.db, x.actor, command);
  expect((await list()).filter((v) => v.active)).toEqual([]);
  await expect(changeOfficeState(x.db, x.actor, command)).rejects.toThrow();
});
import {
  manageProvider,
  trialProviderInput,
  providerBindings,
} from '../../server/providers/crm/office-editor-provider.js';
it('checks simulated model references before compare-and-swap and leaves a valid binding intact on failure', async () => {
  const x = await setup();
  const profileId = x.proposal.start.profileId;
  const input = trialProviderInput.parse({
    profileId,
    slot: '',
    action: 'check',
    candidate: {
      service: 'Anthropic',
      models: ['Analyse'],
      reference: 'valid',
      tasks: ['Planung'],
      enabled: true,
    },
  });
  expect(await manageProvider(x.db, x.actor, input)).toMatchObject({
    revision: 0,
    available: true,
  });
  input.action = 'replace';
  input.expectedRevision = 0;
  expect((await manageProvider(x.db, x.actor, input)).revision).toBe(1);
  await expect(manageProvider(x.db, x.actor, input)).rejects.toThrow();
  input.expectedRevision = 1;
  input.candidate.reference = 'invalid';
  await expect(manageProvider(x.db, x.actor, input)).rejects.toThrow();
  const d = {
    profileId,
    goals: ['O5'],
    instructions: 'Test',
    kind: 'workflow',
  } as Parameters<typeof providerBindings>[2];
  const resolve = (model: string) =>
    providerBindings(x.db.query(), 'u', d, [{ Modell: model, Name: 'A' }], []);
  const result = await resolve('Analyse');
  expect(result.refs[0].services).toEqual([
    { modelService: 'Anthropic', revision: 1, slot: '', model: 'Analyse' },
  ]);
  expect(JSON.stringify(result.refs)).not.toContain('reference');
  expect((await resolve('Kompakt')).issue).toBeTruthy();
  d.instructions = 'x'.repeat(8200);
  expect((await resolve('Analyse')).issue).toBeTruthy();
});
it('rejects expired proposals, profile substitution and cancelled consent', async () => {
  const x = await setup();
  const expires = x.proposal.expiresAt;
  x.proposal.expiresAt = Date.now() - 1;
  await expect(x.propose()).rejects.toThrow();
  x.proposal.expiresAt = expires;
  const profile = x.proposal.start.profileId;
  x.proposal.start.profileId = randomUUID();
  await expect(x.propose()).rejects.toThrow();
  x.proposal.start.profileId = profile;
  const approved = await x.submit(await x.propose(), 'confirm');
  expect((await x.submit(approved, 'cancel')).status).toBe('cancelled');
  await expect(x.submit(approved, 'execute')).rejects.toThrow();
  expect(await x.effects()).toEqual([]);
});
it('serializes competing consumes of one confirmation', async () => {
  const x = await setup();
  const approved = await x.submit(await x.propose(), 'confirm');
  const results = await Promise.all([
    x.submit(approved, 'execute'),
    x.submit(approved, 'execute'),
  ]);
  expect(await x.effects()).toHaveLength(2);
  expect(results[0]).toEqual(results[1]);
});
it('rejects ambiguous receipts and rolls back all effects until every operation has a distinct receipt', async () => {
  const x = await setup();
  const approved = await x.submit(await x.propose(), 'confirm');
  const apply = x.target.apply;
  for (const receipt of ['a', '  ']) {
    x.target.apply = async (q, key, e) => {
      const actual = await apply(q, key, e);
      return e.targetId === 'b' ? receipt : actual;
    };
    await expect(x.submit(approved, 'execute')).rejects.toThrow();
    expect(await x.effects()).toEqual([]);
  }
  x.target.apply = apply;
  expect((await x.submit(approved, 'execute')).receipts).toEqual(['a', 'b']);
});

it('reopens an interrupted run after two replacements and offers only current, unreceipted work', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'office-ledger-'));
  directories.push(directory);
  const x = await setup(join(directory, 'office.sqlite'));
  const { proposal: p, actor, target } = x;
  delete p.start.cursor;
  delete p.schedule;
  p.start.eventId = 'manual-event';
  const [a, b] = p.effects;
  const c = { ...b, targetId: 'c', businessId: 'c', payload: { id: 'c' } };
  p.effects = [a, b, c];

  const sourceKey = 'test.source';
  const grantKey = 'office.r14.' + p.start.profileId + '.5.0';
  await x.db
    .query()
    .insertInto('userPreferences')
    .values({
      userId: actor.id,
      key: sourceKey,
      value: JSON.stringify('v1'),
    })
    .execute();
  const setPreference = async (key: string, value: unknown) =>
    x.db
      .query()
      .updateTable('userPreferences')
      .set({ value: JSON.stringify(value) })
      .where('userId', '=', actor.id)
      .where('key', '=', key)
      .execute();
  const liveSource: NonNullable<EditorTarget['canReplay']> = async (q, e) => {
    const row = await q
      .selectFrom('userPreferences')
      .select('value')
      .where('userId', '=', actor.id)
      .where('key', '=', sourceKey)
      .executeTakeFirst();
    return jsonValue(row?.value) === e.sourceVersion;
  };
  target.canReplay = liveSource;
  target.reload = async (q, e) => {
    if (!(await liveSource(q, e))) return;
    const applied = await q
      .selectFrom('testEffects')
      .select('name')
      .where('name', '=', e.targetId)
      .executeTakeFirst();
    if (!applied) return { effect: e, access: x.access };
  };
  const approve = async () => x.submit(await x.propose(), 'confirm');
  const waiting = await approve();
  p.effects = [a];
  const first = await x.submit(await approve(), 'execute');

  await x.save(2, 2);
  p.start.revision = 2;
  p.start.sequence = 2;
  p.effects = [b];
  const second = await x.submit(await approve(), 'execute');
  await x.save(3);
  await x.save(4, 3);

  await x.reopen();
  await expect(x.submit(waiting, 'execute')).rejects.toMatchObject({
    code: 'conflict',
  });
  expect(await x.effects()).toEqual([{ name: 'a' }, { name: 'b' }]);

  p.start.revision = 4;
  p.start.sequence = 3;
  p.effects = [a, b, c];
  await setPreference(sourceKey, 'v4');
  await expect(x.propose(waiting)).rejects.toMatchObject({ code: 'forbidden' });
  p.effects = p.effects.map((effect) => ({ ...effect, sourceVersion: 'v4' }));
  const recovered = await x.propose(waiting);
  expect(recovered).toMatchObject({
    id: waiting.id,
    revision: waiting.revision + 1,
    status: 'proposed',
    remaining: [2],
    receipts: [],
  });
  await expect(x.submit(waiting, 'execute')).rejects.toMatchObject({
    code: 'conflict',
  });
  await expect(x.submit(recovered, 'execute')).rejects.toMatchObject({
    code: 'conflict',
  });
  const approved = await x.submit(recovered, 'confirm');
  await setPreference(grantKey, {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Aufgabe',
  });
  await expect(x.submit(approved, 'execute')).rejects.toMatchObject({
    code: 'forbidden',
  });
  expect(await x.effects()).toHaveLength(2);
  await setPreference(grantKey, {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Aufgabe, Freigeben',
  });
  const peer = await x.connect();
  const [completed, repeated] = await Promise.all([
    x.submit(approved, 'execute'),
    transactReviewed(
      peer,
      actor,
      't',
      { id: approved.id, revision: approved.revision, action: 'execute' },
      target,
    ),
  ]);
  expect(completed).toMatchObject({ status: 'completed', receipts: ['c'] });
  expect(repeated).toEqual(completed);
  expect(await x.effects()).toEqual([
    { name: 'a' },
    { name: 'b' },
    { name: 'c' },
  ]);
  await expect(x.propose()).rejects.toMatchObject({ code: 'conflict' });

  const audit = async (kind: string) => {
    const rows = await x.db
      .query()
      .selectFrom('officeEditorLedger')
      .select('entry')
      .where('kind', '=', kind)
      .execute();
    return rows.map(({ entry }) => jsonValue(entry));
  };
  expect(await audit('receipt')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: first.id, revision: 1, receipt: 'a' }),
      expect.objectContaining({ id: second.id, revision: 2, receipt: 'b' }),
      expect.objectContaining({ id: completed.id, revision: 4, receipt: 'c' }),
    ]),
  );
  expect(await audit('receipt')).toHaveLength(3);
  expect(await audit('confirmed')).toContainEqual(
    expect.objectContaining({
      id: waiting.id,
      revision: waiting.revision,
      proposal: expect.objectContaining({
        start: expect.objectContaining({ revision: 1 }),
      }),
    }),
  );
  expect(await audit('completed')).toContainEqual(
    expect.objectContaining({
      id: waiting.id,
      revision: completed.revision,
      confirmedBy: actor.id,
      skipped: [
        expect.objectContaining({ id: first.id, revision: first.revision }),
        expect.objectContaining({ id: second.id, revision: second.revision }),
      ],
      proposal: expect.objectContaining({ effects: [p.effects[2]] }),
    }),
  );

  await x.reopen();
  expect(await x.submit(approved, 'execute')).toEqual(completed);
  await setPreference(sourceKey, 'v5');
  await expect(x.submit(approved, 'execute')).rejects.toMatchObject({
    code: 'forbidden',
  });
  expect(await audit('receipt')).toHaveLength(3);
});

it('requires a new review after overlap and rejects a receipt with a stale review reference', async () => {
  const x = await setup();
  const { proposal: p } = x;
  delete p.start.cursor;
  delete p.schedule;
  p.start.eventId = 'overlap';
  const selection = p.effects;
  const waiting = await x.submit(await x.propose(), 'confirm');
  p.effects = [selection[0]];
  await x.submit(await x.submit(await x.propose(), 'confirm'), 'execute');
  p.effects = selection;
  await expect(x.submit(waiting, 'execute')).rejects.toMatchObject({
    code: 'conflict',
  });
  expect(await x.effects()).toEqual([{ name: 'a' }]);

  const recovered = await x.propose();
  expect(recovered).toMatchObject({ status: 'proposed', remaining: [1] });

  const row = await x.db
    .query()
    .selectFrom('officeEditorLedger')
    .select(['stream', 'entry'])
    .where('kind', '=', 'receipt')
    .executeTakeFirstOrThrow();
  await x.db
    .query()
    .updateTable('officeEditorLedger')
    .set({
      entry: JSON.stringify({
        ...(jsonValue(row.entry) as object),
        id: recovered.id,
      }),
    })
    .where('stream', '=', row.stream)
    .where('revision', '=', 1)
    .execute();
  await expect(x.propose()).rejects.toMatchObject({ code: 'conflict' });
  expect(await x.effects()).toEqual([{ name: 'a' }]);
});
