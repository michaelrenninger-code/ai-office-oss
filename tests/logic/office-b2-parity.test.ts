import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import { randomUUID } from 'node:crypto';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  outputDefaults,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import {
  flowDifferences,
  reviewedFlowProposal,
} from '../../client/pages/settings/office-flow-changes.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import type { OfficeTable } from '../../server/providers/crm/office-audit.js';
import { officeSettings } from '../../server/providers/crm/office-b-settings.js';
import {
  permittedPreview,
  profilePermits,
  profileRightsKey,
} from '../../server/providers/crm/office-grants.js';
import { mappingCatalog } from '../../server/providers/crm/office-mapping-catalog.js';
import {
  profileModel,
  profileTables,
} from '../../server/providers/crm/office-profile.js';
import {
  agentDraftView,
  invalidAgentDraftField,
  officeAgentDraftView,
  officeAgentFields,
  officeAgentFormGroups,
  officeAgentProposalChanges,
} from '../../server/providers/crm/office-editor-store-agent-definition.js';
import {
  officeAgentProposalResult,
  reviewOfficeAgentProposal,
} from '../../server/providers/crm/office-editor-store-agent-proposal.js';
import {
  canChooseMapping,
  choicePage,
  describeFlowChanges,
  proposalChoiceQuery,
  tableChoices,
} from '../../server/providers/crm/office-flow-contract.js';
import {
  applyFlowChanges,
  flowChanges,
} from '../../server/providers/crm/office-flow-proposal.js';
import {
  flowDefinition,
  saveFlow,
} from '../../server/providers/crm/office-flows.js';
import {
  checkFlowReferences,
  flowIdentity,
} from '../../server/providers/crm/office-manual-flow.js';
import {
  officeStepDefaults,
  officeStepTypes,
} from '../../server/providers/crm/office-steps.js';

type Schema = z.core.JSONSchema.BaseSchema;

// Expand official schemas, including branches such as sourceSettings.trigger.
// Arrays of scalars and open dictionaries count as one field.
function leaves(schema: Schema, path = ''): [string, Schema][] {
  const properties = Object.entries(schema.properties ?? {}).flatMap(
    ([key, field]) =>
      typeof field === 'boolean'
        ? []
        : leaves(field, path ? `${path}.${key}` : key),
  );
  const branches = (schema.oneOf ?? schema.anyOf ?? []).flatMap((field) =>
    leaves(field, path),
  );
  if (properties.length || branches.some(([key]) => key !== path))
    return [...properties, ...branches];
  if (
    schema.items &&
    typeof schema.items === 'object' &&
    !Array.isArray(schema.items) &&
    schema.items.properties
  )
    return leaves(schema.items, `${path}[]`);
  return [[path, schema]];
}

const sorted = (values: Iterable<string>) => [...new Set(values)].sort();
const paths = (fields: [string, Schema][]) =>
  sorted(fields.map(([path]) => path));
const beneath = (path: string, root: string) =>
  path === root || path.startsWith(`${root}.`) || path.startsWith(`${root}[`);
const report = (entry: object) => {
  if (
    process.env.OFFICE_B2_PARITY_REPORT === '1' ||
    process.env.OFFICE_B3_ROLE_REPORT === '1'
  )
    process.stdout.write(JSON.stringify(entry) + '\n');
};

