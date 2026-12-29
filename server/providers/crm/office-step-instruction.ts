import type { officeSkills } from './office-steps.js';

type Skill = (typeof officeSkills)[number];
const methods: Record<Skill, string> = {
  Extraktion:
    'Übernimm die angeforderten Werte quellgetreu. Kennzeichne fehlende Angaben.',
  Abgleich:
    'Vergleiche die im Auftrag genannten Merkmale. Trenne eindeutige Treffer von Abweichungen und unklaren Zuordnungen.',
  Formulierung:
    'Formuliere den verlangten Text aus den übergebenen Fakten. Lass unbelegte Aussagen offen.',
  Recherche:
    'Suche die angefragten Angaben innerhalb der übergebenen Eingabe und benenne die zugehörigen Fundstellen.',
};

// Only the selected step contributes free text (via TrialBrief.task).
// A flow description, including one copied from a template, can contain
// confidential instructions for several mutually exclusive branches.
export function compileOfficeStepInstruction(
  source: 'Beleg' | 'Wert',
  selectedSkills: Skill[] | undefined,
  countMatches: boolean,
) {
  return [
    source === 'Beleg'
      ? 'Bearbeite den Schrittauftrag anhand des übergebenen Belegs.'
      : 'Bearbeite den Schrittauftrag anhand des übergebenen Ergebnisses des Vorgängers.',
    ...(selectedSkills ?? []).map((skill) => methods[skill]),
    ...(countMatches
      ? [
          'Gib die belegbare Trefferzahl in der Schrittquittung als matches an. Lässt sie sich nicht bestimmen, lasse matches aus.',
        ]
      : []),
  ].join(' ');
}
