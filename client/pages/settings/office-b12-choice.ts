import type { Kind } from './office-draft.js';

// Editable writing prompts. The proposal endpoint decides which fields and values are permitted.
export function officeReplyChoices(
  kind: Kind,
  officeText: (de: string, en: string) => string,
) {
  switch (kind) {
    case 'automation':
      return [
        {
          name: officeText('Belege zuordnen', 'Match receipts'),
          label: officeText('Beleg zuordnen', 'Match the receipt'),
          instruction: officeText(
            'Ordne jeden Beleg anhand seiner Referenz zu.',
            'Match each receipt using its reference.',
          ),
        },
        {
          name: officeText('Fehlende Angaben melden', 'Flag missing details'),
          label: officeText('Lücken anzeigen', 'Show missing details'),
          instruction: officeText(
            'Zeige die fehlenden Angaben für jeden Treffer an.',
            'Show the missing details for each match.',
          ),
        },
      ];
    case 'workflow':
      return [
        {
          name: officeText('Bestellungen prüfen', 'Check orders'),
          label: officeText('Positionen vergleichen', 'Compare line items'),
          instruction: officeText(
            'Vergleiche die Bestellpositionen mit dem Beleg und liste Abweichungen auf.',
            'Compare the order lines with the evidence and list discrepancies.',
          ),
        },
        {
          name: officeText('Ausnahmen klären', 'Resolve exceptions'),
          label: officeText('Bei Unklarheit fragen', 'Clarify ambiguity'),
          instruction: officeText(
            'Frage bei mehreren passenden Treffern, welcher gemeint ist.',
            'When several records match, ask which one to use.',
          ),
        },
      ];
    case 'chat':
      return [
        {
          name: officeText('Angebote erklären', 'Explain quotes'),
          label: officeText('Quellen zeigen', 'Cite sources'),
          instruction: officeText(
            'Beantworte Fragen mit einem Verweis auf die jeweilige Quelle.',
            'Answer questions with a reference to each source.',
          ),
        },
        {
          name: officeText('Unterlagen vergleichen', 'Compare documents'),
          label: officeText('Unterschiede erklären', 'Explain differences'),
          instruction: officeText(
            'Erkläre die Unterschiede zwischen den ausgewählten Unterlagen.',
            'Explain the differences between the selected documents.',
          ),
        },
      ];
  }
}
