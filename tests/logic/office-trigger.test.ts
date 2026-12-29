import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import trials from '../../database/main/migrations/202612180004_office_trials.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  flowDefinition,
  saveFlow,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { dispatchOfficeTest } from '../../server/providers/crm/office-state.js';
import {
  listTrials,
  runTrial,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import {
  checkTrigger,
  syntheticTriggerFacts,
  triggerFacts,
  triggerIssue,
  type TriggerConfig,
  type TriggerFacts,
} from '../../server/providers/crm/office-trigger.js';
import { jsonValue } from '../../server/providers/crm/values.js';

const editor = {
  id: 'editor',
  capabilities: { 'settings.manage': true },
  decisions: {},
} as unknown as Actor;
const profileId = randomUUID();
const base = {
  name: 'Synthetische Auslöserprobe',
  profileId,
  profileName: 'Test',
  kind: 'automation',
  start: 'event',
  instructions: 'Beleg prüfen',
  goals: ['O1'],
  mapping: [],
};
const eventFacts = {
  localDay: '2026-10-25',
  time: '02:30',
  weekday: 7,
  attachment: true,
  before: 'Offen',
  after: 'Geprüft',
  fileSource: 'folder-a',
  fileName: 'Test.pdf',
};
const schedule = {
  event: 'Zeitplan',
  owner: 'operator-a',
  zone: 'Europe/Berlin',
  date: '2026-10-25',
  dst: 'Auslassen',
} as const;
const wait = {
  event: 'Antwort fehlt',
  sourceId: 'box-a',
  owner: 'operator-a',
  zone: 'Europe/Berlin',
} as const;
const observed = {
  kind: 'wait',
  direction: 'out',
  sourceId: 'box-a',
  owner: 'operator-a',
  threadId: 'conversation-a',
  messageId: 'sent-a',
  sentAt: '2026-03-28T09:00:00Z',
  observedAt: '2026-03-29T08:00:00Z',
} as const;
const answer = {
  kind: 'answer',
  direction: 'in',
  sourceId: 'box-a',
  threadId: 'conversation-a',
  inReplyTo: 'sent-a',
  at: observed.observedAt,
} as const;

function definition(trigger: TriggerConfig, settings = {}) {
  return flowDefinition.parse({
    ...base,
    event: trigger.event,
    sourceSettings: {
      ...sourceDefaults,
      origin:
        trigger.event === 'Datei'
          ? 'Dokument'
          : trigger.event === 'CRM-Änderung'
            ? 'Tabelle'
            : trigger.event === 'Zeitplan'
              ? 'Termin'
              : 'E-Mail',
      fileSource: trigger.event === 'Datei' ? trigger.sourceId : undefined,
      wait: 1,
      repeat: 'Einmalig',
      time: eventFacts.time,
      trigger,
      ...settings,
    },
  });
}

const mailParts = ['Mailtext', 'Anhänge'] as const;

async function setProfileRights(
  db: ReturnType<typeof createDatabaseManager>,
  actions: readonly string[],
) {
  const grant = {
    value: JSON.stringify({
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': actions.join(', '),
    }),
    updatedAt: new Date().toISOString(),
  };
  const key = profileRightsKey(profileId);
  await db.transaction(async ({ query }) => {
    await query
      .deleteFrom('userPreferences')
      .where('userId', '=', editor.id)
      .where('key', '=', key)
      .execute();
    await query
      .insertInto('userPreferences')
      .values({ userId: editor.id, key, ...grant })
      .execute();
  });
}

async function withDb(
  run: (db: ReturnType<typeof createDatabaseManager>) => Promise<void>,
) {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    const builder = db.builder();
    for (const migration of [
      bindingSchema,
      versions,
      profiles,
      states,
      trials,
      ledger,
    ])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (c) => {
      c.string('userId');
      c.string('key');
      c.string('updatedAt');
      c.json('value');
      c.primary(['userId', 'key']);
    });
    await run(db);
  } finally {
    await db.destroy();
  }
}

