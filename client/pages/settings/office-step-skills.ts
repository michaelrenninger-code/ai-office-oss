import type { useOfficeDialogText } from './office-b-editor.js';
import type { FlowStep } from './office-draft.js';
import { officeSkills } from '../../../server/providers/crm/office-steps.js';
export type SkillGrants = ReadonlyMap<string, readonly string[]>;
export function profileSkills(
  profile: string,
  values: Record<string, Record<string, string | undefined>>,
  slots: ReadonlyMap<string, string>,
): SkillGrants {
  return new Map(
    [...slots.keys()].map((slot) => {
      const granted = values['office.r14.' + profile + '.1.0.' + slot]?.Skills;
      const items =
        typeof granted === 'string'
          ? granted.split(',').map((s) => s.trim())
          : [];
      return [slot, officeSkills.filter((k) => items.includes(k))];
    }),
  );
}
export function stepSkills(
  s: FlowStep,
  slots?: ReadonlyMap<string, string>,
  grants?: SkillGrants,
) {
  if (!slots || !grants) return;
  if (s.agentSlot) return grants.get(s.agentSlot) ?? [];
  const named = [...slots].filter(([, name]) => name === s.agent);
  if (named.length === 1) return grants.get(named[0][0]) ?? [];
  return [];
}
export function skillPrompts(officeText: ReturnType<typeof useOfficeDialogText>) {
  const examples: Record<(typeof officeSkills)[number], string> = {
    Extraktion: officeText(
      'Lies die geforderten Werte mit Fundstelle aus. Frage bei unleserlichen Angaben nach.',
      'Extract the requested values with citations. Ask about unreadable details.',
    ),
    Abgleich: officeText(
      'Vergleiche Soll und Ist. Nenne jede Abweichung mit Beleg. Frage bei unklarer Zuordnung nach. Liste alle ausgewerteten Quellen auf und kennzeichne fehlende Originale.',
      'Compare expected and actual values. Cite each difference and ask about ambiguous matches. List every source reviewed and flag missing originals.',
    ),
    Formulierung: officeText(
      'Formuliere einen kurzen Entwurf aus den belegten Angaben. Frage nach fehlenden Fakten.',
      'Draft a short response using verified details. Ask for missing facts.',
    ),
    Recherche: officeText(
      'Suche ausschließlich in freigegebenen Quellen. Nenne die Fundstellen und kennzeichne offene Fragen.',
      'Search approved sources only. Cite sources and flag open questions.',
    ),
  };
  return examples;
}
