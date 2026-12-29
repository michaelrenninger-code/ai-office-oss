// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  fresh,
  outputDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import {
  editorRevision,
  refreshAgentBindings,
} from '../../server/providers/crm/office-editor-check.js';
import {
  officeAgentUsesByBinding,
  officeAgentUsesFor,
} from '../../server/providers/crm/office-editor-store-agent-impact.js';
import {
  flowDefinition,
  legacyAgentReviewRequired,
  retainAgentBindings,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import { flowChanges } from '../../server/providers/crm/office-flow-proposal.js';

vi.mock('@nocobase/app-client', () => ({ createUuid: () => randomUUID() }));

const originalSlot = '000000000001';
const replacementSlot = '000000000002';
const agent = {
  Name: 'Prüfung',
  Anweisung: 'Werte vergleichen',
  Modell: 'Kompakt',
  Aktionen: 'lesen, vorschlagen',
  Skills: 'Abgleich',
};
const base = fresh('workflow').definition;
const draft = {
  ...base,
  name: 'Wertprüfung',
  profileName: 'Testprofil',
  instructions: 'Werte prüfen',
  goals: ['O1'] as const,
  steps: [
    {
      ...step('Agent', 'Werte vergleichen', agent.Name),
      agentSlot: originalSlot,
    },
    step('Zielaktion', 'Ergebnis anzeigen'),
  ],
};

it('binds a saved revision to its slot through rename, archive and name reuse', async () => {
  const definition = flowDefinition.parse(draft);
  const rows = [
    {
      id: 'original',
      key: 'office.r14.' + definition.profileId + '.1.0.' + originalSlot,
      value: agent,
      updatedAt: '1',
    },
  ] as { id: string; key: string; value: unknown; updatedAt: string }[];
  const q = {
    selectFrom: () => q,
    select: () => q,
    where: () => q,
    orderBy: () => q,
    execute: async () => rows,
    executeTakeFirst: async () => undefined,
  };
  const db = { query: () => q } as never;
  const owner = { id: 'owner' } as never;
  const initial = await editorRevision(db, owner, definition, false);
  expect(initial.issue).toBe('');
  const saved = { ...definition, agentStamp: initial.stamp };
  rows[0] = {
    ...rows[0],
    updatedAt: '2',
    value: { ...agent, Name: 'Umbenannte Prüfung' },
  };
  rows.push({
    id: 'replacement',
    key: 'office.r14.' + definition.profileId + '.1.0.' + replacementSlot,
    value: { ...agent, Aktionen: '' },
    updatedAt: '2',
  });
  expect((await editorRevision(db, owner, definition, false)).issue).toBe('');
  expect((await editorRevision(db, owner, saved, true)).issue).toContain(
    'Agent geändert',
  );
  rows[1].value = agent;
  rows.push({
    id: 'archive',
    key: 'office.r14.' + definition.profileId + '.archive.1.0',
    value: { [originalSlot]: '1' },
    updatedAt: '3',
  });
  expect((await editorRevision(db, owner, definition, false)).issue).toContain(
    'Fachagent fehlt',
  );
});

it('accepts raw slots in saved definitions and rejects them in proposal patches', () => {
  expect(flowDefinition.parse(draft).steps?.[0]?.agentSlot).toBe(originalSlot);
  expect(flowChanges.safeParse({ agentSlot: originalSlot }).success).toBe(
    false,
  );
  expect(
    flowChanges.safeParse({
      steps: [{ id: draft.steps[0]!.id, changes: { agentSlot: originalSlot } }],
    }).success,
  ).toBe(false);
});

it('retains existing slots across a legacy round trip and mirrors the first agent step', () => {
  const prior = flowDefinition.parse(draft);
  const [first, finish] = prior.steps!;
  const second = {
    ...first,
    id: randomUUID(),
    agent: 'Zweite Prüfung',
    agentSlot: replacementSlot,
  };
  const existing = { ...prior, steps: [first, second, finish] };
  const reordered = {
    ...existing,
    steps: [
      { ...second, agentSlot: undefined },
      { ...first, agentSlot: undefined },
      finish,
    ],
  };
  const retained = retainAgentBindings(reordered, existing);
  expect(retained).toMatchObject({
    agent: second.agent,
    agentSlot: replacementSlot,
    steps: [second, first, finish],
  });
  const tampered = {
    ...existing,
    steps: [{ ...first, agentSlot: replacementSlot }, second, finish],
  };
  expect(() => retainAgentBindings(tampered, existing)).toThrow();
  expect(() => retainAgentBindings(tampered, undefined)).toThrow();
  const selected = retainAgentBindings(
    tampered,
    existing,
    new Map([[first.id, replacementSlot]]),
  );
  expect(selected.agentSlot).toBe(replacementSlot);
  const removed = retainAgentBindings(
    { ...retained, steps: undefined },
    retained,
  );
  expect(removed.agent).toBeUndefined();
  expect(removed.agentSlot).toBeUndefined();
});

it('attributes a renamed flow dependency to its slot, including when a replacement keeps the old name', async () => {
  const definition = flowDefinition.parse(draft);
  const flowId = randomUUID();
  const q = {
    selectFrom: () => q,
    leftJoin: () => q,
    select: () => q,
    where: () => q,
    orderBy: () => q,
    execute: async () => [
      {
        flowId,
        revision: 1,
        definition,
        state: 'active',
        stateRevision: 1,
        sequence: 1,
        latestRevision: 1,
      },
    ],
  };
  const renamed = {
    slot: originalSlot,
    value: { ...agent, Name: 'Umbenannte Prüfung' },
  };
  const replacement = { slot: replacementSlot, value: agent };
  const uses = await officeAgentUsesByBinding(
    q as never,
    'owner',
    definition.profileId,
    [renamed, replacement],
  );
  expect(officeAgentUsesFor(uses, renamed)).toMatchObject([
    { flowId, state: 'active' },
  ]);
  expect(officeAgentUsesFor(uses, replacement)).toEqual([]);
});

it('requires explicit selection when an unchanged legacy name now resolves to a different agent', async () => {
  const definition = flowDefinition.parse({
    ...draft,
    steps: draft.steps.map((row) => ({ ...row, agentSlot: undefined })),
  });
  const prefix = 'office.r14.' + definition.profileId + '.1.0.';
  const rows = [
    { id: 'legacy', key: prefix + originalSlot, value: agent, updatedAt: '1' },
  ];
  const q = {
    selectFrom: () => q,
    select: () => q,
    where: () => q,
    orderBy: () => q,
    execute: async () => rows,
    executeTakeFirst: async () => undefined,
  };
  const db = { query: () => q } as never;
  const owner = { id: 'owner' } as never;
  const initial = await editorRevision(db, owner, definition, false);
  const prior = { ...definition, agentStamp: initial.stamp };
  expect(await legacyAgentReviewRequired(db, owner, definition, prior)).toBe(
    false,
  );

  rows[0] = {
    id: 'replacement',
    key: prefix + replacementSlot,
    value: agent,
    updatedAt: '2',
  };
  expect(await legacyAgentReviewRequired(db, owner, definition, prior)).toBe(
    true,
  );
  const unbound = await refreshAgentBindings(db, owner, definition, false);
  expect(unbound.steps?.[0]?.agentSlot).toBeUndefined();

  const explicit = flowDefinition.parse({
    ...definition,
    steps: [
      { ...definition.steps![0], agentSlot: replacementSlot },
      definition.steps![1],
    ],
  });
  expect(await legacyAgentReviewRequired(db, owner, explicit, prior)).toBe(
    false,
  );
});

it('persists the selected slot with its legacy mirror in an inactive revision', async () => {
  const definition = flowDefinition.parse(draft);
  const flowId = randomUUID();
  const writes: unknown[] = [];
  const bindings = {
    select: () => bindings,
    where: () => bindings,
    execute: async () => [],
  };
  const query = {
    selectFrom: (table: string) =>
      table === 'officeProfileBindings' ? bindings : query,
    select: () => query,
    where: () => query,
    orderBy: () => query,
    execute: async () => [
      {
        id: 'existing-agent',
        key: 'office.r14.' + definition.profileId + '.1.0.' + originalSlot,
        value: agent,
        updatedAt: '1',
      },
    ],
    executeTakeFirst: async () => undefined,
    insertInto: (table: string) => ({
      values: (value: unknown) => ({
        async execute() {
          if (table === 'officeFlowVersions') writes.push(value);
        },
      }),
    }),
  };
  const db = {
    transaction: (run: (transaction: { query: typeof query }) => unknown) =>
      run({ query }),
  } as never;
  const owner = {
    id: 'owner',
    capabilities: { 'settings.manage': true },
  } as never;
  for (const changed of [
    { agentSlot: replacementSlot },
    { agent: 'Ungültige Bezeichnung' },
  ]) {
    const unverified = flowDefinition.parse({
      ...draft,
      steps: [{ ...draft.steps[0], ...changed }, draft.steps[1]],
    });
    await expect(
      saveOfficeFlow(db, owner, {
        flowId,
        expectedRevision: 0,
        definition: unverified,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
  }
  expect(writes).toHaveLength(0);
  const saved = await saveOfficeFlow(
    db,
    owner,
    { flowId, expectedRevision: 0, definition },
    undefined,
    undefined,
    {
      agentSelections: new Map([[definition.steps![0].id, originalSlot]]),
      beforeSave: async () => {},
      beforeReplay: async () => {},
    },
  );
  expect(saved).toMatchObject({
    flowId,
    revision: 1,
    definition: {
      agent: agent.Name,
      agentSlot: originalSlot,
      agentStamp: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
  });
  const [stored] = writes as { definition: string }[];
  expect(JSON.parse(stored.definition)).toMatchObject({
    agentSlot: originalSlot,
    steps: [{ agentSlot: originalSlot }, { type: 'Zielaktion' }],
  });
  expect(saved).not.toHaveProperty('active');
});

it('O6 preserves the reviewed recipient slot across rename and blocks an archived slot with a same-name replacement', async () => {
  const definition = flowDefinition.parse({
    ...fresh('chat').definition,
    name: 'Belegübergabe',
    profileName: 'Testprofil',
    instructions: 'Beleg prüfen',
    goals: ['O6'],
    outputSettings: {
      ...outputDefaults,
      transfer: agent.Name,
      transferSlot: originalSlot,
    },
  });
  const prefix = 'office.r14.' + definition.profileId + '.';
  const rows = [
    {
      id: 'target',
      key: prefix + '1.0.' + originalSlot,
      value: agent,
      updatedAt: '1',
    },
  ] as { id: string; key: string; value: unknown; updatedAt: string }[];
  const q = {
    selectFrom: () => q,
    select: () => q,
    where: () => q,
    orderBy: () => q,
    execute: async () => rows,
    executeTakeFirst: async () => undefined,
  };
  const db = { query: () => q } as never;
  const owner = { id: 'owner' } as never;
  const initial = await editorRevision(db, owner, definition, false, true);
  expect(initial.issue).toBe('');
  const saved = { ...definition, agentStamp: initial.stamp };
  rows[0] = {
    ...rows[0],
    value: { ...agent, Name: 'Umbenannte Prüfung' },
    updatedAt: '2',
  };
  rows.push({
    id: 'replacement',
    key: prefix + '1.0.' + replacementSlot,
    value: agent,
    updatedAt: '2',
  });
  expect((await editorRevision(db, owner, saved, true, true)).issue).toContain(
    'Agent geändert',
  );
  expect(
    (await refreshAgentBindings(db, owner, saved)).outputSettings,
  ).toMatchObject({
    transfer: 'Umbenannte Prüfung',
    transferSlot: originalSlot,
  });
  expect(saved.outputSettings?.transfer).toBe(agent.Name);
  rows.push({
    id: 'archive',
    key: prefix + 'archive.1.0',
    value: { [originalSlot]: '1' },
    updatedAt: '3',
  });
  expect((await editorRevision(db, owner, saved, true, true)).issue).toContain(
    'Fachagent fehlt',
  );
});
