import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  flowDefinition,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import {
  evaluateTrial,
  runTrial,
  listTrials,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import { previewCases } from '../../server/providers/crm/office-preview.js';
import {
  actionGoals,
  type ActionPreviewInput,
  type PreviewAction,
} from '../../server/providers/crm/office-preview-action-schema.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import type { OfficeTable } from '../../server/providers/crm/office-audit.js';
import {
  sourceDefaults,
  outputDefaults,
} from '../../client/pages/settings/office-draft.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import trials from '../../database/main/migrations/202612180004_office_trials.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';

const profileId = randomUUID();
const flowId = randomUUID();
const table = randomUUID();
const field = randomUUID();
const document = { table, field, type: 'Text' };
const readable: OfficeTable = {
  id: 'profile:' + table,
  name: 'Testbestellungen',
  read: ['Position'],
  update: ['Position'],
  readable: [{ id: field, name: 'Position', type: 'Text' }],
  bindings: [{ id: field, name: 'Position', type: 'Text' }],
};
const base = {
  profileId,
  profileName: 'Testprofil',
  name: 'Probe',
  kind: 'automation',
  start: 'event',
  event: 'E-Mail eingegangen',
  instructions: 'Beleg prüfen',
  sourceSettings: {
    ...sourceDefaults,
    trigger: { event: 'E-Mail eingegangen', sourceId: 'original-mailbox' },
  },
  outputSettings: {
    ...outputDefaults,
    communication: 'Postfachentwurf',
    recipient: 'review@example.invalid',
  },
};
function definition(action: PreviewAction) {
  return flowDefinition.parse({
    ...base,
    goals: [actionGoals[action]],
    mapping:
      action === 'order'
        ? [
            {
              source: 'Testbestellungen.Position',
              table: 'Testbestellungen',
              field: 'Position',
              sourceBinding: document,
              binding: document,
            },
          ]
        : [],
  });
}
const control = { readback: 'matching', targetAccess: 'allowed' } as const;
const available = {
  ...control,
  action: 'reserve',
  day: '2026-03-30',
  time: '02:30',
  zone: 'Europe/Berlin',
  minutes: 45,
  availability: 'available',
} as const;
const cases: {
  command: ActionPreviewInput;
  adapter: string;
  effect: string;
}[] = [
  {
    command: { ...control, action: 'archive' },
    adapter: 'file',
    effect: 'fileCopy',
  },
  {
    command: {
      ...control,
      action: 'order',
      orderId: 'TEST-PO',
      position: '02',
    },
    adapter: 'order',
    effect: 'orderEntry',
  },
  {
    command: { ...control, action: 'recognize' },
    adapter: 'task',
    effect: 'taskProposal',
  },
  {
    command: { ...control, action: 'forward' },
    adapter: 'mail',
    effect: 'forwardDraft',
  },
  { command: available, adapter: 'calendar', effect: 'tentativeSlot' },
  {
    command: { ...control, action: 'reply' },
    adapter: 'mail',
    effect: 'replyDraft',
  },
];
const facts = {
  kind: 'mail',
  sourceId: 'original-mailbox',
  direction: 'in',
  messageId: 'test-message',
  version: 'test-v5',
} as const;
const at = '2026-03-30T10:00:00Z';
const event = {
  flowId,
  profileId,
  revision: 3,
  trigger: 'E-Mail eingegangen',
  source: 'Bitte Prüfmuster kontrollieren.',
  eventFacts: {
    time: '09:00',
    weekday: 1,
    before: '',
    after: '',
    attachment: true,
    fileName: 'Test.pdf',
  },
  triggerFacts: facts,
  facts: { matches: 1, elapsed: 0, signal: 'Keines' },
};
const trial = (actionPreview: ActionPreviewInput, patch = {}) =>
  trialInput.parse({
    ...event,
    ...patch,
    actionPreview,
    eventId: randomUUID(),
  });

it.each(cases)(
  'previews $command.action and blocks missing, stale or foreign synthetic readback',
  ({ command, adapter, effect }) => {
    const d = definition(command.action);
    const check = (args = command, patch = {}) =>
      evaluateTrial(d, trial(args, patch), at, undefined, false, [readable]);
    expect(check()).toMatchObject({
      status: 'completed',
      outputs: [],
      actionPreview: {
        scope: 'synthetic',
        action: command.action,
        flowRevision: 3,
        source: {
          id: 'original-mailbox',
          object: 'test-message',
          revision: 'test-v5',
        },
        effect,
        target: { adapter },
        readback: 'verified',
      },
    });
    for (const readback of [
      'missing',
      'changedSource',
      'wrongTarget',
    ] as const) {
      expect(check({ ...command, readback })).toMatchObject({
        status: 'blocked',
        outputs: [],
        actionPreview: { readback },
      });
    }
    expect(check({ ...command, targetAccess: 'denied' })).toMatchObject({
      status: 'blocked',
      outputs: [],
    });
    expect(
      check(command, {
        triggerFacts: { ...facts, sourceId: 'foreign-mailbox' },
      }),
    ).not.toHaveProperty('actionPreview');
    expect(
      check(command, { triggerFacts: { ...facts, version: undefined } }),
    ).toMatchObject({ status: 'blocked', outputs: [] });
    const excluded = evaluateTrial(
      { ...d, sourceSettings: { ...d.sourceSettings!, except: 'Prüfmuster' } },
      trial(command),
      at,
      undefined,
      false,
      [readable],
    );
    expect(excluded).toMatchObject({ status: 'ignored', outputs: [] });
    expect(excluded).not.toHaveProperty('actionPreview');
  },
);

it('uses the exact saved file version for archival and excludes a foreign file source', () => {
  const d = flowDefinition.parse({
    ...definition('archive'),
    event: 'Datei',
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Dokument',
      fileSource: 'folder-a',
      trigger: { event: 'Datei', sourceId: 'folder-a' },
    },
  });
  const check = (sourceId: string) =>
    evaluateTrial(
      d,
      trial(
        { ...control, action: 'archive' },
        {
          trigger: 'Datei',
          eventFacts: { ...event.eventFacts, fileSource: 'folder-a' },
          triggerFacts: {
            kind: 'file',
            sourceId,
            fileId: 'test-file',
            version: 'test-file-v2',
          },
        },
      ),
      at,
    );
  expect(check('folder-a')).toMatchObject({
    status: 'completed',
    outputs: [],
    actionPreview: {
      source: { id: 'folder-a', object: 'test-file', revision: 'test-file-v2' },
      target: { adapter: 'file' },
      readback: 'verified',
    },
  });
  const foreign = check('folder-b');
  expect(foreign).toMatchObject({
    status: 'ignored',
    reason: 'Kennung der Testquelle passt nicht.',
    outputs: [],
  });
  expect(foreign).not.toHaveProperty('actionPreview');
});

