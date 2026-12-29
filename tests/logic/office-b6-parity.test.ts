import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import { randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  outputDefaults,
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { mappingOptions } from '../../client/pages/settings/office-mapping-options.js';
import { OfficeOutputs } from '../../client/pages/settings/office-outputs.js';
import { OfficeSource } from '../../client/pages/settings/office-source.js';
import { OfficeSteps } from '../../client/pages/settings/office-steps.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  auditDefinition,
  auditMappingBindings,
} from '../../server/providers/crm/office-audit.js';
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
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  profilePermits,
  profileRightsKey,
} from '../../server/providers/crm/office-grants.js';
import { checkFlowReferences } from '../../server/providers/crm/office-manual-flow.js';
import {
  fieldVisible,
  readableChain,
} from '../../server/providers/crm/office-modul-fields.js';
import {
  profileModel,
  profileTables,
} from '../../server/providers/crm/office-profile.js';

const db = createDatabaseManager({
  default: 'main',
  connections: { main: sqlite({ filename: ':memory:' }) },
  metadataStore: new InMemoryCollectionMetadataStore(),
});
const actor = {
  id: 'office-b6-person',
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
const ownerTarget = {
  ...field('Leitungsfeld'),
  options: {
    fieldEN: '',
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '',
    recordValue: '',
    visible: ['Leitung'],
    legacy: false,
  },
};
const protectedTarget = { ...field('Geschütztes Feld'), protected: true };
const table = {
  id: randomUUID(),
  name: 'Synthetische Tabelle',
  kind: 'Tabelle',
  fields: [textSource, dateSource, textTarget, ownerTarget, protectedTarget],
};
const fieldId = ({ id }: { id: string }) => 'profile:' + table.id + ':' + id;
const model = profileModel.parse({ tables: [table], receipts: [] });
const sort = (ids: Iterable<string>) => [...ids].sort();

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

const input = (
  partial: Partial<ReturnType<typeof flowDefinition.parse>> = {},
) => ({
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

function manualControls(definition: ReturnType<typeof flowDefinition.parse>) {
  const noop = () => {};
  const html = [
    renderToStaticMarkup(
      createElement(OfficeSource, {
        d: definition,
        patch: noop,
        tables: [],
        custom: [],
      }),
    ),
    renderToStaticMarkup(
      createElement(OfficeOutputs, { d: definition, patch: noop, agents: [] }),
    ),
    renderToStaticMarkup(
      createElement(OfficeSteps, {
        d: definition,
        update: noop,
        agents: ['Prüfagent'],
      }),
    ),
  ].join('');
  return new Set(
    [...html.matchAll(/data-r9-control="F7\.field\.([^"]+)"/gu)].map(
      ([, control]) => control,
    ),
  );
}

async function projections(
  draft: ReturnType<typeof input>,
  choice?: Partial<ChoiceQuery>,
) {
  const proposed = await proposal(draft, choice);
  const projected = officeSettings(proposed.schema, draft);
  const audit = await auditSettingsScope(
    db.query(),
    actor,
    draft.flowId,
    draft.expectedRevision,
    draft.definition,
    [],
  );
  expect(audit.paths).toEqual(projected.fields.map(({ path }) => path));
  expect(audit.properties).toEqual(proposed.schema.properties);
  expect(audit.stepSkills).toEqual(proposed.schema['x-step-skills']);
  expect(audit.operations).toMatchObject({
    release: 'unavailable',
    execute: 'unavailable',
  });
  expect(new Set(audit.paths).size).toBe(audit.paths.length);
  return { proposed, projected, audit };
}

it('checks role, action grants and kind against the native controls and actual auditor scope', async () => {
  const cases = [
    {
      kind: 'automation',
      start: 'both',
      event: 'Zeitplan',
      origin: 'Tabelle',
      secondary: false,
    },
    {
      kind: 'workflow',
      start: 'event',
      event: 'E-Mail eingegangen',
      origin: 'Tabelle',
      secondary: true,
    },
    {
      kind: 'chat',
      start: 'dialog',
      event: '',
      origin: 'E-Mail',
      secondary: true,
    },
  ] as const;
  let contexts = 0;
  const checkedFields = new Set<string>();
  for (const role of roles)
    for (const actions of [full, limited]) {
      await grant(role, actions);
      for (const { kind, start, event, origin, secondary } of cases) {
        const first =
          kind === 'automation'
            ? step('Regel', 'Lesen')
            : step('Agent', 'Prüfen', 'Prüfagent');
        const decision = {
          ...step('Entscheidung', 'Nachweis prüfen'),
          rule: 'Antwort erhalten',
        } as const;
        const wait = step('Warten', 'Nachweis abwarten');
        const draft = input({
          kind,
          start,
          event,
          sourceSettings: { ...sourceDefaults, origin, secondary },
          steps: [first, decision, wait, step('Zielaktion', 'Anzeigen')],
          goals: ['O1'],
        });
        const native = manualControls(draft.definition);
        const { projected, audit } = await projections(draft);
        const fields = new Map(
          projected.fields.map((item) => [item.path, item]),
        );
        const has = (path: string) => fields.has(path);
        for (const path of fields.keys())
          checkedFields.add(path.replace(/steps\.[^.]+\./u, 'steps[].'));
        for (const key of ['akLabel', 'akView', 'akChat']) {
          expect(native.has(key)).toBe(kind === 'automation');
          expect(has('sourceSettings.' + key)).toBe(native.has(key));
        }
        expect(native.has('review')).toBe(true);
        expect(fields.get('outputSettings.review')?.options).toEqual([
          'Einzeln',
          'Zusammen',
        ]);
        expect(native.has('parts')).toBe(kind !== 'automation');
        expect(fields.get('sourceSettings.parts')?.options ?? []).toEqual(
          kind === 'automation'
            ? []
            : actions === full
              ? ['Mailtext', 'Anhänge']
              : ['Mailtext'],
        );
        expect(has('sourceSettings.depth')).toBe(secondary);
        expect(fields.get('goals')?.options).toEqual(
          role === 'Leser' || actions === limited
            ? ['O1']
            : ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'],
        );
        expect(fields.get('start')?.options).toEqual(
          kind === 'chat' ? ['dialog'] : ['manual', 'event', 'both'],
        );
        expect(has('sourceSettings.time')).toBe(kind === 'automation');
        expect(has('event')).toBe(kind !== 'chat');
        const firstField = (key: string) =>
          fields.get('steps.' + first.id + '.' + key);
        expect(firstField('type')?.options).toEqual(
          kind === 'automation'
            ? ['Regel', 'Entscheidung', 'Rückfrage', 'Warten', 'Zielaktion']
            : [
                'Regel',
                'Agent',
                'Entscheidung',
                'Rückfrage',
                'Warten',
                'Zielaktion',
              ],
        );
        expect(firstField('scope')?.options).toEqual(
          actions === full
            ? ['Schlüssel', 'Wert', 'Beleg', 'Mailtext', 'Anhang']
            : ['Schlüssel', 'Wert', 'Beleg', 'Mailtext'],
        );
        expect(
          native.has('steps.0.skills') || native.has('steps.0.agent'),
        ).toBe(kind !== 'automation');
        expect(firstField('skills')?.options).toEqual(
          kind === 'automation' ? undefined : ['Abgleich'],
        );
        expect(firstField('pdf')?.options).toEqual(
          kind === 'automation'
            ? undefined
            : actions === full
              ? [true, false]
              : [false],
        );
        expect(has('steps.' + decision.id + '.many')).toBe(false);
        expect(fields.get('steps.' + wait.id + '.days')?.schema).toMatchObject({
          type: 'integer',
          minimum: 1,
          maximum: 3650,
        });
        expect(audit.unavailable.includes('mapping')).toBe(
          role === 'Leser' || actions === limited,
        );
        expect(
          await profilePermits(db, actor, draft.definition, undefined, true),
        ).toBe(role !== 'Leser' && actions === full);
        contexts += 1;
      }
    }
  expect(contexts).toBe(18);
  expect(sort(checkedFields)).toEqual([
    'addSteps',
    'agent',
    'event',
    'goals',
    'instructions',
    'mapping',
    'name',
    'outputSettings.format',
    'outputSettings.review',
    'sourceSettings.akChat',
    'sourceSettings.akLabel',
    'sourceSettings.akView',
    'sourceSettings.conditions',
    'sourceSettings.depth',
    'sourceSettings.except',
    'sourceSettings.filter',
    'sourceSettings.logic',
    'sourceSettings.origin',
    'sourceSettings.parts',
    'sourceSettings.readTables',
    'sourceSettings.repeat',
    'sourceSettings.secondary',
    'sourceSettings.time',
    'sourceSettings.trigger',
    'sourceSettings.view',
    'start',
    'steps[].action',
    'steps[].after',
    'steps[].agent',
    'steps[].days',
    'steps[].instruction',
    'steps[].model',
    'steps[].no',
    'steps[].pdf',
    'steps[].rule',
    'steps[].scope',
    'steps[].skills',
    'steps[].stop',
    'steps[].type',
    'steps[].unknown',
    'steps[].yes',
  ]);
});

it('materializes the manual defaults for a leaf patch and keeps one-field guidance scoped', async () => {
  await grant('Team', full);
  const draft = input();
  const { projected } = await projections(draft);
  const test = [
    {
      path: 'sourceSettings.filter',
      value: 'Nur Muster',
      expected: { sourceSettings: { ...sourceDefaults, filter: 'Nur Muster' } },
    },
    {
      path: 'outputSettings.review',
      value: 'Zusammen',
      expected: { outputSettings: { ...outputDefaults, review: 'Zusammen' } },
    },
  ];
  for (const { path, value, expected } of test) {
    const selected = projected.fields.find((field) => field.path === path);
    expect(selected).toBeDefined();
    const changes = settingChange(selected!, value);
    const guided = { path, context: projected.context };
    const accepted = await proposal({ ...draft, guided, changes });
    expect(accepted.preview.ok).toBe(true);
    expect(accepted.definition).toEqual({ ...draft.definition, ...expected });
    await expect(
      proposal({
        ...draft,
        guided,
        changes: { ...changes, name: 'Außerhalb der Auswahl' },
      }),
    ).rejects.toMatchObject({ status: 400 });
  }
  await expect(
    proposal({
      ...draft,
      changes: { sourceSettings: { companyCountries: ['DE'] } },
    }),
  ).rejects.toBeDefined();
  await grant('Leser', 'Mailtext');
  const restricted = await projections(draft);
  expect(restricted.projected.fields.map(({ path }) => path)).not.toContain(
    'sourceSettings.readTables',
  );
  expect(
    restricted.projected.fields.find(
      ({ path }) => path === 'sourceSettings.parts',
    )?.options,
  ).toEqual(['Mailtext']);
  await expect(
    proposal({
      ...draft,
      guided: { path: 'outputSettings.review', context: projected.context },
      changes: { outputSettings: { review: 'Zusammen' } },
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await db.query().selectFrom('officeFlowVersions').selectAll().execute(),
  ).toEqual([]);
});

it('checks stable field identities and revoked or incompatible mappings on all three boundaries', async () => {
  const draft = input({
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Tabelle',
      parts: [],
      readTables: ['profile:' + table.id],
    },
  });
  const proposedMapping = (origin: typeof textSource, target = textTarget) => ({
    goals: ['O2'],
    mapping: [{ sourceId: fieldId(origin), targetId: fieldId(target) }],
  });
  const empty = { source: '', table: table.name, field: '' };
  for (const role of roles) {
    await grant(role, full);
    const nativeTables = model.tables
      .filter((table) => readableChain(table, model.tables, role))
      .map((table) => ({
        ...table,
        fields: table.fields.filter((field) => fieldVisible(field, role)),
      }));
    const menu = mappingOptions([], nativeTables, false);
    const outputs = sort(menu.options('field', empty).map(({ id }) => id));
    const query = await projections(draft, { sourceFor: 'mapping.targetId' });
    expect(outputs).toEqual(
      sort(
        role === 'Eigentümer'
          ? [fieldId(textTarget), fieldId(ownerTarget)]
          : [fieldId(textTarget)],
      ),
    );
    expect(sort(query.proposed.sources.map(({ id }) => id))).toEqual(
      role === 'Leser' ? [] : outputs,
    );
    const sources = await proposal(draft, { sourceFor: 'mapping.sourceId' });
    expect(sort(sources.sources.map(({ id }) => id))).toEqual(
      role === 'Leser'
        ? []
        : sort(menu.options('source', empty).map(({ id }) => id)),
    );
    if (role === 'Leser') {
      await expect(
        proposal({ ...draft, changes: proposedMapping(textSource) }),
      ).rejects.toMatchObject({ status: 403 });
      continue;
    }
    const accepted = await proposal({
      ...draft,
      changes: proposedMapping(textSource),
    });
    const withSource = {
      ...empty,
      ...menu.change('source', fieldId(textSource), empty),
    };
    const manual = {
      ...draft.definition,
      goals: ['O2'] as const,
      mapping: [
        {
          ...withSource,
          ...menu.change('field', fieldId(textTarget), withSource),
        },
      ],
    };
    expect(accepted.definition).toEqual(manual);
    const tables = profileTables(model, profileId, role);
    expect(() =>
      checkFlowReferences(accepted.definition, tables),
    ).not.toThrow();
    expect(auditMappingBindings(accepted.definition, tables)).toEqual([
      {
        source: {
          table: 'profile:' + table.id,
          field: textSource.id,
          type: 'Text',
        },
        target: {
          table: 'profile:' + table.id,
          field: textTarget.id,
          type: 'Text',
        },
      },
    ]);
    await expect(
      proposal({ ...draft, changes: proposedMapping(dateSource) }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      proposal({
        ...draft,
        changes: proposedMapping(textSource, protectedTarget),
      }),
    ).rejects.toMatchObject({ status: 409 });
    if (role === 'Team')
      await expect(
        proposal({
          ...draft,
          changes: proposedMapping(textSource, ownerTarget),
        }),
      ).rejects.toMatchObject({ status: 409 });
    const changed = profileModel.parse({
      ...model,
      tables: [
        {
          ...table,
          fields: table.fields.map((field) =>
            field.id === textTarget.id ? { ...field, type: 'Datum' } : field,
          ),
        },
      ],
    });
    expect(
      auditDefinition(
        accepted.definition,
        profileTables(changed, profileId, role),
      ),
    ).toContainEqual({ code: 'unknownTarget', field: 'table0' });
    await grant(role, limited);
    await expect(
      proposal({ ...draft, changes: proposedMapping(textSource) }),
    ).rejects.toMatchObject({ status: 403 });
  }
});

it('tests the native and authorized child controls for all six results in each role and kind', async () => {
  const controls = {
    O1: ['format'],
    O2: ['write'],
    O3: ['file', 'folder'],
    O4: ['communication', 'recipient'],
    O5: ['task', 'owner'],
    O6: ['transfer', 'subset', 'payload'],
  } as const;
  const resultGoals = ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] as const;
  const kinds = ['automation', 'workflow', 'chat'] as const;
  const binding = (column: typeof textSource) => ({
    table: table.id,
    field: column.id,
    type: 'Text',
  });
  const mapping = {
    source: table.name + '.' + textSource.name,
    sourceBinding: binding(textSource),
    table: table.name,
    field: textTarget.name,
    binding: binding(textTarget),
  };
  let contexts = 0;
  let checks = 0;
  for (const role of roles) {
    await grant(role, full);
    for (const kind of kinds)
      for (const goal of resultGoals) {
        const draft = input({
          kind,
          start: kind === 'chat' ? 'dialog' : 'manual',
          goals: [goal],
          mapping: goal === 'O2' ? [mapping] : [],
          sourceSettings: {
            ...sourceDefaults,
            origin: 'Tabelle',
            parts: [],
            readTables: ['profile:' + table.id],
          },
        });
        const native = manualControls(draft.definition);
        const { projected } = await projections(draft);
        const allowed = goal === 'O1' || role !== 'Leser';
        const fields = new Map(
          projected.fields.map((item) => [item.path, item]),
        );
        for (const key of controls[goal]) {
          expect(native.has(key)).toBe(true);
          expect(fields.has('outputSettings.' + key)).toBe(allowed);
          checks += 1;
        }
        expect(native.has('review')).toBe(true);
        expect(fields.has('outputSettings.review')).toBe(allowed);
        if (goal === 'O3') {
          expect(fields.get('documentSkill')?.options ?? []).toEqual(
            !allowed || kind === 'chat'
              ? []
              : kind === 'automation'
                ? ['invoice']
                : ['order'],
          );
        }
        if (goal === 'O6' && allowed)
          expect(fields.get('outputSettings.transfer')?.reference).toBe(
            'outputSettings.transfer',
          );
        expect(await profilePermits(db, actor, draft.definition)).toBe(allowed);
        contexts += 1;
      }
  }
  expect(contexts).toBe(54);
  expect(checks).toBe(99);
});