function flowInventory(
  manualSchema: Schema,
  developerSchema: ReturnType<typeof describeFlowChanges>,
) {
  const manual = paths(leaves(manualSchema));
  const developerFields = leaves(developerSchema);
  const developer = paths(developerFields);
  const { serverManaged, manualOnly } =
    developerSchema['x-office-flow'].exclusions;
  const storedPath = (path: string) =>
    path
      .replace(/^checkSettings\./u, 'businessCheck.')
      .replace(/^(?:addSteps|steps)\[\]\.changes\./u, 'steps[].');
  // The actual proposal carries selectors and structure commands in place of
  // persisted labels, typed bindings, and ordered row collections.
  const mapping =
    developer.includes('mapping[].sourceId') &&
    developer.includes('mapping[].targetId');
  const commands = developer.filter((path) =>
    /^(?:addSteps\[\]\.(?:id|beforeId)|steps\[\]\.id|moveSteps|removeSteps|removeMappings|mapping\[\]\.previousTargetId)/u.test(
      path,
    ),
  );
  const proposed = new Set(
    developer.filter((path) => !commands.includes(path)).map(storedPath),
  );
  const shared = manual.filter(
    (path) => proposed.has(path) || (mapping && beneath(path, 'mapping[]')),
  );
  const manualExcepted = manual.filter(
    (path) =>
      !shared.includes(path) && manualOnly.some((root) => beneath(path, root)),
  );
  const managed = manual.filter(
    (path) =>
      !shared.includes(path) &&
      serverManaged.some((root) => beneath(path, root)),
  );
  return {
    manual,
    developer,
    shared,
    manualExcepted,
    managed,
    manualUnexplained: manual.filter(
      (path) =>
        !shared.includes(path) &&
        !manualExcepted.includes(path) &&
        !managed.includes(path) &&
        !(
          path === 'businessCheck.requireReleaseDate' &&
          developerSchema['x-office-flow'].unavailable.includes(path)
        ),
    ),
    proposalUnexplained: developer.filter(
      (path) =>
        !manual.includes(storedPath(path)) &&
        !commands.includes(path) &&
        !beneath(path, 'mapping[]'),
    ),
    missingDeveloperIds: sorted(
      developerFields
        .filter(([, field]) => !field['x-id'])
        .map(([path]) => path),
    ),
    contextUnavailable: developerSchema['x-office-flow'].unavailable,
  };
}

const roles = ['Leser', 'Team', 'Eigentümer'] as const;
const grantedActions =
  'Tabelle lesen, Tabelle ändern, Datei ablegen, Entwurf, Aufgabe, Weitergabe, Mailtext, Anhänge, Wissen, Freigeben';
const roleRights = (
  role: (typeof roles)[number],
  actions = grantedActions,
) => ({
  value: { 'Rolle der Testperson': role, 'Aktionen je Profil': actions },
});
type Definition = z.infer<typeof flowDefinition>;

