import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import { randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import { begin, prepare } from '../../client/pages/settings/office-recipe.js';
import { templates } from '../../client/pages/settings/office-templates.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  officeSettings,
  settingChange,
} from '../../server/providers/crm/office-b-settings.js';
import { editorChangeCommand } from '../../server/providers/crm/office-editor-change.js';
import { narrowsCompanyCountries } from '../../server/providers/crm/office-editor-country.js';
import {
  describeFlowChanges,
  flowDocumentSkillChoices,
  proposalChoiceQuery,
} from '../../server/providers/crm/office-flow-contract.js';
import {
  applyFlowChanges,
  flowChanges,
  flowProposalSaveInput,
} from '../../server/providers/crm/office-flow-proposal.js';
import { trialRules } from '../../server/providers/crm/office-flow-rules.js';
import {
  flowDefinition,
  saveFlow,
} from '../../server/providers/crm/office-flows.js';
import type { ProfileRule } from '../../server/providers/crm/office-profile-rules.js';

type Definition = z.infer<typeof flowDefinition>;
const flowId = randomUUID();
const profileId = randomUUID();
const definition = (kind: Definition['kind'] = 'automation') =>
  flowDefinition.parse({
    profileId,
    profileName: 'Prüfprofil',
    name: 'Beleg prüfen',
    kind,
    start: kind === 'chat' ? 'dialog' : 'manual',
    event: '',
    instructions: 'Belegdaten prüfen und private Ablage vorschlagen',
    mapping: [],
    goals: ['O3'],
  });
const granted = {
  value: {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Datei ablegen, Anhänge',
  },
};
function describe(base: Definition, expectedRevision = 1, rights = granted) {
  return describeFlowChanges(
    flowChanges,
    base,
    {
      flowId,
      expectedRevision,
      profileRevision: 7,
      role: 'Team',
    },
    rights,
    undefined,
    proposalChoiceQuery.parse({}),
    null,
    [],
    [],
    'synthetic',
  );
}

function paths(schema: z.core.JSONSchema.BaseSchema, prefix: string): string[] {
  if (
    schema.items &&
    typeof schema.items === 'object' &&
    !Array.isArray(schema.items) &&
    schema.items.properties
  )
    return paths(schema.items, `${prefix}[]`);
  return schema.properties
    ? Object.entries(schema.properties).flatMap(([key, field]) =>
        typeof field === 'boolean' ? [] : paths(field, `${prefix}.${key}`),
      )
    : [prefix];
}

it('publishes the canonical protected paths and editor controls without exporting their content', () => {
  const base = definition();
  const seed = begin(templates[0].groups[0].entries[0]);
  const original = 'Kontakt nur im nativen Formular prüfen';
  const native = prepare(base, {
    ...seed,
    groups: [
      {
        name: 'Private Kontakte',
        members: ['source@example.test'],
        shared: false,
      },
    ],
    prompts: [original],
    sources: [
      {
        id: randomUUID(),
        text: 'Nur private Dokumente',
        name: 'Arbeitsnotiz',
        version: 1,
        read: true,
      },
    ],
  });
  const form = saveFlow.parse({
    flowId,
    expectedRevision: 1,
    definition: native,
  }).definition;
  expect(form.recipe?.prompts).toEqual([original]);
  const schema = describe(form);
  const { capabilities, operations } = schema['x-office-flow'];
  expect(capabilities.map(({ path }) => path).sort()).toEqual(
    [
      ...paths(
        z.toJSONSchema(flowDefinition.shape.recipe, { io: 'input' }),
        'recipe',
      ),
      'profileId',
      'profileName',
      'kind',
      'documentSkill',
      'ruleIds',
      'sourceSettings.companyCountries',
      'steps[].id',
    ].sort(),
  );
  expect(
    capabilities.filter(({ control }) => control === 'recipeGroups'),
  ).toEqual([
    ...['name', 'members', 'shared'].map((field) =>
      expect.objectContaining({
        id: `office.flow.recipe.groups[].${field}`,
        mode: 'native',
        requirements: expect.arrayContaining(['explicitRecipientReview']),
      }),
    ),
  ]);
  expect(
    capabilities.find(({ path }) => path === 'recipe.sources[].version'),
  ).toMatchObject({
    mode: 'reference',
    requirements: expect.arrayContaining(['currentSourceVersion']),
  });
  expect(JSON.stringify(schema)).not.toMatch(
    /source@example\.test|Arbeitsnotiz|Nur private Dokumente|Kontakt nur im nativen Formular/,
  );
  expect(operations).toMatchObject({
    release: 'unavailable',
    execute: 'unavailable',
  });
  expect(flowChanges.safeParse({ recipe: form.recipe }).success).toBe(false);
  expect(
    flowChanges.safeParse({
      profileId,
      profileName: 'Anderes',
      kind: 'workflow',
    }).success,
  ).toBe(false);
  expect(
    capabilities.filter(
      ({ control }) => control === 'profile' || control === 'kind',
    ),
  ).toEqual(
    expect.arrayContaining(
      ['profileId', 'profileName', 'kind'].map((path) =>
        expect.objectContaining({ path, mode: 'locked', operations: [] }),
      ),
    ),
  );
  expect(
    describe(base, 0)['x-office-flow'].capabilities.find(
      ({ path }) => path === 'profileId',
    ),
  ).toMatchObject({ mode: 'selection', operations: ['selectOwnedProfile'] });
});