it('blocks incompatible actions after a successful sent-mail trigger match', () => {
  for (const { command } of cases.filter(
    ({ command }) => command.action !== 'recognize',
  )) {
    const d = flowDefinition.parse({
      ...definition(command.action),
      event: 'E-Mail gesendet',
      sourceSettings: {
        ...base.sourceSettings,
        trigger: { event: 'E-Mail gesendet', sourceId: facts.sourceId },
      },
    });
    const report = evaluateTrial(
      d,
      trial(command, {
        trigger: d.event,
        triggerFacts: { ...facts, direction: 'out' },
      }),
      at,
      undefined,
      false,
      [readable],
    );
    expect(report).toMatchObject({ status: 'blocked', outputs: [] });
    expect(report).not.toHaveProperty('actionPreview');
  }
});

it('checks calendar overlap, absence and DST independently of a successful trigger', () => {
  const run = (
    patch: Partial<Extract<ActionPreviewInput, { action: 'reserve' }>>,
  ) =>
    evaluateTrial(definition('reserve'), trial({ ...available, ...patch }), at);
  expect(run({})).toMatchObject({
    status: 'completed',
    actionPreview: {
      target: {
        reference: expect.stringContaining('2026-03-30T00:30:00.000Z'),
      },
    },
  });
  for (const patch of [
    { availability: 'absent' },
    { availability: 'busy' },
    { day: '2026-03-29' },
    { day: '2026-10-25' },
  ] as const)
    expect(run(patch)).toMatchObject({ status: 'blocked', outputs: [] });
});