function fieldsByRole(base: Definition, flowId: string) {
  const tableId = randomUUID();
  const teamColumnId = randomUUID();
  const ownerColumnId = randomUUID();
  const ownerTableId = randomUUID();
  const foreignTableId = randomUUID();
  const column = (
    id: string,
    name: string,
    visibility: 'Vertrieb' | 'Leitung',
  ) => ({
    id,
    name,
    type: 'Text',
    read: true,
    write: true,
    options: {
      fieldEN: '',
      choices: '',
      currency: '',
      relation: '',
      mandatory: false,
      initial: '',
      recordValue: '',
      visible: [visibility],
      legacy: false,
    },
  });
  const model = profileModel.parse({
    tables: [
      {
        id: tableId,
        name: 'Feldsicht',
        kind: 'Tabelle',
        fields: [
          column(teamColumnId, 'Sicht Vertrieb', 'Vertrieb'),
          column(ownerColumnId, 'Sicht Leitung', 'Leitung'),
        ],
      },
      {
        id: ownerTableId,
        name: 'Nur Eigentümer',
        kind: 'Tabelle',
        restricted: 'Eigentümer',
        fields: [column(randomUUID(), 'Eigener Wert', 'Leitung')],
      },
    ],
    receipts: [],
  });
  const archive = flowDefinition.parse({ ...base, goals: ['O1', 'O3'] });
  const mail = flowDefinition.parse({
    ...base,
    sourceSettings: { ...base.sourceSettings, origin: 'E-Mail' },
    ...(base.kind === 'chat'
      ? {}
      : { start: 'event', event: 'E-Mail eingegangen' }),
  });
  function catalog(
    draft: Definition,
    role: (typeof roles)[number],
    actions?: string,
  ) {
    const subject = { flowId, expectedRevision: 1, definition: draft };
    const schema = describeFlowChanges(
      flowChanges,
      draft,
      { ...subject, profileRevision: 1, role },
      roleRights(role, actions),
      undefined,
      proposalChoiceQuery.parse({}),
      null,
      [],
      [],
      'synthetic',
    );
    const projected = officeSettings(schema, subject);
    return {
      fields: projected.fields,
      meta: schema['x-office-flow'],
      nativeControls: projected.capabilities,
    };
  }
  const exposedWithoutGoalGrant: string[] = [];
  for (const role of roles) {
    const current = catalog(base, role);
    const withArchive = catalog(archive, role);
    const withMail = catalog(mail, role);
    const options = (fields: typeof current.fields, path: string) =>
      fields.find((field) => field.path === path)?.options ?? [];
    const tables = profileTables(model, base.profileId, role);
    const canMap = canChooseMapping(base, roleRights(role));
    const mapping = mappingCatalog(canMap ? tables : []);
    const tableIds = tableChoices(tables, base).map(({ id }) => id);
    const mappingTargets = [...mapping.fields.values()]
      .flat()
      .map(({ id }) => id);
    const expectedField = role === 'Eigentümer' ? ownerColumnId : teamColumnId;
    expect(tableIds).toContain('profile:' + tableId);
    expect(tableIds.includes('profile:' + ownerTableId)).toBe(
      role === 'Eigentümer',
    );
    expect(
      current.fields.find(({ path }) => path === 'sourceSettings.readTables')
        ?.reference,
    ).toBe('sourceSettings.readTables');
    expect(mappingTargets.length).toBe(
      role === 'Leser' ? 0 : role === 'Team' ? 1 : 2,
    );
    if (role !== 'Leser')
      expect(mappingTargets).toContain(
        'profile:' + tableId + ':' + expectedField,
      );
    const otherField = role === 'Eigentümer' ? teamColumnId : ownerColumnId;
    expect(mappingTargets).not.toContain(
      'profile:' + tableId + ':' + otherField,
    );
    expect(() =>
      checkFlowReferences(
        {
          ...base,
          sourceSettings: {
            ...base.sourceSettings!,
            readTables: ['profile:' + foreignTableId],
          },
        },
        tables,
      ),
    ).toThrow(expect.objectContaining({ status: 409 }));
    expect(options(current.fields, 'goals')).toEqual(
      role === 'Leser' ? ['O1'] : ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'],
    );
    const pdf = options(withArchive.fields, 'documentSkill');
    expect(pdf).toEqual(
      role === 'Leser' || base.kind === 'chat'
        ? []
        : [base.kind === 'automation' ? 'invoice' : 'order'],
    );
    expect(options(withMail.fields, 'sourceSettings.parts')).toEqual([
      'Mailtext',
      'Anhänge',
    ]);
    expect(options(current.fields, 'sourceSettings.parts')).toEqual([]);
    const deniedGoal = !permittedPreview(archive, roleRights(role).value);
    expect(deniedGoal).toBe(role === 'Leser');
    // The projected catalog may show goal-dependent controls on a retained
    // definition whose goal is blocked at preview. Record these independently.
    const retainedDeniedControls = deniedGoal
      ? withArchive.fields
          .filter(({ path }) => !current.fields.some((f) => f.path === path))
          .map(({ path }) => path)
      : [];
    exposedWithoutGoalGrant.push(...retainedDeniedControls);
    const manualOnlyReasons = current.meta.exclusions.manualOnly.map(
      (path) => ({
        path,
        requirements:
          path === 'mapping.proof-bound-source'
            ? ['existingBoundEvidenceProof']
            : sorted(
                current.meta.capabilities
                  .filter((entry) => beneath(entry.path, path))
                  .flatMap((entry) => entry.requirements),
              ),
      }),
    );
    expect(
      manualOnlyReasons.every(({ requirements }) => requirements.length),
    ).toBe(true);
    const machineFields = (fields: typeof current.fields) =>
      fields.map(({ path, schema, options, reference }) => ({
        path,
        id: schema['x-id'],
        appliesWhen: schema['x-appliesWhen'],
        options,
        ...(reference && { reference }),
      }));
    expect(
      current.fields.every(({ schema }) => typeof schema['x-id'] === 'string'),
    ).toBe(true);
    report({
      kind: base.kind,
      role,
      matrix: 'fields',
      guided: machineFields(current.fields),
      archive: machineFields(withArchive.fields),
      mail: machineFields(withMail.fields),
      unavailable: current.meta.unavailable,
      manualOnly: current.meta.exclusions.manualOnly,
      manualOnlyReasons,
      capabilities: current.meta.capabilities,
      nativeControls: current.nativeControls,
      tableIds,
      mappingTargets,
      retainedDeniedControls,
    });
  }
  const noMailGrant = catalog(mail, 'Team', 'Tabelle lesen');
  const noReadGrant = catalog(base, 'Team', 'Tabelle ändern');
  expect(
    noMailGrant.fields.some(({ path }) => path === 'sourceSettings.parts'),
  ).toBe(false);
  expect(
    noReadGrant.fields.some(({ path }) => path === 'sourceSettings.readTables'),
  ).toBe(false);
  expect(noReadGrant.meta.unavailable).toContain('mapping');
  expect(
    exposedWithoutGoalGrant,
    'retain the draft but hide controls for a denied goal',
  ).toEqual([]);
}

