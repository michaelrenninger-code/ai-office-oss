const de = {
  versions: 'Fachagentenfassungen',
  backToVersions: 'Zurück zu den Fassungen',
  unnamedVersion: 'Unbenannte Fassung',
  sourceComparison: 'Quellfassung vergleichen',
  sourceRevision: 'Gewählte Fassung',
  restoreDraft: 'Als neuen Entwurf übernehmen',
  restoreAgain: 'Quellfassung erneut bestätigen',
  restoreConflict:
    'Die Quellfassung wurde inzwischen geändert. Prüfe den aktuellen Stand. Deine Eingaben sind erhalten.',
  restoreMissing:
    'Die gewählte Quellfassung ist in diesem Fachprofil nicht mehr verfügbar.',
  restoredDraft:
    'Name, Aufgabe und Anweisung wurden als neuer Entwurf übernommen. Wähle das Modell neu. Rechte legst du nach dem Speichern separat fest.',
  restoreNameReserved:
    'Dieser Name ist durch einen Fachagenten oder Ablauf gebunden. Wähle einen neuen Namen.',
  emptyHistory: 'Keine früheren oder archivierten Fassungen vorhanden.',
  restoredNameSuffix: ' · Neuer Entwurf',
  usesTitle: 'Betroffene Abläufe',
  noUses: 'Keine betroffenen Fassungen in diesem Fachprofil.',
  impactNotice:
    'Betroffene Testfreigaben benötigen danach eine neue geprüfte Fassung.',
  impactChanged:
    'Die Liste der betroffenen Fassungen hat sich geändert. Prüfe sie erneut.',
  confirmChange: 'Änderung bestätigen',
  kinds: { automation: 'Automation', workflow: 'Workflow', chat: 'Fachchat' },
  states: {
    draft: 'Entwurf',
    active: 'Testfreigabe',
    paused: 'Pausiert',
    archived: 'Archiviert',
  },
  conflict: 'Der Fachagent wurde in einer anderen Sitzung geändert.',
  comparing: 'Fassungen vergleichen',
  current: 'Aktuell gespeichert',
  mine: 'Meine Eingabe',
  base: 'Beim Öffnen',
  missing: 'Kein gespeicherter Stand',
  archived: 'Archiviert',
  noFields:
    'Die Feldwerte sind gleich. Der gespeicherte Stand hat sich geändert.',
  rebase: 'Meine Änderungen auf aktuelle Fassung übertragen',
  rebaseArchive: 'Aktuelle Fassung zur Archivierung auswählen',
  saveAsNew: 'Als neuen Entwurf weiterbearbeiten',
  reviewed: 'Änderungen übernommen. Prüfe den Entwurf und speichere ihn.',
  archiveReviewed:
    'Aktuelle Fassung geladen. Bestätige die Archivierung erneut.',
  pending:
    'Die Speicherantwort fehlt. Wiederhole denselben Vorgang, um das Ergebnis zu prüfen.',
  retry: 'Denselben Vorgang wiederholen',
  pendingAfterReload:
    'Die ursprüngliche Eingabe ist nach dem Neuladen nicht verfügbar. Prüfe, ob sie gespeichert wurde.',
  checkOutcome: 'Speicherstand prüfen',
  noReceipt: 'Es liegt noch keine bestätigte Quittung für diesen Vorgang vor.',
  receiptFound:
    'Der ursprüngliche Vorgang ist bestätigt. Die aktuelle Fassung wurde geladen.',
  loading: 'Fachagenten werden geladen …',
  loadingFailed: 'Fachagenten konnten nicht geladen werden.',
  reload: 'Fachagenten erneut laden',
  failed:
    'Der Vorgang konnte nicht gespeichert werden. Deine Eingaben bleiben erhalten.',
  invalidName: 'Der Name ist bereits vergeben. Wähle einen anderen Namen.',
  archivedNotice: 'Fachagent archiviert.',
  archive: 'Archivieren',
  confirmArchive: 'Archivierung bestätigen',
  cancel: 'Abbrechen',
  savedNotice: 'Entwurf gespeichert',
  newerDraft:
    'Der vorherige Stand ist gespeichert. Neuere Eingaben sind noch im Entwurf.',
};

const en: typeof de = {
  versions: 'Agent versions',
  backToVersions: 'Back to versions',
  unnamedVersion: 'Unnamed version',
  sourceComparison: 'Compare source version',
  sourceRevision: 'Selected version',
  restoreDraft: 'Open as a new draft',
  restoreAgain: 'Confirm the source version again',
  restoreConflict:
    'The source changed in another session. Review the current version. Your edits are still here.',
  restoreMissing:
    'The selected source version is no longer available in this profile.',
  restoredDraft:
    'Name, task and instructions are in a new draft. Choose a model before saving. Set permissions separately after saving.',
  restoreNameReserved:
    'This name is reserved by an agent or a flow. Choose a new name.',
  emptyHistory: 'There are no earlier or archived versions.',
  restoredNameSuffix: ' · New draft',
  usesTitle: 'Affected flows',
  noUses: 'No affected versions in this profile.',
  impactNotice:
    'Affected test approvals will require a newly reviewed version.',
  impactChanged: 'The affected versions changed. Review the updated list.',
  confirmChange: 'Confirm change',
  kinds: { automation: 'Automation', workflow: 'Workflow', chat: 'Work chat' },
  states: {
    draft: 'Draft',
    active: 'Test approval',
    paused: 'Paused',
    archived: 'Archived',
  },
  conflict: 'This agent was changed in another session.',
  comparing: 'Compare versions',
  current: 'Currently saved',
  mine: 'My input',
  base: 'When opened',
  missing: 'No saved version',
  archived: 'Archived',
  noFields: 'The field values match. The saved version has changed.',
  rebase: 'Apply my changes to the current version',
  rebaseArchive: 'Select the current version for archiving',
  saveAsNew: 'Continue as a new draft',
  reviewed: 'Changes applied. Review and save the draft.',
  archiveReviewed: 'Current version loaded. Confirm archiving again.',
  pending:
    'The response is missing. Repeat the same operation to check its outcome.',
  retry: 'Repeat the same operation',
  pendingAfterReload:
    'The original input is unavailable after reloading. Check whether it was saved.',
  checkOutcome: 'Check save outcome',
  noReceipt: 'There is no confirmed receipt for this operation yet.',
  receiptFound:
    'The original operation was confirmed. The current version has been loaded.',
  loading: 'Loading agents …',
  loadingFailed: 'Agents could not be loaded.',
  reload: 'Reload agents',
  failed: 'The operation could not be saved. Your input is still here.',
  invalidName: 'This name is in use. Choose another name.',
  archivedNotice: 'Agent archived.',
  archive: 'Archive',
  confirmArchive: 'Confirm archiving',
  cancel: 'Cancel',
  savedNotice: 'Draft saved',
  newerDraft:
    'The previous version was saved. Newer changes are still in your draft.',
};

export function officeAgentEditorText(language: string) {
  return language.startsWith('de') ? de : en;
}
