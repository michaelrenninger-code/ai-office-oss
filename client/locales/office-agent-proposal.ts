export function agentProposalCopy(language: string) {
  const field = (name: string) => name;
  return language.startsWith('de')
    ? {
        title: 'Entwicklerdialog ohne Modell',
        request:
          'Eine Änderung je Zeile, zum Beispiel „Name = Auftragsprüfung“ oder „Modell = Lokal“. Mehrere Werte mit Komma trennen.',
        preview: 'Änderungen prüfen',
        apply: 'Ins Formular übernehmen',
        before: 'Vorher',
        after: 'Nachher',
        unavailable: 'Der Dialog ist derzeit nicht verfügbar.',
        failed:
          'Bitte Feldnamen, eindeutige Auswahl und Pflichtangaben im Formular prüfen.',
        changed:
          'Die Fassung hat sich geändert. Bitte vergleiche die Eingaben.',
        applied: 'Ins Formular übernommen. Bitte vor dem Speichern prüfen.',
        manual: 'Im Formular weiterarbeiten',
        field,
      }
    : {
        title: 'Developer dialog without a model',
        request:
          'Enter one change per line, for example “name = Order review” or “model = local”. Separate multiple values with commas.',
        preview: 'Review changes',
        apply: 'Apply to form',
        before: 'Before',
        after: 'After',
        unavailable: 'The dialog is currently unavailable.',
        failed: 'Check field names, unique choices and required form fields.',
        changed: 'The revision has changed. Compare the entries.',
        applied: 'Applied to the form. Review before saving.',
        manual: 'Continue in the form',
        field,
      };
}
