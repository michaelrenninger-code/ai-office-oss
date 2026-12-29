const labels = {
  archiveField: ['Feld archivieren', 'Archive field', '归档字段'],
  restoreField: ['Feld reaktivieren', 'Reactivate field', '重新启用字段'],
  archiveTable: ['Tabelle archivieren', 'Archive table', '归档表'],
  restoreTable: ['Tabelle reaktivieren', 'Reactivate table', '重新启用表'],
  archiveDirectory: [
    'Archivierte Tabellen und Felder',
    'Archived tables and fields',
    '已归档的表与字段',
  ],
  archivedFields: ['Archivierte Felder', 'Archived fields', '已归档的字段'],
  searchArchive: ['Original auswählen', 'Select original', '选择原项'],
  noResults: [
    'Keine passenden Originale gefunden.',
    'No matching originals found.',
    '未找到匹配的原项。',
  ],
  reviewOriginal: ['Original prüfen', 'Review original', '核查原项'],
  reviewing: [
    'Auswirkungen werden geprüft …',
    'Checking the impact…',
    '正在检查影响…',
  ],
  retryPreview: ['Erneut prüfen', 'Review again', '重新核查'],
  retrySave: [
    'Speicherung erneut abfragen',
    'Check the save again',
    '重新查询保存状态',
  ],
  saving: ['Wird gespeichert …', 'Saving…', '正在保存…'],
  pending: [
    'Der Speicherstatus ist offen. Frage denselben Vorgang erneut ab.',
    'The save status is unknown. Check the same operation again.',
    '保存状态未知，请重新查询同一操作。',
  ],
  changeDenied: [
    'Deine aktuelle Rolle erlaubt diese Aktion nicht.',
    'Your current role does not allow this action.',
    '当前角色无权执行此操作。',
  ],
  unavailable: [
    'Die Prüfung war nicht erreichbar. Versuche es erneut.',
    'The check was unavailable. Try again.',
    '暂时无法检查，请重试。',
  ],
  conflict: [
    'Vorschau veraltet oder Aktion durch Abhängigkeiten gesperrt. Prüfe den aktuellen Stand.',
    'The review is stale or dependencies block the action. Check the current state.',
    '预览已过期或操作受依赖阻止，请核查当前状态。',
  ],
  relationshipTargetArchived: [
    'Reaktiviere zuerst die Zieltabelle dieser Beziehung.',
    'Reactivate the target table before restoring this relationship.',
    '请先重新启用此关联的目标表。',
  ],
  fieldNameUnavailable: [
    'Ein aktives Feld verwendet bereits den Namen oder Anzeigealias des Originals.',
    'An active field already uses the original name or display alias.',
    '已有启用字段使用原字段名称或显示别名。',
  ],
  activeTableFields: [
    'Archiviere zuerst die aktiven Felder dieser Tabelle.',
    'Archive this table’s active fields first.',
    '请先归档此表中仍启用的字段。',
  ],
  tableDependency: [
    'Eine Verknüpfung oder ein gespeicherter Ablauf verwendet diese Tabelle noch.',
    'A relationship or a saved flow still uses this table.',
    '此表仍被关联或已保存的流程使用。',
  ],
  mandatoryFieldWrite: [
    'Für dieses Pflichtfeld muss der ursprüngliche Schreibzugriff belegbar sein.',
    'This required field needs verified original write access.',
    '此必填字段需要可验证的原始写入权限。',
  ],
  mandatoryFieldValues: [
    'Mindestens einem Original fehlt ein Wert für dieses Pflichtfeld. Die Reaktivierung bleibt gesperrt.',
    'At least one original is missing a value for this required field. Reactivation is blocked.',
    '至少一条原始记录缺少此必填值，因此无法重新启用。',
  ],
  invalidRetainedFieldValues: [
    'Mindestens ein erhaltener Wert erfüllt die ursprünglichen Feldregeln nicht.',
    'At least one retained value fails the original field rules.',
    '至少一个保留值不符合原字段规则。',
  ],
  requiredField: ['Pflichtfeld', 'Required field', '必填字段'],
  archivedFieldCount: [
    'Sichtbare archivierte Felder',
    'Visible archived fields',
    '可见的已归档字段',
  ],
  restoreTableFields: [
    'Reaktiviere die archivierten Felder nach der Tabelle einzeln.',
    'Reactivate the archived fields individually after the table.',
    '重新启用表后，请逐个重新启用已归档的字段。',
  ],
  retainedValues: ['Erhaltene Werte', 'Values retained', '保留的值'],
  retainedRecords: ['Erhaltene Datensätze', 'Records retained', '保留的记录'],
  retainedArchive: [
    'Die Daten bleiben im Original gespeichert.',
    'The data remains stored in the original.',
    '数据仍保存在原项中。',
  ],
  readOnly: ['Schreibgeschützt', 'Read-only', '只读'],
  writable: ['Lesen und ändern', 'Read and edit', '可读写'],
  restoredAccess: [
    'Zugriff nach Reaktivierung',
    'Access after reactivation',
    '重新启用后的访问权限',
  ],
  cancel: ['Schließen', 'Close', '关闭'],
} as const;

export function officeTableLifecycleText(language?: string) {
  const index = language?.startsWith('zh')
    ? 2
    : language?.startsWith('en')
      ? 1
      : 0;
  return (key: keyof typeof labels) => labels[key][index];
}
