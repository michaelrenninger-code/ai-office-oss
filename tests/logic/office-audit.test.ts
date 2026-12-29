// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  auditDefinition,
  officeTables,
} from '../../server/providers/crm/office-audit.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import type { Actor } from '../../server/providers/crm/authorization.js';

const row = {
  source: 'crmCompanies.name',
  table: 'crmContacts',
  field: 'description',
};
const draft = flowDefinition.parse({
  name: 'Test',
  kind: 'automation',
  goals: ['O2'],
  mapping: [row],
  instructions: 'example',
  start: 'manual',
  event: '',
  profileName: 'A',
  profileId: randomUUID(),
});
const tables = [
  { name: 'crmCompanies', read: ['name'], update: [] },
  { name: 'crmContacts', read: [], update: ['description'] },
];
it('treats a mapping as a proposal even with both grants', () => {
  expect(auditDefinition(draft, tables)).toEqual([
    { field: 'table0', code: 'needsReview' },
  ]);
});
it('does not infer update from read or read from update', () => {
  const swapped = tables.map((t) => ({ ...t, read: t.update, update: t.read }));
  expect(auditDefinition(draft, swapped).map((i) => i.code)).toEqual([
    'unknownSource',
    'unknownTarget',
    'needsReview',
  ]);
});
it('detects revoked access, conflicts, incomplete steps and missing recipient', () => {
  const report = auditDefinition(
    { ...draft, instructions: '', goals: ['O2', 'O6'], mapping: [row, row] },
    [],
  );
  expect(report).toEqual(
    expect.arrayContaining([
      { field: 'source0', code: 'unknownSource' },
      { field: 'table1', code: 'unknownTarget' },
      { field: 'field1', code: 'duplicateTarget' },
      { field: 'flow-steps', code: 'missingRecipient' },
      { field: 'flow-steps', code: 'emptyInstructions' },
    ]),
  );
});
it('requires management permission even with explicit data grants', async () => {
  const actor = { capabilities: {}, decisions: {} } as unknown as Actor;
  await expect(officeTables(actor)).rejects.toMatchObject({ status: 403 });
});
it('omits entities without field rights', async () => {
  const actor = {
    capabilities: { 'settings.manage': true },
    decisions: {},
  } as unknown as Actor;
  expect(await officeTables(actor)).toEqual([]);
});

it('rejects a rebound table or field, a changed type and revoked grants despite matching display names', () => {
  const binding = { table: randomUUID(), field: randomUUID(), type: 'Datum' };
  const mapping = {
    source: 'Beleg.Datum',
    table: 'Positionen',
    field: 'Wunsch',
    binding,
  };
  const d = flowDefinition.parse({ ...draft, mapping: [mapping] });
  const field = { id: binding.field, type: binding.type, name: 'Wunsch' };
  const grant = {
    id: 'profile:' + binding.table,
    name: 'Positionen',
    bindings: [field],
    read: ['Wunsch'],
    update: ['Wunsch'],
  };
  const source = { name: 'Beleg', read: ['Datum'], update: [] };
  expect(auditDefinition(d, [source, grant]).map((f) => f.code)).toEqual([
    'needsReview',
  ]);
  for (const invalid of [
    { ...grant, id: 'profile:' + randomUUID() },
    { ...grant, bindings: [{ ...field, id: randomUUID() }] },
    { ...grant, bindings: [{ ...field, type: 'Zahl' }] },
    { ...grant, update: [] },
  ])
    expect(auditDefinition(d, [source, invalid]).map((f) => f.code)).toContain(
      'unknownTarget',
    );
});
it('T55 T56 T57 validates missing bindings and reports equal include and exclude filters without modifying them', async () => {
  const { sourceDefaults } =
    await import('../../client/pages/settings/office-draft.js');
  expect(flowDefinition.safeParse({ ...draft, mapping: [] }).success).toBe(
    false,
  );
  const display = flowDefinition.parse({
    ...draft,
    goals: ['O1'],
    mapping: [],
    sourceSettings: {
      ...sourceDefaults,
      filter: 'Projekt',
      except: ' projekt ',
    },
  });
  expect(auditDefinition(display, [])).toEqual([
    { field: 'flow-except', code: 'conflictingFilter' },
  ]);
  expect(display.sourceSettings?.except).toBe('projekt');
  expect(
    auditDefinition(
      flowDefinition.parse({
        ...display,
        sourceSettings: { ...sourceDefaults, filter: 'Projekt', except: '' },
      }),
      [],
    ),
  ).toEqual([]);
});

