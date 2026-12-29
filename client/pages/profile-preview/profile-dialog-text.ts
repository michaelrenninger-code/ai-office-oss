const words = {
  sourceUse: [
    'Der Entwurf verknüpft nur die gewählten Einträge. Keine Kopie und kein Versand.',
    'The draft references only selected records. Nothing is copied or sent.',
    '草稿仅关联所选条目，不会复制或发送。',
  ],
  whichSource: [
    'Mehrere Einträge haben denselben Namen. Welchen meinst du? Wenn du unsicher bist, entscheide später.',
    'Several records share this name. Which one do you mean? If unsure, decide later.',
    '有多个同名条目。请选择目标，或稍后决定。',
  ],
  missingSource: [
    'Kein eindeutiger zugänglicher Treffer. Prüfe die Auswahl später im Editor.',
    'No accessible exact match. Check the options later in the editor.',
    '未找到可访问的精确匹配。请稍后在编辑器中检查。',
  ],
  manySources: [
    'Zu viele gleichnamige Einträge. Nutze später die Suche im Editor.',
    'Too many exact matches. Use the editor search later.',
    '同名条目过多。请稍后在编辑器中搜索。',
  ],
  teamSource: ['Teampostfach', 'Team mailbox', '团队邮箱'],
  reviewSource: [
    'Soll dieser Eintrag im Entwurf bleiben?',
    'Keep this record in the draft?',
    '要在草稿中保留此记录吗？',
  ],
  confirmSource: [
    'Soll das Teampostfach verknüpft werden? Wer sonst Zugriff hat, ist hier nicht geprüft.',
    'Link the team mailbox? Other people’s access has not been verified here.',
    '是否关联团队邮箱？尚未在此确认其他人的访问权限。',
  ],
  alsoCompany: ['Mit Firma', 'Includes company', '包含公司'],
  deferSource: [
    'Später entscheiden und ohne diese Quelle fortfahren',
    'Decide later and continue without this source',
    '稍后决定，暂不关联此来源',
  ],
  withoutSource: ['Zurückgestellt', 'Deferred', '已推迟'],

  startPlan: [
    'Entwurf Schritt für Schritt bearbeiten',
    'Edit draft step by step',
    '逐步编辑草稿',
  ],
  goalPlan: ['Ursprüngliches Ziel', 'Original goal', '原始目标'],
  overall: ['Gesamtentwurf', 'Full draft', '完整草稿'],
  multipartPlan: [
    'Teilvorschauen des Gesamtentwurfs',
    'Parts of the full draft',
    '完整草稿的分段预览',
  ],
  completeScope: ['Gesamtumfang', 'Total scope', '总范围'],
  firstPreview: ['Erste Teilvorschau', 'First preview part', '首个预览部分'],
  remainingScope: [
    'In der ersten Vorschau fehlend',
    'Fields beyond the first preview',
    '首个预览之外的字段',
  ],
  planFields: ['Felder', 'fields', '字段'],
  planField: ['Feld', 'field', '字段'],
  planPart: ['Teil', 'Part', '部分'],
  emptyPlanArea: [
    'Dieses Gebiet enthält keine Felder.',
    'This area has no fields.',
    '此区域没有字段。',
  ],
  invalidParts: [
    'Die Teilvorschauen passen nicht zum Gesamtentwurf. Korrigiere die Auswahl oder fordere einen neuen Entwurf an.',
    'The preview parts do not match the full draft. Change the choice or request a new draft.',
    '分段预览与完整草稿不一致。请更改选择或请求新的草稿。',
  ],
  missingPlanFields: [
    'Felder ohne gültige Teilvorschau',
    'Fields missing from valid preview parts',
    '缺少有效预览的字段',
  ],
  missingPlanAreas: [
    'Gebiete ohne gültige Teilvorschau',
    'Areas missing from valid preview parts',
    '缺少有效预览的区域',
  ],
  checkComplete: ['Gesamtentwurf prüfen', 'Review full draft', '审核完整草稿'],
  completeChecked: [
    'Gesamtentwurf geprüft',
    'Full draft reviewed',
    '完整草稿已审核',
  ],
  checkStep: [
    'Bereich prüfen und weiter',
    'Check section and continue',
    '检查此部分并继续',
  ],
  reviewOpen: ['Noch zu prüfen', 'Still to review', '尚待审核'],
  stepDesign: [
    'Prüfe Profilnamen, Beschreibung und Darstellung. Das Mandat bleibt für diesen Entwurf festgelegt.',
    'Review the name, description and design. This draft stays in the selected mandate.',
    '检查名称、说明与外观。本草稿的授权范围固定。',
  ],
  stepFields: [
    'Prüfe für jedes Feld den Typ und die Zuordnung zum Bereich. Änderungen an Beziehungen aktualisieren die Tabelle.',
    'Check each field type and its area. Editing relationships updates the table.',
    '检查字段类型和区域。更改关系会更新表格。',
  ],
  stepSources: [
    'Wähle bei Bedarf Postfächer und Aufgaben aus. Die Firmenauswahl bestimmt, welche Aufgaben verfügbar sind.',
    'Choose mailboxes and tasks if needed. Selected companies determine which tasks are available.',
    '按需选择邮箱与任务。所选公司会影响可用任务。',
  ],
  stepRelevance: [
    'Lege Firmen, Kontakte und Adressen fest. Änderungen an Firmen erfordern eine neue Prüfung der Aufgaben. Ausschlüsse haben Vorrang.',
    'Select companies, contacts and addresses. Company changes require another task review. Exclusions take precedence.',
    '选择公司、联系人和地址。更改公司后需再检查任务。排除项优先。',
  ],
  stepReview: [
    'Prüfe alle Bereiche vor dem Speichern. Der Entwurf bleibt inaktiv.',
    'Check every section before saving. The draft stays inactive.',
    '保存前请检查所有部分。草稿保持停用。',
  ],
  chooseArea: [
    'Jedes aktive Feld braucht genau einen aktiven Bereich. Prüfe die Beziehungen.',
    'Each active field needs exactly one active area. Check the relationships.',
    '每个启用的字段都需要唯一的启用区域。请检查关系。',
  ],
  noModel: [
    'Weitere Prüfungen erfolgen ohne Modellaufruf.',
    'Further checks run without another model call.',
    '后续检查无需调用模型。',
  ],
  Ganzzahl: ['Ganzzahl', 'Integer', '整数'],
  'E-Mail': ['E-Mail', 'Email', '电子邮件'],
  Betrag: ['Betrag', 'Amount', '金额'],
  Währung: ['Währung', 'Currency', '货币'],
  Beziehung: ['Beziehung', 'Relation', '关联'],
  Auswahlliste: ['Auswahlliste', 'Single select', '单选'],
  Mehrfachauswahl: ['Mehrfachauswahl', 'Multi-select', '多选'],
  columnOptions: ['Felddetails', 'Field details', '字段详情'],
  englishLabel: ['Englischer Name', 'English name', '英文名称'],
  defaultOption: ['Vorgabe', 'Default', '默认值'],
  originalUnit: ['Originaleinheit', 'Original unit', '原始单位'],
  displayUnit: ['Anzeigeeinheit', 'Display unit', '显示单位'],
  decimalPlaces: ['Nachkommastellen', 'decimal places', '小数位数'],
  columnChange: [
    'Nur passende Einstellungen werden übernommen.',
    'Only compatible settings carry over.',
    '仅保留兼容的设置。',
  ],
  Text: ['Text', 'Text', '文本'],
  Datum: ['Datum', 'Date', '日期'],
  Zahl: ['Zahl', 'Number', '数字'],
  Dezimalzahl: ['Dezimalzahl', 'Decimal', '小数'],
  'Ja/Nein': ['Ja/Nein', 'Yes/No', '是/否'],
  'Datum und Uhrzeit': ['Datum und Uhrzeit', 'Date and time', '日期和时间'],

  amendTitle: [
    'Bestehendes Profil ändern',
    'Edit existing profile',
    '修改现有档案',
  ],
  amendGoal: [
    'Änderungswunsch für dieses Profil',
    'Requested change to this profile',
    '此档案的修改要求',
  ],
  amendScope: [
    'Du kannst Name, Untertitel oder Bezeichnungen ändern. Nenne für einen Typ- oder Beziehungswechsel den Datenbereich, das Feld und das gewünschte Ziel.',
    'Change a name, subtitle or label. For a type or relationship change, include the table, field and intended target.',
    '可修改名称、副标题或标签。更改类型或关系时，请注明表、字段和目标。',
  ],
  amendSuggest: ['Änderung vorschlagen', 'Propose change', '提出修改'],
  amendConfirm: [
    'Änderung bestätigen und speichern',
    'Confirm and save change',
    '确认并保存更改',
  ],
  amendCorrect: ['Antwort korrigieren', 'Revise answer', '修改回答'],
  amendCancel: ['Abbrechen', 'Cancel', '取消'],
  amendConflict: [
    'Freigabe oder Profilversion geändert. Öffne das Profil erneut.',
    'Access or profile revision changed. Reopen the profile.',
    '权限或档案版本已更改。请重新打开档案。',
  ],
  amendRecordMapping: [
    'Zuordnung der Datensätze',
    'Record mapping',
    '记录映射',
  ],
  amendNewField: ['Neues Feld', 'New field', '新字段'],
  amendMixedNewFields: ['Neue Felder', 'New fields', '新字段'],
  amendMixedSettings: [
    'Geänderte Feldeinstellungen',
    'Changed field settings',
    '已更改的字段设置',
  ],
  amendMixedArchived: [
    'Felder zur Archivierung',
    'Fields to archive',
    '要归档的字段',
  ],
  amendMixedRestoredSettings: [
    'Feldeinstellungen zur Wiederherstellung',
    'Field settings to restore',
    '要恢复的字段设置',
  ],
  amendMixedEffect: [
    'Neue Felder und Feldeinstellungen werden gemeinsam gespeichert. Neue Felder sind zunächst schreibgeschützt. Bestehende Werte bleiben erhalten.',
    'New fields and settings are saved together. New fields start as read-only. Existing values are retained.',
    '新字段和设置将一并保存。新字段初始为只读，现有值会保留。',
  ],
  amendMixedUndoEffect: [
    'Die neuen Felder werden archiviert und die ausgewiesenen Einstellungen wiederhergestellt. Gespeicherte Werte bleiben in ihren Originaldatensätzen erhalten.',
    'The new fields are archived and the listed settings are restored. Stored values remain in their original records.',
    '新字段将归档，列出的设置将恢复。已保存的值将保留在原始记录中。',
  ],
  amendUndoFieldBatch: [
    'Letzte gemeinsame Feldanlage zurücknehmen',
    'Undo the last field batch',
    '撤销上次的批量字段添加',
  ],
  amendUndoFieldBatchEffect: [
    'Die Felder werden gemeinsam archiviert. Ihre gespeicherten Werte bleiben in den Originaldatensätzen erhalten.',
    'The fields will be archived together. Their stored values remain in the original records.',
    '这些字段将一起归档，其已保存的值将保留在原始记录中。',
  ],
  tableBacklinks: [
    'Rückverknüpfungen in bestehenden Tabellen',
    'Links from existing tables',
    '现有表中的回链',
  ],
  retainedLinkedValues: [
    'Erhaltene Beziehungswerte',
    'Relationship values retained',
    '保留的关联值',
  ],
  amendCreateTableLinksEffect: [
    'Die neue Tabelle, ihre Felder und die ausgewiesenen Rückverknüpfungen werden gemeinsam gespeichert.',
    'The new table, its fields and the listed links from existing tables are saved together.',
    '新表、字段和列出的回链将一并保存。',
  ],
  amendUndoTableLinksEffect: [
    'Die neue Tabelle und die gemeinsam angelegten Rückverknüpfungen werden archiviert. Die Originaldaten bleiben erhalten.',
    'The new table and the links created with it are archived. The original data is retained.',
    '新表及同时创建的回链将归档，原始数据会保留。',
  ],
  amendTableCreationEffect: [
    'Die neue Tabelle und ihre Felder werden gemeinsam gespeichert.',
    'The new table and its fields are saved together.',
    '新表及其字段将一并保存。',
  ],
  amendUndoTableCreation: [
    'Tabellenanlage zurücknehmen',
    'Undo table creation',
    '撤销建表',
  ],
  amendUndoTableCreationEffect: [
    'Die Tabelle und ihre Felder werden gemeinsam archiviert. Die Originaldatensätze bleiben erhalten.',
    'The table and its fields are archived together. The original records are retained.',
    '表和字段将一起归档，原始记录会保留。',
  ],
  amendNewFieldEffect: [
    'Das Feld ist zunächst schreibgeschützt. Bestehende Datensätze erhalten keinen Vorgabewert.',
    'The field starts as read-only. Existing records receive no default value.',
    '新字段初始为只读，现有记录不会收到默认值。',
  ],
  amendFieldOptionsEffect: [
    'Die Einstellungen gelten für die Anzeige und für neue Eingaben. Gespeicherte Werte bleiben erhalten.',
    'These settings apply to display and new entries. Saved values are preserved.',
    '这些设置适用于显示和新输入，已保存的值将保留。',
  ],
  amendRestoreFieldSettingsBatch: [
    'Letzte gemeinsame Feldeinstellungen zurücknehmen',
    'Undo the last field settings batch',
    '撤销上次的批量字段设置',
  ],
  amendFieldSettingsBatchEffect: [
    'Die ausgewiesenen Feldeinstellungen werden gemeinsam gespeichert.',
    'The listed field settings are saved together.',
    '列出的字段设置将一并保存。',
  ],
  amendRestoreFieldOptions: [
    'Vorherige Feldeinstellungen wiederherstellen',
    'Restore previous field settings',
    '恢复先前的字段设置',
  ],
  amendFieldAlias: ['Anzeigealias', 'Display alias', '显示别名'],
  archiveField: ['Feld archivieren', 'Archive field', '归档字段'],
  reactivateField: ['Feld reaktivieren', 'Reactivate field', '重新启用字段'],
  retainedFieldValues: ['Erhaltene Werte', 'Values retained', '保留的值'],
  fieldWritable: ['Lesen und schreiben', 'Read and write', '可读写'],
  fieldReadOnly: ['Schreibgeschützt', 'Read-only', '只读'],
  amendArchiveFieldEffect: [
    'Das Feld wird ausgeblendet. Gespeicherte Werte sind für die Reaktivierung verfügbar.',
    'The field is hidden. Saved values are available for reactivation.',
    '字段将隐藏，保存的值可在重新启用时使用。',
  ],
  amendReactivateFieldEffect: [
    'Das Feld wird mit seinen gespeicherten Werten wieder eingeblendet.',
    'The field and its saved values become visible again.',
    '字段及其已保存的值将重新显示。',
  ],
  archiveTable: ['Datenbereich archivieren', 'Archive data area', '归档数据区'],
  reactivateTable: [
    'Datenbereich reaktivieren',
    'Reactivate data area',
    '重新启用数据区',
  ],
  retainedTableRows: ['Erhaltene Datensätze', 'Records retained', '保留的记录'],
  archivedTableFields: [
    'Archivierte Felder',
    'Archived fields',
    '已归档的字段',
  ],
  amendTableLifecycleEffect: [
    'Die Felder werden einzeln reaktiviert. So lässt sich für jedes Feld prüfen, welche gespeicherten Werte und Rechte zurückkehren.',
    'Reactivate fields individually to review the saved values and permissions that each restores.',
    '请逐个重新启用字段，以检查各字段恢复的已保存值和权限。',
  ],
  amendRows: ['Betroffene Datensätze', 'Records affected', '受影响的记录'],
  amendSchemaEffect: [
    'Die Tabellenverwaltung bietet eine geprüfte Rücknahme für diese Strukturänderung.',
    'You can review and undo this schema change in table settings.',
    '可在表设置中检查并撤销此结构更改。',
  ],
  amendEffect: [
    'Quellen, Beziehungen, Tabellen und Aktivierungsstatus bleiben unverändert.',
    'Sources, relationships, tables and activation status remain unchanged.',
    '来源、关系、表和启用状态保持不变。',
  ],
  freeGoal: [
    'Was soll das neue Profil abbilden?',
    'What should the new profile cover?',
    '新档案应涵盖哪些内容？',
  ],
  consent: [
    'Nur deine Beschreibung wird an das freigegebene Modell übermittelt. Der Aufruf kann Kosten verursachen.',
    'Only your description goes to the approved model. Charges may apply.',
    '仅将描述发送给已授权的模型，可能产生费用。',
  ],
  develop: [
    'Profil mit KI entwerfen',
    'Design profile with AI',
    '用 AI 设计档案',
  ],
  developing: [
    'Entwurf wird geprüft …',
    'Checking the draft…',
    '正在检查草稿…',
  ],
  ownerFields: [
    'Leere Tabellen, nach Aktivierung nur für Eigentümer lesbar',
    'Empty tables, owner-only read access after activation',
    '空表，激活后仅所有者可读',
  ],
  savePlan: [
    'Geprüften Profilentwurf speichern',
    'Save reviewed profile draft',
    '保存已审核的档案草稿',
  ],
  inactive: [
    'Keine zusätzlichen Rechte oder Automatik. Der Entwurf bleibt inaktiv.',
    'No additional permissions or automation. The draft stays inactive.',
    '无额外权限或自动化。草稿保持停用。',
  ],
  laterPlan: [
    'Profilentwurf zurückstellen',
    'Defer profile plan',
    '稍后决定档案方案',
  ],
  unavailable: [
    'Kein gültiger Entwurf. Bitte prüfe Mandat, Modellfreigabe und Kostenrahmen oder passe den Wunsch an.',
    'No valid draft. Check the mandate, model access and budget or revise your goal.',
    '无有效草稿。请检查授权范围、模型权限和预算，或修改要求。',
  ],
  correctPlan: ['Auswahl ändern', 'Change choice', '更改选择'],

  details: ['Alle Einstellungen', 'All settings', '所有设置'],
  send: ['Senden', 'Send', '发送'],
  recommended: ['Empfohlen', 'Recommended', '推荐'],
  keep: ['Auswahl beibehalten', 'Keep selection', '保留选择'],
  unmatched: [
    'Wähle eine Antwort oder gib ihre Nummer ein.',
    'Choose an answer or enter its number.',
    '请选择回答或输入编号。',
  ],
  subtitle: [
    'Welche Kurzbeschreibung passt?',
    'What short description fits?',
    '请输入简介。',
  ],
  scope: [
    'Für welches Mandat gilt das Profil?',
    'Which mandate is this profile for?',
    '此档案适用哪个授权范围？',
  ],
  design: [
    'Welches Kartenmotiv passt?',
    'Which tile illustration fits?',
    '选择哪种卡片图案？',
  ],
  related: [
    'Welche Beziehung soll ergänzt werden?',
    'Which relationship should be added?',
    '要添加哪个关系？',
  ],
  accounts: [
    'Welches Postfach gehört dazu?',
    'Which mailbox should be included?',
    '应包含哪个邮箱？',
  ],
  tasks: [
    'Welche Aufgabe gehört dazu?',
    'Which task should be included?',
    '应包含哪项任务？',
  ],
  companies: [
    'Welche Firma ist relevant?',
    'Which company is relevant?',
    '哪家公司相关？',
  ],
  contacts: [
    'Welcher Kontakt ist relevant?',
    'Which contact is relevant?',
    '哪位联系人相关？',
  ],
  domains: [
    'Welche Domain soll berücksichtigt werden?',
    'Which domain should be included?',
    '应包含哪个域名？',
  ],
  excluded: [
    'Welche Adresse soll ausgeschlossen werden?',
    'Which address should be excluded?',
    '应排除哪个地址？',
  ],
  review: [
    'Welchen Schritt möchtest du prüfen?',
    'Which step would you like to review?',
    '想检查哪个步骤？',
  ],
  correction: ['Korrigieren', 'Revise', '修改'],
  sourceLabel: ['Ausgangsbezeichnung', 'Source label', '源标签'],

  reply: ['Eigene Antwort', 'Your answer', '自己的回答'],
  apply: ['Antwort übernehmen', 'Apply answer', '采纳回答'],
  substeps: ['Unterschritte', 'Step details', '子步骤'],
  done: ['Bestätigt', 'Confirmed', '已确认'],
  open: ['Offen', 'Open', '待处理'],
  same: [
    'Bezeichnung bereits vorhanden.',
    'This label already exists.',
    '该标签已存在。',
  ],
  newName: [
    'Bitte gib der Kopie einen neuen Namen.',
    'Give the copy a new name.',
    '请为副本输入新名称。',
  ],
  copy: [
    'Die Kopie übernimmt Gestaltung und gewählte Bezeichnungen. Wähle ihr Mandat neu.',
    'The copy uses the design and selected labels. Choose its mandate.',
    '副本保留设计和所选标签。请重新选择授权范围。',
  ],
  chooseName: [
    'Wie möchtest du das Profil nennen?',
    'What name should the profile use?',
    '你希望如何命名此档案？',
  ],
  chooseType: [
    'Welche Bezeichnung möchtest du eintragen?',
    'Which label should this use?',
    '你想添加哪个标签？',
  ],
  fieldKind: ['Art der Antwort', 'Answer type', '回答类型'],
  added: ['Übernommen', 'Applied', '已采纳'],
} as const;

export function profileDialogText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words) => words[key][column];
}