it.each([
  ['automation', 'invoice'],
  ['workflow', 'order'],
  ['chat', undefined],
] as const)(
  'matches the native PDF ability and current profile grant for %s',
  (kind, allowed) => {
    const base = definition(kind);
    const contract = describe(base);
    const capability = contract['x-office-flow'].capabilities.find(
      ({ path }) => path === 'documentSkill',
    );
    expect(capability).toMatchObject(
      allowed
        ? { mode: 'guided', choices: [allowed] }
        : { mode: 'locked', choices: [] },
    );
    expect(
      contract['x-office-flow'].unavailable.includes('documentSkill'),
    ).toBe(!allowed);
    expect(contract['x-office-flow'].exclusions.manualOnly).not.toContain(
      'documentSkill',
    );
    const subject = { flowId, expectedRevision: 1, definition: base };
    const guided = officeSettings(contract, subject).fields.find(
      ({ path }) => path === 'documentSkill',
    );
    const denied = {
      value: {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Datei ablegen',
      },
    };
    expect(flowDocumentSkillChoices(base, denied, undefined)).toEqual([]);
    expect(describe(base, 1, denied)['x-office-flow'].unavailable).toContain(
      'documentSkill',
    );
    expect(
      flowDocumentSkillChoices({ ...base, goals: ['O1'] }, granted, undefined),
    ).toEqual([]);
    expect(flowDocumentSkillChoices(base, undefined, 'north')).toEqual([]);
    expect(
      officeSettings(describe(base, 1, denied), subject).fields.some(
        ({ path }) => path === 'documentSkill',
      ),
    ).toBe(false);
    if (!allowed) {
      expect(guided).toBeUndefined();
      return;
    }
    expect(contract.properties?.documentSkill).toMatchObject({
      enum: [allowed],
    });
    if (!guided)
      throw new Error('Eligible document skill missing from guided settings');
    expect(guided.options).toEqual([allowed]);
    const candidate = applyFlowChanges(base, settingChange(guided, allowed), {
      profile: {
        profileId,
        revision: 7,
        role: 'Team',
        model: { tables: [], receipts: [] },
      },
      rawRights: undefined,
      rights: granted,
      options: [],
    });
    expect(candidate).toEqual(
      saveFlow.parse({
        flowId,
        expectedRevision: 1,
        definition: { ...base, documentSkill: allowed },
      }).definition,
    );
    expect(flowChanges.safeParse({ documentSkill: null }).success).toBe(false);
    const request = {
      flowId,
      expectedRevision: 1,
      definition: base,
      changes: { documentSkill: allowed },
      proof: 'a'.repeat(64),
    };
    expect(
      flowProposalSaveInput.safeParse({ ...request, confirm: false }).success,
    ).toBe(false);
    expect(
      flowProposalSaveInput.safeParse({ ...request, confirm: true }).success,
    ).toBe(true);
  },
);