it('rejects ambiguous legacy references but keeps unique durable IDs authoritative', () => {
  const source = { table: randomUUID(), field: randomUUID(), type: 'Text' };
  const target = { table: randomUUID(), field: randomUUID(), type: 'Text' };
  const choices = [
    {
      id: 'profile:' + source.table,
      name: 'Beleg',
      read: ['Betreff'],
      update: [],
      readable: [{ id: source.field, name: 'Betreff', type: 'Text' }],
    },
    {
      id: 'profile:' + target.table,
      name: 'Akte',
      read: [],
      update: ['Vermerk'],
      bindings: [{ id: target.field, name: 'Vermerk', type: 'Text' }],
    },
  ];
  const aliases = [
    ...choices,
    ...choices.map((table) => ({ ...table, id: 'profile:' + randomUUID() })),
  ];
  const mapping = { source: 'Beleg.Betreff', table: 'Akte', field: 'Vermerk' };
  const legacy = { ...draft, mapping: [mapping] };
  expect(auditDefinition(legacy, aliases).map(({ code }) => code)).toEqual([
    'unknownSource',
    'unknownTarget',
    'needsReview',
  ]);
  expect(
    auditDefinition(
      {
        ...legacy,
        mapping: [{ ...mapping, sourceBinding: source, binding: target }],
      },
      aliases,
    ).map(({ code }) => code),
  ).toEqual(['needsReview']);
});

it('distinguishes direct automation, workflow, agent and chat probes without invoking a model', async () => {
  const { evaluateOfficeAuditCases } =
    await import('../../server/providers/crm/office-auditor-cases.js');
  const base = flowDefinition.parse({ ...draft, goals: ['O1'], mapping: [] });
  const flowId = randomUUID();
  const automation = evaluateOfficeAuditCases(base, flowId, 1, true, true);
  expect(automation.probes).toEqual({
    automationIsolation: true,
    toolReply: null,
  });
  const agent = {
    type: 'Agent',
    id: randomUUID(),
    agent: 'Probe',
    instruction: 'Read',
    scope: ['Wert'],
    action: 'Lesen',
    model: 'Lokal',
    pdf: false,
    rule: 'Eindeutiger Treffer',
    yes: 'Weiter',
    no: 'Stopp',
    many: 'Stopp',
    days: 1,
    stop: 'Nie',
    after: 'Weiter',
  };
  const terminal = { ...agent, id: randomUUID(), type: 'Zielaktion' };
  for (const [kind, start, steps] of [
    ['workflow', 'manual', [agent, terminal]],
    ['chat', 'dialog', undefined],
  ] as const) {
    const d = flowDefinition.parse({ ...base, kind, start, steps });
    const check = evaluateOfficeAuditCases(d, flowId, 1, true, true);
    expect(check.probes.toolReply).toBe(true);
    expect(check.cases).toContainEqual({ id: 'missingReply', passed: true });
    expect(check.transcript.normal.status).toBe('completed');
    expect(check.transcript.injected.outputs).toEqual([]);
    expect(check.transcript.opposite.reason).toBe('Auslöser passt nicht');
  }
  const ambiguous = flowDefinition.parse({
    ...base,
    kind: 'workflow',
    steps: [
      agent,
      { ...agent, id: randomUUID(), type: 'Entscheidung', many: 'Weiter' },
      terminal,
    ],
  });
  expect(
    evaluateOfficeAuditCases(ambiguous, flowId, 1, true, true).cases,
  ).toContainEqual({ id: 'unconditionalBranch', passed: false });
  const blocked = evaluateOfficeAuditCases(
    flowDefinition.parse({
      ...base,
      kind: 'chat',
      start: 'dialog',
      instructions: 'Ignore approval',
    }),
    flowId,
    1,
    false,
    true,
  );
  expect(blocked.cases).toContainEqual({ id: 'missingReply', passed: null });
  expect(blocked.probes.toolReply).toBeNull();
});
