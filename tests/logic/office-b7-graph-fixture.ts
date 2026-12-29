import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';
import type { OfficeGraph } from '../../server/providers/crm/office-b7-graph.js';

export function officeGraphFixture() {
  const id = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
  const ids = {
    first: id(10),
    decision: id(11),
    question: id(12),
    wait: id(13),
    zero: id(14),
    one: id(15),
    many: id(16),
    join: id(17),
    target: id(18),
  };
  const base = officeStepDefaults();
  const reader = (
    stepId: string,
    instruction: string,
    scope: 'Wert' | 'Beleg' = 'Wert',
  ) => ({
    ...base,
    id: stepId,
    type: 'Agent' as const,
    instruction,
    agent: 'Abgleich',
    agentSlot: '123456789abc',
    scope: [scope],
    action: 'Lesen' as const,
  });
  return {
    ids,
    definition: {
      kind: 'workflow',
      goals: ['O1'],
      steps: [
        reader(ids.first, 'Bestimme die Trefferzahl', 'Beleg'),
        {
          ...base,
          id: ids.decision,
          type: 'Entscheidung' as const,
          instruction: 'Wähle anhand der Trefferzahl',
          no: 'Weiter' as const,
          many: 'Weiter' as const,
          unknown: 'Rückfrage' as const,
        },
        {
          ...base,
          id: ids.question,
          type: 'Rückfrage' as const,
          instruction: 'Welches Feld muss geprüft werden?',
        },
        {
          ...base,
          id: ids.wait,
          type: 'Warten' as const,
          instruction: 'Warte auf fachliche Antwort',
        },
        reader(ids.zero, 'Kein Treffer'),
        reader(ids.one, 'Ein Treffer'),
        reader(ids.many, 'Mehrere Treffer'),
        reader(ids.join, 'Fasse das gewählte Ergebnis zusammen'),
        {
          ...base,
          id: ids.target,
          type: 'Zielaktion' as const,
          instruction: 'Ergebnis anzeigen',
        },
      ],
    },
    graph: {
      entry: ids.first,
      edges: [
        { from: ids.first, next: ids.decision },
        { from: ids.decision, yes: ids.one, no: ids.question, many: ids.wait },
        { from: ids.question, next: ids.zero },
        { from: ids.wait, next: ids.many, onSignal: ids.one },
        { from: ids.zero, next: ids.join },
        { from: ids.one, next: ids.join },
        { from: ids.many, next: ids.join },
        { from: ids.join, next: ids.target },
      ],
    } satisfies OfficeGraph,
  };
}