it.each<{
  trigger: TriggerConfig;
  facts: TriggerFacts;
  excluded: TriggerFacts;
}>([
  {
    trigger: { event: 'E-Mail eingegangen', sourceId: 'box-a' },
    facts: { kind: 'mail', sourceId: 'box-a', direction: 'in' },
    excluded: { kind: 'mail', sourceId: 'box-a', direction: 'out' },
  },
  {
    trigger: { event: 'E-Mail gesendet', sourceId: 'box-a' },
    facts: { kind: 'mail', sourceId: 'box-a', direction: 'out' },
    excluded: { kind: 'mail', sourceId: 'box-b', direction: 'out' },
  },
  {
    trigger: { event: 'Datei', sourceId: 'folder-a' },
    facts: { kind: 'file', sourceId: 'folder-a', version: 'v2' },
    excluded: { kind: 'file', sourceId: 'folder-b', version: 'v2' },
  },
  {
    trigger: { event: 'CRM-Änderung', sourceId: 'table-a' },
    facts: { kind: 'record', sourceId: 'table-a', previous: 2, revision: 3 },
    excluded: { kind: 'record', sourceId: 'table-a', previous: 1, revision: 3 },
  },
  {
    trigger: schedule,
    facts: {
      kind: 'schedule',
      owner: schedule.owner,
      instant: '2026-10-25T00:30:00Z',
    },
    excluded: {
      kind: 'schedule',
      owner: schedule.owner,
      instant: '2026-10-25T01:30:00Z',
    },
  },
  { trigger: wait, facts: observed, excluded: { ...observed, reply: answer } },
])(
  'round-trips an inactive $trigger.event revision and handles matching, excluded and repeated trials',
  async ({ trigger, facts, excluded }) => {
    await withDb(async (db) => {
      const flowId = randomUUID();
      const tenantId = 'synthetic-tenant-a';
      const owner = trigger.owner ?? 'operator-a';
      const configuration = { ...trigger, tenantId, owner };
      const expected = definition(configuration);
      const sourceRights =
        expected.sourceSettings?.origin === 'E-Mail' ? mailParts : [];
      await setProfileRights(db, sourceRights);
      const row = await saveOfficeFlow(
        db,
        editor,
        saveFlow.parse({ flowId, expectedRevision: 0, definition: expected }),
      );
      expect(row.definition.sourceSettings?.trigger).toEqual(configuration);
      const q = db.query();
      expect(
        await q.selectFrom('officeTrials').select('eventId').execute(),
      ).toEqual([]);
      expect(
        await q.selectFrom('officeFlowStates').select('state').execute(),
      ).toEqual([]);
      const input = trialInput.parse({
        flowId,
        revision: 1,
        eventId: randomUUID(),
        trigger: trigger.event,
        source: 'Testbeleg',
        profileId,
        eventFacts,
        triggerFacts: { ...facts, tenantId, owner },
      });
      const report = await runTrial(db, editor, input);
      expect(report).toMatchObject({
        status: 'completed',
        outputs: [{ text: 'Testbeleg' }],
      });
      if (trigger.event === 'Zeitplan')
        expect(report.triggerCheck).toMatchObject({
          instant: '2026-10-25T00:30:00.000Z',
          owner: schedule.owner,
        });
      if (trigger.event === 'Antwort fehlt')
        expect(report.triggerCheck).toMatchObject({
          dueAt: '2026-03-29T08:00:00.000Z',
          owner: wait.owner,
        });
      await expect(
        runTrial(db, editor, {
          ...input,
          eventId: randomUUID(),
          triggerFacts: {
            ...excluded,
            tenantId,
            owner,
            ...(excluded.kind === 'wait' && excluded.reply
              ? { reply: { ...excluded.reply, tenantId } }
              : {}),
          },
        }),
      ).resolves.toMatchObject({ status: 'ignored', outputs: [] });
      for (const otherTenant of ['synthetic-tenant-b', undefined])
        await expect(
          runTrial(db, editor, {
            ...input,
            eventId: randomUUID(),
            triggerFacts: { ...facts, tenantId: otherTenant, owner },
          }),
        ).resolves.toMatchObject({
          status: 'ignored',
          reason: expect.stringMatching(/Testmandat/),
          outputs: [],
        });
      await expect(
        runTrial(db, editor, {
          ...input,
          eventId: randomUUID(),
          triggerFacts: { ...facts, tenantId, owner: 'operator-b' },
        }),
      ).resolves.toMatchObject({
        status: 'ignored',
        reason: 'Zuständigkeit der Probe passt nicht.',
        outputs: [],
      });
      await expect(runTrial(db, editor, input)).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        runTrial(db, editor, {
          ...input,
          eventId: randomUUID(),
          profileId: randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        runTrial(db, { ...editor, id: 'unrelated-editor' }, input),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        runTrial(db, editor, { ...input, triggerFacts: excluded }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        runTrial(
          db,
          editor,
          { ...input, eventId: randomUUID() },
          undefined,
          async () => {
            throw Error('revoked');
          },
        ),
      ).rejects.toThrow('revoked');
      const history = await listTrials(db, editor, input);
      expect(history).toHaveLength(5);
      expect(JSON.stringify(history)).not.toContain('conversation-a');
      expect(
        await q.selectFrom('officeFlowStates').select('state').execute(),
      ).toEqual([]);
      await q
        .insertInto('officeFlowStates')
        .values({
          ownerId: editor.id,
          flowId,
          revision: 1,
          sequence: 1,
          state: 'active',
          changedAt: new Date().toISOString(),
        })
        .execute();
      await setProfileRights(db, [...sourceRights, 'Freigeben']);
      const active = { ...input, eventId: randomUUID(), sequence: 1 };
      await expect(
        dispatchOfficeTest(db, editor, {
          ...active,
          trigger: 'fremdes Ereignis',
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        dispatchOfficeTest(db, editor, active),
      ).resolves.toMatchObject({
        status: 'completed',
        outputs: [{ text: 'Testbeleg' }],
      });
      expect(await listTrials(db, editor, input)).toHaveLength(6);
    });
  },
);

it('rechecks the corrected assignment while preserving the previous revision, history and Companies launch', async () => {
  await withDb(async (db) => {
    await setProfileRights(db, [...mailParts, 'Freigeben']);
    const q = db.query();
    const flowId = randomUUID();
    const legacy = flowDefinition.parse({
      ...definition(wait),
      start: 'both',
      sourceSettings: { ...sourceDefaults, akView: '9' },
    });
    await saveOfficeFlow(db, editor, {
      flowId,
      expectedRevision: 0,
      definition: legacy,
    });
    const prior = {
      flowId,
      revision: 1,
      profileId,
      eventId: randomUUID(),
      source: 'Firma',
      trigger: 'manual',
      startView: 9,
      sequence: 1,
    };
    await q
      .insertInto('officeFlowStates')
      .values({
        ownerId: editor.id,
        flowId,
        revision: 1,
        sequence: 1,
        state: 'active',
        changedAt: new Date().toISOString(),
      })
      .execute();
    const corrected = definition(
      { ...wait, owner: 'operator-b' },
      { akView: '9', wait: 2 },
    );
    await saveOfficeFlow(db, editor, {
      flowId,
      expectedRevision: 1,
      definition: corrected,
    });
    await expect(dispatchOfficeTest(db, editor, prior)).resolves.toMatchObject({
      status: 'completed',
    });
    await expect(
      dispatchOfficeTest(db, editor, {
        ...prior,
        eventId: randomUUID(),
        startView: 4,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const attempt = {
      flowId,
      revision: 2,
      profileId,
      source: 'Testbeleg',
      trigger: 'Antwort fehlt',
    };
    await expect(
      runTrial(db, editor, {
        ...attempt,
        eventId: randomUUID(),
        triggerFacts: observed,
      }),
    ).resolves.toMatchObject({
      status: 'ignored',
      reason: expect.stringMatching(/Zuständigkeit/),
    });
    await expect(
      runTrial(db, editor, {
        ...attempt,
        eventId: randomUUID(),
        triggerFacts: { ...observed, owner: 'operator-b' },
      }),
    ).resolves.toMatchObject({
      status: 'ignored',
      reason: 'Frist noch offen.',
    });
    await expect(
      runTrial(db, editor, {
        ...attempt,
        eventId: randomUUID(),
        triggerFacts: {
          ...observed,
          owner: 'operator-b',
          observedAt: '2026-03-30T08:00:00Z',
        },
      }),
    ).resolves.toMatchObject({ status: 'completed' });
    const stored = await q
      .selectFrom('officeFlowVersions')
      .select(['definition', 'revision'])
      .orderBy('revision')
      .execute();
    expect(
      stored.map(
        (r) =>
          flowDefinition.parse(jsonValue(r.definition)).sourceSettings?.trigger,
      ),
    ).toEqual([undefined, corrected.sourceSettings?.trigger]);
    expect(await listTrials(db, editor, prior)).toMatchObject([
      { status: 'completed' },
    ]);
  });
});

it('requires the selected mail parts and separately checks active execution rights', async () => {
  await withDb(async (db) => {
    const flowId = randomUUID();
    const saved = await saveOfficeFlow(db, editor, {
      flowId,
      expectedRevision: 0,
      definition: definition(wait),
    });
    const input = {
      flowId,
      revision: saved.revision,
      profileId,
      trigger: wait.event,
      triggerFacts: observed,
      source: 'Testbeleg',
    };
    const trial = () =>
      runTrial(db, editor, { ...input, eventId: randomUUID() });
    const blocked = {
      status: 'blocked',
      reason: 'Rolle oder Quellenzugriff im Fachprofil gesperrt.',
      outputs: [],
    };
    await expect(trial()).resolves.toMatchObject(blocked);
    await expect(listTrials(db, editor, input)).rejects.toMatchObject({
      status: 403,
    });
    await setProfileRights(db, ['Mailtext']);
    await expect(trial()).resolves.toMatchObject(blocked);

    await setProfileRights(db, mailParts);
    await expect(trial()).resolves.toMatchObject({ status: 'completed' });
    await db
      .query()
      .insertInto('officeFlowStates')
      .values({
        ownerId: editor.id,
        flowId,
        revision: saved.revision,
        sequence: 1,
        state: 'active',
        changedAt: new Date().toISOString(),
      })
      .execute();
    const dispatch = () =>
      dispatchOfficeTest(db, editor, {
        ...input,
        eventId: randomUUID(),
        sequence: 1,
      });
    await expect(dispatch()).resolves.toMatchObject(blocked);

    await setProfileRights(db, [...mailParts, 'Freigeben']);
    await expect(dispatch()).resolves.toMatchObject({ status: 'completed' });
  });
});

it('rejects mismatched trigger events on new writes but keeps old revisions readable', async () => {
  const draft = { ...definition(wait), event: 'Datei' };
  const input = {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: draft,
  };
  expect(flowDefinition.safeParse(draft).success).toBe(true);
  expect(saveFlow.safeParse(input).success).toBe(false);
  expect(
    saveFlow.safeParse({ ...input, definition: definition(wait) }).success,
  ).toBe(true);
  await withDb(async (db) => {
    await expect(saveOfficeFlow(db, editor, input)).rejects.toMatchObject({
      code: 'invalidInput',
    });
  });
});

it('rejects invalid explicit definitions through the save schema while retaining the legacy shape', () => {
  const candidate = definition(wait);
  expect(triggerIssue(wait, { ...candidate.sourceSettings!, wait: 0 })).toBe(
    'triggerWait',
  );
  for (const patch of [
    { parts: [] },
    { conditions: ['Antwort erhalten'] },
    { origin: 'Bericht' },
    { filter: 'PO-Test', except: 'PO' },
    { trigger: { ...wait, zone: 'No/Such_Zone' } },
    { trigger: { ...wait, owner: ' ' } },
    { trigger: { ...wait, subscribe: true } },
  ])
    expect(
      saveFlow.safeParse({
        flowId: randomUUID(),
        expectedRevision: 0,
        definition: {
          ...candidate,
          sourceSettings: { ...candidate.sourceSettings, ...patch },
        },
      }).success,
    ).toBe(false);
  expect(
    definition(
      { ...wait },
      {
        conditions: ['Antwort erhalten', 'Profil passt'],
        logic: 'Mindestens eine',
      },
    ),
  ).toBeDefined();
});

it('uses the saved local deadline and correlates only inbound replies observable at the check', async () => {
  await withDb(async (db) => {
    await setProfileRights(db, mailParts);
    const flowId = randomUUID();
    const saved = await saveOfficeFlow(db, editor, {
      flowId,
      expectedRevision: 0,
      definition: definition(wait),
    });
    const check = (facts: TriggerFacts) =>
      runTrial(
        db,
        editor,
        trialInput.parse({
          flowId,
          revision: saved.revision,
          eventId: randomUUID(),
          trigger: wait.event,
          profileId,
          source: 'Testbeleg',
          eventFacts,
          triggerFacts: facts,
          facts: { elapsed: 0, matches: 1, signal: 'Fachliche Antwort' },
        }),
      );
    await expect(
      check({ ...observed, observedAt: '2026-03-29T07:59:59Z' }),
    ).resolves.toMatchObject({
      status: 'ignored',
      reason: 'Frist noch offen.',
    });
    for (const patch of [
      { threadId: 'other-thread' },
      { sourceId: 'other-mailbox' },
      { inReplyTo: 'other-message' },
      { kind: 'automatic' as const },
      { direction: 'out' as const },
      { at: '2026-03-29T08:00:01Z' },
    ])
      await expect(
        check({ ...observed, reply: { ...answer, ...patch } }),
      ).resolves.toMatchObject({ status: 'completed' });
    await expect(check({ ...observed, reply: answer })).resolves.toMatchObject({
      status: 'ignored',
      reason: 'Passende Antwort bis zum Fristende vorhanden.',
    });
    await expect(
      check({
        ...observed,
        reply: { ...answer, at: '2026-03-29T08:00:01Z' },
        observedAt: '2026-03-29T08:00:02Z',
      }),
    ).resolves.toMatchObject({
      status: 'ignored',
      reason:
        'Passende Antwort nach Fristende eingegangen. Wiedervorlage entfällt.',
    });
    await expect(
      check({ ...observed, direction: 'in' }),
    ).resolves.toMatchObject({ status: 'ignored', outputs: [] });
    await expect(
      check({ ...observed, sentAt: '2026-03-28T01:30:00Z' }),
    ).resolves.toMatchObject({
      status: 'ignored',
      reason: expect.stringMatching(/Zeitumstellung/),
    });
  });
});

it('dispatches only the selected active trigger and keeps corrected trial history revision-bound', async () => {
  await withDb(async (db) => {
    await setProfileRights(db, [...mailParts, 'Freigeben']);
    const flowId = randomUUID();
    const initial = { ...definition(wait), start: 'both' as const };
    await saveOfficeFlow(db, editor, {
      flowId,
      expectedRevision: 0,
      definition: initial,
    });
    const q = db.query();
    const activate = (revision: number, sequence: number) =>
      q
        .insertInto('officeFlowStates')
        .values({
          ownerId: editor.id,
          flowId,
          revision,
          sequence,
          state: 'active',
          changedAt: new Date().toISOString(),
        })
        .execute();
    await activate(1, 1);
    const input = {
      flowId,
      profileId,
      revision: 1,
      sequence: 1,
      trigger: wait.event,
      eventId: randomUUID(),
      source: 'Testbeleg',
      eventFacts,
      triggerFacts: observed,
    };
    await expect(
      dispatchOfficeTest(db, editor, { ...input, trigger: 'Zeitplan' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      dispatchOfficeTest(db, editor, {
        ...input,
        trigger: 'manual',
        startView: 4,
      }),
    ).resolves.toMatchObject({
      status: 'ignored',
      outputs: [],
      reason: expect.stringMatching(/gehören nicht/),
    });
    const first = { ...input, eventId: randomUUID() };
    await expect(dispatchOfficeTest(db, editor, first)).resolves.toMatchObject({
      status: 'completed',
      triggerCheck: { owner: wait.owner, dueAt: '2026-03-29T08:00:00.000Z' },
    });
    await expect(dispatchOfficeTest(db, editor, first)).rejects.toMatchObject({
      status: 409,
    });
    await saveOfficeFlow(db, editor, {
      flowId,
      expectedRevision: 1,
      definition: definition({ ...wait, owner: 'operator-b' }),
    });
    await activate(2, 2);
    await expect(
      dispatchOfficeTest(db, editor, { ...first, eventId: randomUUID() }),
    ).rejects.toMatchObject({ status: 409 });
    const revisionTwo = {
      ...input,
      revision: 2,
      sequence: 2,
      eventId: randomUUID(),
    };
    await expect(
      dispatchOfficeTest(db, editor, revisionTwo),
    ).resolves.toMatchObject({
      status: 'ignored',
      outputs: [],
      reason: expect.stringMatching(/Zuständigkeit/),
    });
    const corrected = {
      ...revisionTwo,
      eventId: randomUUID(),
      triggerFacts: { ...observed, owner: 'operator-b' },
    };
    await expect(
      dispatchOfficeTest(db, editor, corrected),
    ).resolves.toMatchObject({
      status: 'completed',
      triggerCheck: { owner: 'operator-b' },
    });
    const old = await listTrials(db, editor, first);
    const current = await listTrials(db, editor, corrected);
    expect(old.map((entry) => entry.eventId)).toEqual(
      expect.arrayContaining([input.eventId, first.eventId]),
    );
    expect(current.map((entry) => entry.eventId)).toEqual(
      expect.arrayContaining([revisionTwo.eventId, corrected.eventId]),
    );
    expect(old).toHaveLength(2);
    expect(current).toHaveLength(2);
    expect(JSON.stringify([...old, ...current])).not.toContain(
      observed.threadId,
    );
  });
});

it('distinguishes gaps and folds at the local wait cutoff and rejects sub-millisecond facts', () => {
  const tenantId = 'synthetic-tenant-a';
  const config = { ...wait, tenantId };
  const rule = definition(config).sourceSettings!;
  const cutoff = (sentAt: string, observedAt: string) =>
    checkTrigger(config, rule, { ...observed, tenantId, sentAt, observedAt });
  expect(cutoff('2026-03-28T01:30:00Z', '2026-03-29T04:00:00Z')).toMatchObject({
    reason: expect.stringMatching(/fehlenden Stunde/),
  });
  expect(cutoff('2026-10-24T00:30:00Z', '2026-10-25T04:00:00Z')).toMatchObject({
    reason: expect.stringMatching(/wiederholten Stunde/),
  });
  expect(
    triggerFacts.safeParse({
      ...observed,
      observedAt: '2026-03-29T07:59:59.9999Z',
    }).success,
  ).toBe(false);
  expect(
    triggerFacts.safeParse({
      ...observed,
      observedAt: '2026-03-29T07:59:59.999Z',
    }).success,
  ).toBe(true);
});

it('treats a late reply from the same thread as evidence only in the same tenant', () => {
  const tenantId = 'synthetic-tenant-a';
  const config = { ...wait, tenantId };
  const rule = definition(config).sourceSettings!;
  const facts = {
    ...observed,
    tenantId,
    observedAt: '2026-03-29T08:01:00Z',
  };
  const late = { ...answer, at: '2026-03-29T08:00:01Z' };

  expect(syntheticTriggerFacts(config)).toMatchObject({ tenantId });
  for (const replyTenant of ['synthetic-tenant-b', undefined])
    expect(
      checkTrigger(config, rule, {
        ...facts,
        reply: { ...late, tenantId: replyTenant },
      }),
    ).toMatchObject({
      owner: wait.owner,
      match: expect.stringMatching(/keine passende Antwort/),
    });
  expect(
    checkTrigger(config, rule, { ...facts, reply: { ...late, tenantId } }),
  ).toMatchObject({ reason: expect.stringMatching(/nach Fristende/) });
  expect(checkTrigger(config, rule, { ...facts, owner: 'operator-b' })).toEqual(
    { reason: 'Zuständigkeit der Probe passt nicht.' },
  );
});

it('requires the moved local time and its exact UTC instant for an explicitly saved spring schedule', () => {
  const config = {
    ...schedule,
    date: '2026-03-29',
    dst: 'Verschieben',
  } as const;
  const rule = definition(config).sourceSettings!;
  const event = { localDay: config.date, time: '03:00' };
  const facts = {
    kind: 'schedule',
    owner: config.owner,
    instant: '2026-03-29T03:00:00+02:00',
  } as const;
  expect(checkTrigger(config, rule, facts, event)).toMatchObject({
    occurrence: { time: '03:00', instant: '2026-03-29T01:00:00.000Z' },
  });
  for (const patch of [
    { instant: '2026-03-29T03:00:00+01:00' },
    { owner: 'operator-b' },
  ])
    expect(
      checkTrigger(config, rule, { ...facts, ...patch }, event).reason,
    ).toBeDefined();
  expect(
    checkTrigger({ ...config, dst: 'Auslassen' }, rule, facts, event).reason,
  ).toBeDefined();
});

it('explains the same trimmed trigger conflicts in the form and the save schema', () => {
  const change = { event: 'CRM-Änderung', sourceId: 'table-a' } as const;
  const file = { event: 'Datei', sourceId: 'folder-a' } as const;
  for (const [trigger, settings, issue] of [
    [change, { before: 'Offen ', after: ' Offen' }, 'triggerTransition'],
    [wait, { filter: 'Testauftrag', except: ' AUFTRAG ' }, 'triggerFilter'],
    [file, { fileSource: 'folder-b' }, 'triggerFile'],
    [schedule, { repeat: 'Eigenes Intervall' }, 'triggerSchedule'],
  ] as const) {
    const candidate = definition(trigger);
    const source = { ...candidate.sourceSettings!, ...settings };
    expect(triggerIssue(trigger, source)).toBe(issue);
    const checked = saveFlow.safeParse({
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: { ...candidate, sourceSettings: source },
    });
    expect(checked.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['definition', 'sourceSettings', 'trigger'],
        message: issue,
      }),
    );
  }
  const candidate = definition(file);
  const source = { ...candidate.sourceSettings!, fileSource: ' folder-a ' };
  expect(triggerIssue(file, source)).toBeUndefined();
  expect(
    saveFlow.safeParse({
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: { ...candidate, sourceSettings: source },
    }).success,
  ).toBe(true);
});

it('pages one authorized trial version stably across equal timestamps and a new arrival', async () => {
  await withDb(async (db) => {
    const flowId = randomUUID();
    await setProfileRights(db, mailParts);
    await saveOfficeFlow(
      db,
      editor,
      saveFlow.parse({
        flowId,
        expectedRevision: 0,
        definition: definition({ ...wait, tenantId: 'synthetic-tenant-a' }),
      }),
    );
    const query = { flowId, revision: 1, profileId };
    const store = async (eventId: string, at: string) =>
      db
        .query()
        .insertInto('officeTrials')
        .values({
          ownerId: editor.id,
          flowId,
          revision: 1,
          eventId,
          at,
          report: JSON.stringify({
            status: 'completed',
            reason: 'Synthetic',
            at,
            outputs: [],
          }),
        })
        .execute();
    const ids = Array.from({ length: 43 }, () => randomUUID())
      .sort()
      .reverse();
    for (const id of ids) await store(id, '2026-03-29T08:00:00Z');
    const first = await listTrials(db, editor, query);
    expect(first).toHaveLength(20);
    expect(first.at(-1)?.hasOlder).toBe(true);
    await store(randomUUID(), '2026-03-29T09:00:00Z');
    const second = await listTrials(db, editor, {
      ...query,
      beforeEventId: first.at(-1)?.eventId,
    });
    const third = await listTrials(db, editor, {
      ...query,
      beforeEventId: second.at(-1)?.eventId,
    });
    expect([...first, ...second, ...third].map((item) => item.eventId)).toEqual(
      ids,
    );
    expect(third.at(-1)?.hasOlder).toBeUndefined();
    expect(
      (await listTrials(db, editor, query, ids[41])).map((r) => r.eventId),
    ).toEqual([ids[41]]);
    expect(await listTrials(db, editor, query, randomUUID())).toEqual([]);
    await expect(
      listTrials(db, editor, { ...query, beforeEventId: randomUUID() }),
    ).rejects.toMatchObject({ status: 409 });
    await setProfileRights(db, []);
    await expect(
      listTrials(db, editor, {
        ...query,
        beforeEventId: first.at(-1)?.eventId,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