it('excludes late replies before building any action and retains separate draft validation', () => {
  const d = flowDefinition.parse({
    ...definition('reply'),
    event: 'Antwort fehlt',
    sourceSettings: {
      ...base.sourceSettings,
      wait: 1,
      trigger: {
        event: 'Antwort fehlt',
        owner: 'operator',
        sourceId: facts.sourceId,
        zone: 'Europe/Berlin',
      },
    },
  });
  expect(previewCases(d, []).ok).toBe(true);
  const input = trial(
    { ...control, action: 'reply' },
    {
      trigger: 'Antwort fehlt',
      triggerFacts: {
        kind: 'wait',
        direction: 'out',
        sourceId: facts.sourceId,
        owner: 'operator',
        threadId: 'thread',
        messageId: facts.messageId,
        sentAt: '2026-03-28T09:00:00Z',
        observedAt: at,
        reply: {
          direction: 'in',
          kind: 'answer',
          sourceId: facts.sourceId,
          threadId: 'thread',
          inReplyTo: facts.messageId,
          at: '2026-03-29T08:30:00Z',
        },
      },
    },
  );
  const report = evaluateTrial(d, input, at);
  expect(report).toMatchObject({
    status: 'ignored',
    reason: expect.stringMatching(/nach Fristende/),
    outputs: [],
  });
  expect(report).not.toHaveProperty('actionPreview');
  expect(
    evaluateTrial(
      definition('forward'),
      trial({ ...control, action: 'archive' }),
      at,
    ),
  ).toMatchObject({
    status: 'blocked',
    reason: expect.stringMatching(/Fassung/),
  });
  expect(
    evaluateTrial(
      definition('order'),
      trial({ ...control, action: 'order', orderId: 'TEST', position: '02' }),
      at,
      undefined,
      false,
      [{ ...readable, read: [] }],
    ),
  ).toMatchObject({
    status: 'blocked',
    reason: expect.stringMatching(/rücklesbare/),
  });
});

it('binds persisted previews to the saved revision and blocks a withdrawn calendar service', async () => {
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
    });
    const actor = {
      id: 'editor',
      capabilities: { 'settings.manage': true },
      decisions: {},
    } as unknown as Actor;
    await saveOfficeFlow(db, actor, {
      flowId,
      expectedRevision: 0,
      definition: definition('reserve'),
    });
    const rights = 'office.r14.' + profileId + '.5.0';
    const services = 'office.r14.' + profileId + '.2.0';
    const q = db.query();
    await q
      .insertInto('userPreferences')
      .values([
        {
          userId: actor.id,
          key: rights,
          value: JSON.stringify({
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil': 'Mailtext, Anhänge, Aufgabe',
          }),
        },
        {
          userId: actor.id,
          key: services,
          value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Kalender' }),
        },
      ])
      .execute();
    const input = trial(available, { revision: 1 });
    await expect(runTrial(db, actor, input)).resolves.toMatchObject({
      status: 'completed',
      outputs: [],
      actionPreview: { flowRevision: 1, readback: 'verified' },
    });
    await expect(runTrial(db, actor, input)).rejects.toMatchObject({
      status: 409,
    });
    await expect(runTrial(db, actor, trial(available))).rejects.toMatchObject({
      status: 409,
    });
    const withdraw = (query: typeof q) =>
      query
        .updateTable('userPreferences')
        .set({ value: JSON.stringify({ 'Verbundene Dienste': 'Mail' }) })
        .where('key', '=', services)
        .execute();
    await expect(
      runTrial(
        db,
        actor,
        trial(available, { revision: 1 }),
        undefined,
        async (query) => {
          await withdraw(query);
        },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await listTrials(db, actor, input)).toHaveLength(1);
    await withdraw(q);
    await expect(
      runTrial(db, actor, trial(available, { revision: 1 })),
    ).resolves.toMatchObject({
      status: 'blocked',
      outputs: [],
      reason: expect.stringMatching(/Zieldienst/),
    });
    expect(await listTrials(db, actor, input)).toHaveLength(2);
    expect(
      await q.selectFrom('officeFlowStates').select('state').execute(),
    ).toEqual([]);
  } finally {
    await db.destroy();
  }
});