for (const kind of flowDefinition.shape.kind.options) {
  it(`inventories ${kind} and compares a newly available table through both A-K4 paths`, () => {
    const step = (type: 'Agent' | 'Warten' | 'Zielaktion') => ({
      ...officeStepDefaults(),
      id: randomUUID(),
      type,
      instruction: 'Synthetische Prüfung',
      ...(type === 'Agent' && { agent: 'Prüfagent' }),
    });
    const flowId = randomUUID();
    const base = flowDefinition.parse({
      kind,
      start: kind === 'chat' ? 'dialog' : 'manual',
      name: 'Lesetest',
      profileId: randomUUID(),
      profileName: 'Prüfprofil',
      instructions: 'Nur synthetisch prüfen',
      event: '',
      mapping: [],
      goals: ['O1'],
      sourceSettings: { ...sourceDefaults, origin: 'Tabelle' },
      outputSettings: outputDefaults,
      steps: [
        ...(kind === 'automation' ? [] : [step('Agent')]),
        step('Warten'),
        step('Zielaktion'),
      ],
    });
    const query = proposalChoiceQuery.parse({});
    const subject = {
      flowId,
      expectedRevision: 1,
      profileRevision: 1,
      role: 'Team',
    };
    const schema = describeFlowChanges(
      flowChanges,
      base,
      subject,
      undefined,
      undefined,
      query,
      null,
      [],
      [],
      'synthetic',
    );
    const manual = z.toJSONSchema(saveFlow.shape.definition, { io: 'input' });
    const result = flowInventory(manual, schema);
    report({ kind, ...result });
    expect(result.manualUnexplained).toEqual([]);
    expect(result.proposalUnexplained).toEqual([]);
    expect(result.missingDeveloperIds).toEqual([]);
    expect(schema['x-office-flow'].subject.kind).toBe(kind);
    expect(schema.properties?.start).toMatchObject({
      enum: kind === 'chat' ? ['dialog'] : ['manual', 'event', 'both'],
    });
    const stepTypes = leaves(schema).find(
      ([path]) => path === 'steps[].changes.type',
    );
    expect(stepTypes?.[1].enum).toEqual(officeStepTypes(kind));

    fieldsByRole(base, flowId);

    const added = {
      id: 'profile:' + randomUUID(),
      name: 'Neue Quelle',
      read: ['Eingang'],
      update: [],
    } satisfies OfficeTable;
    const tableQuery = proposalChoiceQuery.parse({ q: added.id });
    const available = choicePage(
      tableChoices([added], base),
      tableQuery,
    ).sources;
    expect(available).toEqual([{ id: added.id, label: added.name }]);
    const next = saveFlow.parse({
      flowId,
      expectedRevision: 1,
      definition: {
        ...base,
        sourceSettings: { ...base.sourceSettings, readTables: [added.id] },
        steps: base.steps?.map((row) =>
          row.type === 'Warten' ? { ...row, days: row.days + 1 } : row,
        ),
      },
    }).definition;
    const encoded = reviewedFlowProposal(
      base,
      { flowId, revision: 1, definition: base },
      next,
    );
    const applied = applyFlowChanges(
      flowDefinition.parse(encoded.definition),
      encoded.changes,
    );
    expect(applied).toEqual(next);
    expect(flowDifferences(base, applied).map(({ path }) => path)).toEqual([
      ['steps', base.steps!.find(({ type }) => type === 'Warten')!.id, 'days'],
      ['sourceSettings', 'readTables'],
    ]);
    checkFlowReferences(next, [added]);
    checkFlowReferences(applied, [added]);
    expect(choicePage(tableChoices([], base), tableQuery).sources).toEqual([]);
    expect(() => checkFlowReferences(next, [])).toThrow(
      expect.objectContaining({ status: 409 }),
    );
    expect(() => checkFlowReferences(applied, [])).toThrow(
      expect.objectContaining({ status: 409 }),
    );
    expect(flowChanges.safeParse({ kind: 'automation' }).success).toBe(false);
    expect(() =>
      applyFlowChanges(base, { start: kind === 'chat' ? 'manual' : 'dialog' }),
    ).toThrow();

    // Verify that a field introduced in the authoritative schema appears as
    // a real parity gap even when nobody adds it to the report logic.
    const expanded = z.toJSONSchema(
      flowDefinition.safeExtend({ b2SyntheticField: z.string() }),
      { io: 'input' },
    );
    expect(flowInventory(expanded, schema).manualUnexplained).toEqual([
      'b2SyntheticField',
    ]);
  });
}

