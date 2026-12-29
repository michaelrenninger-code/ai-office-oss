import { expect, it } from 'vitest';
import { fresh } from '../../client/pages/settings/office-draft.js';
import {
  assignAgents,
  processAdditions,
  processPlan,
} from '../../client/pages/settings/office-process-plan.js';
import { applyFlowChanges } from '../../server/providers/crm/office-flow-proposal.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { bindTrialBrief } from '../../server/providers/crm/office-b-trial-brief.js';
import {
  advanceOfficeGraph,
  type GraphCheckpoint,
} from '../../server/providers/crm/office-b7-graph.js';
import { storedGraph } from '../../server/providers/crm/office-steps.js';

const parse = (input: string) =>
  processPlan(input, 'workflow', 'Werkstatt', (de) => de);
const request = [
  'Lies die Auftragsnummer.',
  '• Arbeitsweise: Vergleiche zuerst den Auftrag und dann den Lieferschein.',
  'Kein Treffer: Formulierung: Entwirf eine Nachfrage.',
  'Ausgabehinweis: FEHLENDER_BELEG ohne Liefertermin.',
  'Ein Treffer: Abgleich: Prüfe die Seriennummer.',
  'Methode: SERIENABGLEICH mit dem Wartungsprotokoll.',
  'Mehrere Treffer: Recherche: Ermittle abweichende Nummern.',
  'Ausgabehinweis: MEHRDEUTIGE_NUMMERN einzeln aufführen.',
  'Formulierung: Erstelle eine Werkstattnotiz.',
].join('\n');
const slot = '123456789abc';
const skills = ['Extraktion', 'Abgleich', 'Formulierung', 'Recherche'] as const;
const inventory = {
  agents: [
    {
      id: 'tester',
      updatedAt: new Date(),
      slot,
      a: { Name: 'Prüfer', Anweisung: 'Nur prüfen.', Skills: skills.join(',') },
    },
  ],
  rows: [],
  providerKey: 'fixture',
};

function draft() {
  const rows = parse(request);
  if (typeof rows === 'string') throw Error(rows);
  const assigned = assignAgents(rows, [
    { id: 'agent:' + slot, label: 'Prüfer', skills: [...skills] },
  ]);
  const d = applyFlowChanges(
    flowDefinition.parse({
      ...fresh('workflow').definition,
      name: 'Werkstatt',
      profileName: 'Werkstatt',
      instructions: request,
    }),
    { addSteps: processAdditions(assigned, 'Sichtprüfung', 'workflow') },
  );
  return {
    ...d,
    steps: d.steps!.map((s) =>
      s.type === 'Agent' ? { ...s, agentSlot: slot } : s,
    ),
  };
}

it.each([
  [0, 'FEHLENDER_BELEG'],
  [1, 'SERIENABGLEICH'],
  [3, 'MEHRDEUTIGE_NUMMERN'],
] as const)(
  'B12-S selects only the local instruction for %i matches',
  async (matches, own) => {
    const definition = draft();
    const graph = storedGraph(definition.steps)!;
    let checkpoint: GraphCheckpoint | undefined;
    const packets: NonNullable<ReturnType<typeof bindTrialBrief>>[] = [];
    const result = await advanceOfficeGraph(
      {
        definition,
        graph,
        event: { type: 'start' },
        now: 0,
        identity: {
          ownerId: 'owner',
          profileId: 'profile',
          flowId: 'flow',
          revision: 1,
          eventId: 'run',
        },
        evidence: 'Werkstattauftrag 713.',
      },
      {
        async checkCurrent() {
          return true;
        },
        async load() {
          return checkpoint;
        },
        async save(_, sequence, next) {
          if ((checkpoint?.sequence ?? null) !== sequence) return false;
          checkpoint = next;
          return true;
        },
        brief: (s, source) => bindTrialBrief(definition, inventory, s, source),
        async review(packet) {
          packets.push(packet);
          return { stepId: packet.stepId, text: 'Auftrag 713.', matches };
        },
      },
    );
    expect(result.status).toBe('completed');
    expect(packets).toHaveLength(3);
    expect(packets[0].task).toContain('den Auftrag und dann den Lieferschein');
    expect(packets[0].goal).toContain('matches');
    expect(packets[1].goal).not.toContain('matches');
    expect(packets[1].task).toContain(own);
    expect(packets[1].source).toEqual({
      kind: 'Wert',
      content: 'Auftrag 713.',
    });
    for (const token of [
      'FEHLENDER_BELEG',
      'SERIENABGLEICH',
      'MEHRDEUTIGE_NUMMERN',
    ]) {
      expect(JSON.stringify(packets[0])).not.toContain(token);
      expect(JSON.stringify(packets[2])).not.toContain(token);
      if (token !== own)
        expect(JSON.stringify(packets[1])).not.toContain(token);
    }
    expect(packets[0].goal).not.toBe(packets[2].goal);
  },
);

it('B12-S retains method and output notes under ID-bound partial updates', () => {
  const d = draft();
  const first = d.steps[0];
  const next = applyFlowChanges(d, {
    steps: [
      {
        id: first.id,
        changes: { resultRules: { categories: [], fields: ['Nummer'] } },
      },
    ],
  });
  expect(next.steps?.map((s) => s.instruction)).toEqual(
    d.steps.map((s) => s.instruction),
  );
  const packet = bindTrialBrief(next, inventory, next.steps![0], {
    kind: 'Beleg',
    content: 'Auftrag 713.',
  });
  expect(packet?.contract?.fields).toEqual(['Nummer']);
  expect(packet?.task).toBe(first.instruction);
  expect(
    bindTrialBrief(next, inventory, first, {
      kind: 'Wert',
      content: 'Auftrag 713.',
    }),
  ).toBeUndefined();
});

it.each([
  'Arbeitsweise: Ohne Schritt.',
  'Lies den Beleg.\nAusgabehinweis:',
  'Lies den Beleg.\nWarte 2 Tage\nMethod: wrong step',
  'Lies den Beleg.\nOutput note: ' + 'x'.repeat(7980),
])('B12-S rejects unbound, empty or oversized notes', (input) => {
  expect(typeof parse(input)).toBe('string');
});