it('requires the existing country review with an explicit confirmation for narrowing', () => {
  const base = flowDefinition.parse({
    ...definition(),
    goals: ['O1'],
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Tabelle',
      readTables: ['crm:crmCompanies'],
    },
  });
  const field = describe(base)['x-office-flow'].capabilities.find(
    ({ path }) => path === 'sourceSettings.companyCountries',
  );
  expect(field).toMatchObject({
    control: 'countryReview',
    mode: 'native',
    requirements: [
      'currentCompanyFieldGrant',
      'narrowingOnly',
      'countryReviewProof',
    ],
  });
  expect(
    flowChanges.safeParse({ sourceSettings: { companyCountries: ['DE'] } })
      .success,
  ).toBe(false);
  const operationId = randomUUID();
  expect(
    editorChangeCommand.safeParse({
      action: 'check',
      flowId,
      profileId,
      operationId,
      baseRevision: 1,
      sequence: 0,
      start: 'manual',
      patch: { countrySelection: ['DE'] },
    }).success,
  ).toBe(true);
  expect(
    editorChangeCommand.safeParse({
      action: 'confirm',
      operationId,
      revision: 1,
      confirm: false,
    }).success,
  ).toBe(false);
  expect(narrowsCompanyCountries(['DE', 'AT'], ['DE'])).toBe(true);
  expect(narrowsCompanyCountries(['DE', 'AT'], ['DE', 'CH'])).toBe(false);
});

it('uses the existing rule selection and server stamp and rejects customer rules or a stale revision', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    const builder = db.builder();
    await bindingSchema.up({ builder } as never);
    await profiles.up({ builder } as never);
    await builder.createCollection('userPreferences', (table) => {
      for (const field of ['id', 'userId', 'key', 'value', 'updatedAt'])
        table.string(field, { length: 1024 });
    });
    const q = db.query();
    const actor = {
      id: 'editor',
      capabilities: { 'settings.manage': true },
    } as Actor;
    const selected: ProfileRule = {
      id: randomUUID(),
      kind: 'term',
      key: 'Beleg',
      value: 'Arbeitsbeleg',
      source: 'Test',
      scope: 'personal',
      customerId: '',
      priority: 1,
      approved: true,
      until: '',
    };
    const customer: ProfileRule = {
      ...selected,
      id: randomUUID(),
      scope: 'customer',
      customerId: 'company-1',
    };
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: actor.id,
        profileId,
        revision: 7,
        model: JSON.stringify({
          rules: [selected, customer],
          tables: [],
          receipts: [],
        }),
      })
      .execute();
    const base = definition();
    expect(
      describe(base)['x-office-flow'].capabilities.find(
        ({ path }) => path === 'ruleIds',
      ),
    ).toMatchObject({
      control: 'rules',
      mode: 'selection',
      requirements: ['currentProfile', 'currentRuleStamp', 'nonCustomerRules'],
    });
    const command = saveFlow.parse({
      flowId,
      expectedRevision: 1,
      definition: { ...base, ruleIds: [selected.id] },
    });
    expect(flowChanges.safeParse({ ruleIds: [selected.id] }).success).toBe(
      false,
    );
    const bound = await trialRules(db, actor, command.definition, true);
    await expect(
      trialRules(db, actor, { ...command.definition, ruleStamp: bound?.stamp }),
    ).resolves.toMatchObject({ rules: [selected] });
    await expect(
      trialRules(
        db,
        actor,
        { ...command.definition, ruleIds: [customer.id] },
        true,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await q
      .updateTable('officeProfileData')
      .where('profileId', '=', profileId)
      .set({ revision: 8 })
      .execute();
    await expect(
      trialRules(db, actor, { ...command.definition, ruleStamp: bound?.stamp }),
    ).rejects.toMatchObject({ status: 409 });
  } finally {
    await db.destroy();
  }
});