it('inventories the Fachagent form, schema and live proposal contract and compares accepted and denied patches', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    const builder = db.builder();
    for (const migration of [bindingSchema, ledger, profiles, versions, states])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (table) => {
      for (const field of ['id', 'userId', 'key', 'value', 'updatedAt'])
        table.string(field, { length: 1024 });
    });
    const actor = {
      id: 'tester',
      capabilities: { 'settings.manage': true },
      scope: { identity: {} },
    } as Actor;
    const subject = {
      profileId: 'personal',
      slot: 'abcdef000001',
      expectedUserId: actor.id,
      expected: null,
    };
    const verify = async () => {};
    const draft = agentDraftView({
      Name: 'Prüfung',
      Aufgabe: 'Synthetisch prüfen',
      Anweisung: 'Nur Testdatensätze',
      Modell: 'Lokal',
    });
    const description = officeAgentProposalResult.parse(
      await reviewOfficeAgentProposal(
        db,
        actor,
        { action: 'describe', draft, subject },
        verify,
      ),
    );
    if (description.status !== 'description')
      throw new Error('Expected the developer contract');
    const form = sorted(
      officeAgentFormGroups().flatMap(([, ...fields]) =>
        fields.map((field) => field.split('|')[0]),
      ),
    );
    const developer = sorted(description.fields.map(({ field }) => field));
    const schema = paths(
      leaves(z.toJSONSchema(officeAgentProposalChanges, { io: 'input' })),
    );
    const stored = paths(
      leaves(z.toJSONSchema(officeAgentDraftView, { io: 'input' })),
    );
    const expectedDerived = stored.filter((field) => !form.includes(field));
    report({
      kind: 'agent',
      form,
      developer,
      schema,
      stored,
      expectedDerived,
      restricted: description.fields
        .filter(({ access }) => access === 'reduce')
        .map(({ id }) => id),
      manualOnly: description.manualOnly,
    });
    expect(form).toEqual(developer);
    expect(schema).toEqual(sorted(description.fields.map(({ id }) => id)));
    expect(expectedDerived).toEqual(['Tabellen']);
    expect(developer.every((field) => stored.includes(field))).toBe(true);
    const newSkill = officeAgentFields
      .find(({ id }) => id === 'skills')
      ?.options.find(({ id }) => id === 'research');
    if (!newSkill) throw new Error('Expected the research option');
    const skill = description.fields.find(({ id }) => id === 'skills');
    expect(skill?.options).toContainEqual({
      id: newSkill.id,
      label: newSkill.label,
    });
    const changes = officeAgentProposalChanges.parse({ skills: [newSkill.id] });
    const review = await reviewOfficeAgentProposal(
      db,
      actor,
      { action: 'preview', draft, subject, changes },
      verify,
    );
    if (review.status !== 'review') throw new Error('Expected a review');
    const accepted = await reviewOfficeAgentProposal(
      db,
      actor,
      {
        action: 'accept',
        draft,
        subject,
        changes,
        reviewId: review.reviewId,
        confirm: true,
      },
      verify,
    );
    const manual = agentDraftView({ ...draft, [skill!.field]: newSkill.value });
    expect(invalidAgentDraftField(manual, draft)).toBeUndefined();
    expect(accepted).toMatchObject({
      status: 'accepted',
      diff: [{ field: skill!.field, before: null, after: newSkill.value }],
    });
    expect(
      accepted.status === 'accepted' && { ...draft, ...accepted.patch },
    ).toEqual(manual);
    await expect(
      reviewOfficeAgentProposal(
        db,
        actor,
        { action: 'preview', draft, subject, changes: { tools: ['table'] } },
        verify,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await db.query().selectFrom('userPreferences').select('id').execute(),
    ).toEqual([]);

    const q = db.query();
    const model = JSON.stringify({
      info: { name: 'Prüfprofil', private: true, kind: 1 },
      tables: [],
      receipts: [],
    });
    for (const role of roles) {
      const profileId = randomUUID();
      await q
        .insertInto('officeProfileData')
        .values({ ownerId: actor.id, profileId, revision: 1, model })
        .execute();
      await q
        .insertInto('userPreferences')
        .values({
          id: randomUUID(),
          userId: actor.id,
          key: profileRightsKey(profileId),
          value: JSON.stringify(roleRights(role).value),
        })
        .execute();
      const scoped = { ...subject, profileId };
      const contract = await reviewOfficeAgentProposal(
        db,
        actor,
        { action: 'describe', draft, subject: scoped },
        verify,
      );
      if (contract.status !== 'description')
        throw new Error('Expected the owned profile agent contract');
      expect(contract.fields).toEqual(description.fields);
      const probe = flowDefinition.parse({
        profileId,
        name: 'Test',
        profileName: 'Prüfprofil',
        start: 'manual',
        kind: 'automation',
        event: '',
        mapping: [],
        goals: ['O1'],
        instructions: 'Nur lesen',
      });
      expect(await profilePermits(db, actor, probe, undefined, true)).toBe(
        role !== 'Leser',
      );
      report({
        kind: 'agent',
        role,
        matrix: 'fields',
        fields: contract.fields,
        manualOnly: contract.manualOnly,
        roleBoundary: 'settingsOperatorAndOwnedProfile',
        flowReleaseGrant: role !== 'Leser',
      });
    }
    const foreign = randomUUID();
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: 'other-person',
        profileId: foreign,
        revision: 1,
        model,
      })
      .execute();
    await expect(
      reviewOfficeAgentProposal(
        db,
        actor,
        {
          action: 'describe',
          draft,
          subject: { ...subject, profileId: foreign },
        },
        verify,
      ),
    ).rejects.toMatchObject({ status: 403 });
    const foreignDraft = flowDefinition.parse({
      profileId: foreign,
      profileName: 'Fremd',
      name: 'Test',
      start: 'manual',
      kind: 'automation',
      event: '',
      mapping: [],
      goals: ['O1'],
      instructions: 'Nur lesen',
    });
    await expect(
      flowIdentity(q, actor.id, randomUUID(), foreignDraft),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    await db.destroy();
  }
});
