import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import { randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  type Definition,
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  officeSettings,
  settingChange,
} from '../../server/providers/crm/office-b-settings.js';
import {
  proposalChoiceQuery,
  type ChoiceQuery,
} from '../../server/providers/crm/office-flow-contract.js';
import {
  auditSettingsScope,
  flowProposalInput,
  reviewFlowProposal,
} from '../../server/providers/crm/office-flow-proposal.js';
import {
  flowDefinition,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { profileModel } from '../../server/providers/crm/office-profile.js';

const db = createDatabaseManager({
  default: 'main',
  connections: { main: sqlite({ filename: ':memory:' }) },
  metadataStore: new InMemoryCollectionMetadataStore(),
});
const actor = {
  id: 'office-b7-dialog',
  capabilities: { 'settings.manage': true },
  decisions: {},
} as unknown as Actor;
const profileId = randomUUID();
const roles = ['Leser', 'Team', 'Eigentümer'] as const;
const full =
  'Tabelle lesen, Tabelle ändern, Datei ablegen, Entwurf, Aufgabe, Weitergabe, Mailtext, Anhänge, Wissen, Freigeben';
const limited = 'Tabelle lesen, Mailtext';
const prefix = 'office.r14.' + profileId + '.';
const proposal = async (input: unknown, choice?: Partial<ChoiceQuery>) =>
  reviewFlowProposal(
    db,
    actor,
    flowProposalInput.parse(input),
    proposalChoiceQuery.parse(choice ?? {}),
  );
const field = (name: string, type = 'Text', write = true) => ({
  id: randomUUID(),
  name,
  type,
  read: true,
  write,
});
const textSource = field('Textbeleg', 'Text', false);
const dateSource = field('Datumsbeleg', 'Datum', false);
const textTarget = field('Textziel');
const otherTarget = field('Zweites Ziel');
const table = {
  id: randomUUID(),
  name: 'Synthetische Tabelle',
  kind: 'Tabelle',
  fields: [textSource, dateSource, textTarget, otherTarget],
};
const fieldId = ({ id }: { id: string }) => 'profile:' + table.id + ':' + id;
const model = profileModel.parse({ tables: [table], receipts: [] });

beforeAll(async () => {
  await db.connect();
  const builder = db.builder();
  for (const migration of [bindingSchema, profiles, versions, states, ledger])
    await migration.up({ builder } as never);
  for (const [name, columns] of Object.entries({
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
    await builder.createCollection(name, (collection) => {
      for (const key of columns) collection.string(key, { length: 1024 });
    });
  }
  const q = db.query();
  await q.insertInto('user').values({ id: actor.id }).execute();
  await q
    .insertInto('authorizationPermissionSets')
    .values({ key: 'member', revision: '1' })
    .execute();
  await q
    .insertInto('officeProfileData')
    .values({
      ownerId: actor.id,
      profileId,
      revision: 1,
      model: JSON.stringify(model),
    })
    .execute();
  await q
    .insertInto('userPreferences')
    .values([
      {
        id: 'rights',
        userId: actor.id,
        key: profileRightsKey(profileId),
        updatedAt: '1',
        value: '{}',
      },
      {
        id: 'agent',
        userId: actor.id,
        key: prefix + '1.0.012345abcdef',
        updatedAt: '1',
        value: JSON.stringify({
          Name: 'Prüfagent',
          Modell: 'Lokal',
          Aktionen: 'lesen, vorschlagen',
          Skills: 'Abgleich',
          Anweisung: 'Nur synthetisch prüfen',
        }),
      },
    ])
    .execute();
});
afterAll(async () => db.destroy());

async function grant(role: (typeof roles)[number], actions: string) {
  await db
    .query()
    .updateTable('userPreferences')
    .set({
      value: JSON.stringify({
        'Rolle der Testperson': role,
        'Aktionen je Profil': actions,
      }),
    })
    .where('id', '=', 'rights')
    .execute();
}

const input = (partial: Partial<Definition> = {}) => ({
  flowId: randomUUID(),
  expectedRevision: 0,
  changes: null,
  definition: flowDefinition.parse({
    name: 'Paritätsprobe',
    profileId,
    profileName: 'Prüfprofil',
    kind: 'automation',
    start: 'manual',
    event: '',
    mapping: [],
    goals: ['O1'],
    instructions: 'Beleg prüfen',
    ...partial,
  }),
});

async function guided(
  draft: ReturnType<typeof input>,
  path: string,
  value: unknown,
) {
  const inspected = await proposal({ ...draft, formContext: true });
  const catalog = officeSettings(inspected.schema, draft);
  const field = catalog.fields.find((field) => field.path === path);
  expect(field?.structured).toBeDefined();
  const audited = await auditSettingsScope(
    db.query(),
    actor,
    draft.flowId,
    draft.expectedRevision,
    draft.definition,
    [],
  );
  expect(audited.paths).toContain(path);
  return flowProposalInput.parse({
    ...draft,
    formContext: true,
    guided: { path, context: catalog.context },
    changes: settingChange(field!, value),
  });
}

it('B7-D1 binds insertion and movement to the inspected step ids and saved revision', async () => {
  await grant('Eigentümer', full);
  const first = step('Regel', 'Beleg prüfen');
  const second = step('Regel', 'Wert prüfen');
  const target = step('Zielaktion', 'Anzeigen');
  const draft = input({ steps: [first, second, target] });
  const third = randomUUID();
  const addition = await guided(draft, 'addSteps', [
    {
      id: third,
      beforeId: target.id,
      changes: { type: 'Regel', instruction: 'Schlüssel prüfen' },
    },
  ]);
  const preview = await proposal(addition);
  expect(preview.preview.ok).toBe(true);
  expect(preview.definition.steps?.map((row) => row.id)).toEqual([
    first.id,
    second.id,
    third,
    target.id,
  ]);
  expect(preview.proof).toBeTruthy();
  const saved = await saveOfficeFlow(db, actor, {
    flowId: draft.flowId,
    expectedRevision: draft.expectedRevision,
    definition: preview.definition,
  });
  const savedDraft = {
    flowId: draft.flowId,
    expectedRevision: saved.revision,
    definition: saved.definition,
    changes: null,
  };
  const reorder = await guided(savedDraft, 'moveSteps', [
    { id: third, beforeId: first.id },
  ]);
  expect(
    (await proposal(reorder)).definition.steps?.map((row) => row.id),
  ).toEqual([third, first.id, second.id, target.id]);
  await expect(
    proposal({
      ...reorder,
      definition: { ...reorder.definition, name: 'Fremder Stand' },
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    proposal({
      ...reorder,
      changes: { ...reorder.changes, instructions: 'Ungefragte Änderung' },
    }),
  ).rejects.toMatchObject({ status: 400 });
});

it('B7-D2 proposes the first mapping and its required goal together then replaces fields by identity', async () => {
  await grant('Eigentümer', full);
  const draft = input({
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Tabelle',
      parts: [],
      readTables: ['profile:' + table.id],
    },
  });
  const sourceId = fieldId(textSource);
  const targetId = fieldId(textTarget);
  for (const [sourceFor, id] of [
    ['mapping.sourceId', sourceId],
    ['mapping.targetId', targetId],
  ] as const) {
    expect(
      (await proposal(draft, { sourceFor })).sources.map((row) => row.id),
    ).toContain(id);
  }
  const addition = await guided(draft, 'mapping', [{ sourceId, targetId }]);
  expect(addition.changes?.goals).toEqual(['O2']);
  const checked = await proposal(addition);
  expect(checked.preview).toMatchObject({ ok: true });
  expect(checked.definition.mapping[0].binding?.field).toBe(textTarget.id);
  const saved = await saveOfficeFlow(db, actor, {
    flowId: draft.flowId,
    expectedRevision: draft.expectedRevision,
    definition: checked.definition,
  });
  const savedDraft = {
    flowId: draft.flowId,
    expectedRevision: saved.revision,
    definition: saved.definition,
    changes: null,
  };
  const edit = await guided(savedDraft, 'mapping', [
    { previousTargetId: targetId, targetId: fieldId(otherTarget) },
  ]);
  expect((await proposal(edit)).definition.mapping[0]).toMatchObject({
    sourceBinding: { field: textSource.id },
    binding: { field: otherTarget.id },
  });
  await expect(
    proposal({
      ...edit,
      changes: {
        mapping: [
          { previousTargetId: targetId, sourceId: fieldId(dateSource) },
        ],
      },
    }),
  ).rejects.toMatchObject({ status: 409 });
  await grant('Leser', limited);
  const next = await proposal(savedDraft);
  expect(
    officeSettings(next.schema, savedDraft).fields.some(
      (field) => field.path === 'mapping',
    ),
  ).toBe(false);
  await expect(proposal(edit)).rejects.toMatchObject({ status: 403 });
});

it('B7-D3 binds synthetic trigger configuration to the current start and event', async () => {
  await grant('Eigentümer', full);
  const draft = input({
    start: 'both',
    event: 'E-Mail eingegangen',
    sourceSettings: sourceDefaults,
  });
  const trigger = {
    event: 'E-Mail eingegangen',
    sourceId: 'isoliertes-testpostfach',
  } as const;
  const change = await guided(draft, 'sourceSettings.trigger', trigger);
  const checked = await proposal(change);
  expect(checked.definition.sourceSettings?.trigger).toEqual(trigger);
  expect(checked.preview).toMatchObject({ ok: true });
  await expect(
    proposal({
      ...change,
      changes: {
        sourceSettings: { trigger: { ...trigger, event: 'E-Mail gesendet' } },
      },
    }),
  ).rejects.toMatchObject({ status: 400 });
  const manual = input();
  const base = await proposal(manual);
  expect(
    officeSettings(base.schema, manual).fields.some(
      (field) => field.path === 'sourceSettings.trigger',
    ),
  ).toBe(false);
});

it('B7-D4 initializes a workflow from the current agent slot and a final output step', async () => {
  await grant('Eigentümer', full);
  const draft = input({ kind: 'workflow' });
  const result = await proposal(draft, { sourceFor: 'agent' });
  expect(result.sources).toContainEqual({
    id: 'agent:012345abcdef',
    label: 'Prüfagent',
  });
  const request = await guided(draft, 'addSteps', [
    {
      id: randomUUID(),
      changes: {
        type: 'Agent',
        instruction: 'Beleg prüfen',
        agent: 'agent:012345abcdef',
        action: 'Lesen',
      },
    },
    {
      id: randomUUID(),
      changes: { type: 'Zielaktion', instruction: 'Anzeigen' },
    },
  ]);
  const preview = await proposal(request);
  expect(preview.preview).toMatchObject({ ok: true });
  expect(preview.definition.steps).toMatchObject([
    { type: 'Agent', agent: 'Prüfagent', agentSlot: '012345abcdef' },
    { type: 'Zielaktion' },
  ]);
});

it('B7-D5 keeps reordering and sibling edits bound to the saved definition', async () => {
  await grant('Eigentümer', full);
  const a = step('Regel', 'Beleg prüfen');
  const b = step('Regel', 'Wert prüfen');
  const c = step('Regel', 'Schlüssel prüfen');
  const target = step('Zielaktion', 'Anzeigen');
  const draft = input({ steps: [a, b, target] });
  const plan = await saveOfficeFlow(db, actor, draft);
  const next = {
    ...plan.definition,
    name: 'Neue Belegfolge',
    steps: [{ ...b, instruction: 'Freigabestand prüfen' }, c, a, target],
  };
  const request = reviewedFlowProposal(plan.definition, plan, next);
  expect(request.definition).toEqual(plan.definition);
  expect(request.changes).toMatchObject({
    name: next.name,
    moveSteps: [{ id: b.id, beforeId: a.id }],
    steps: [{ id: b.id, changes: { instruction: 'Freigabestand prüfen' } }],
    addSteps: [{ id: c.id, beforeId: a.id }],
  });
  const checked = await proposal(request);
  expect(checked.definition).toEqual(next);
  expect(checked.preview.ok).toBe(true);
});
