const messages = {
  find: ['Originale suchen', 'Find originals', '查找原件'],
  loading: [
    'Originale werden gesucht …',
    'Looking for originals…',
    '正在查找原件…',
  ],
  scope: [
    'Die Angaben aus dem gewählten Original werden für diese Auswertung geprüft.',
    'Evidence from the selected original will be checked for this evaluation.',
    '将检查所选原件中的凭据以进行分析。',
  ],
  empty: [
    'Für diesen Ablauf sind hier keine passenden Originale verfügbar. Du kannst die Angaben manuell eingeben.',
    'No matching originals are available here for this workflow. You can enter the details manually.',
    '此处没有适用于该流程的原件。你可以手动输入详细信息。',
  ],
  retry: [
    'Die Originale sind gerade nicht erreichbar. Deine Angaben bleiben erhalten.',
    'The originals are currently unavailable. Your inputs are still here.',
    '目前无法访问原件。你的输入已保留。',
  ],
  originalChanged: ['Original geändert', 'Original changed', '原件已更改'],
  reselectHint: [
    'Wähle die aktuelle Fassung erneut aus.',
    'Select the current version again.',
    '请重新选择当前版本。',
  ],
  noCurrentOriginal: [
    'Für diesen Ablauf ist hier keine aktuelle Fassung verfügbar.',
    'No current version is available here for this workflow.',
    '此处没有可用于此流程的当前版本。',
  ],
  retrySearch: [
    'Originale erneut suchen',
    'Search for originals again',
    '重新查找原件',
  ],
  filterOriginals: ['Treffer durchsuchen', 'Search results', '搜索结果'],
  clearFilter: ['Suche leeren', 'Clear search', '清除搜索'],
  noFilteredOriginals: [
    'Keine Treffer für diese Suche.',
    'No originals match this search.',
    '没有符合搜索条件的原件。',
  ],
  filteredOriginals: [
    'Treffer: {count}',
    'Matches: {count}',
    '匹配数量：{count}',
  ],
  sameName: [
    'Gleichnamiger Treffer {number} von {count}',
    'Matching name {number} of {count}',
    '同名结果 {number} / {count}',
  ],
  untitledOriginal: ['Original ohne Titel', 'Untitled original', '无标题原件'],
  attachment: ['Mailanhang', 'Email attachment', '邮件附件'],
  originalId: ['Original-ID', 'Original ID', '原件编号'],
  choose: ['Original auswählen', 'Select an original', '选择原件'],
  change: ['Original wechseln', 'Change original', '更换原件'],
  keepOriginal: ['Auswahl behalten', 'Keep selection', '保留选择'],
  backToInput: ['Zurück zu den Angaben', 'Back to evidence', '返回凭据'],
  backToSearch: ['Zurück zur Suche', 'Back to search', '返回搜索'],
  manualInput: [
    'Angaben manuell eingeben',
    'Enter details manually',
    '手动输入详情',
  ],
  select: ['Übernehmen', 'Use original', '使用原件'],
  manual: ['Manuellen Entwurf öffnen', 'Open manual draft', '打开手动草稿'],
  edit: [
    'Angaben in Entwurf kopieren',
    'Copy details to draft',
    '复制详情至草稿',
  ],
  copyTitle: [
    'Angaben aus dem Original kopieren?',
    'Copy details from the original?',
    '复制原件详情？',
  ],
  copyHint: [
    'Die Angaben werden als manuelle Eingaben weiterbearbeitet. Der Originalbezug entfällt für diese Auswertung.',
    'The details will be editable as manual input. The original will no longer be linked to this evaluation.',
    '复制后可手动编辑详情，本次评估将取消与原件的关联。',
  ],
  replaceHint: [
    'Die kopierten Angaben ersetzen den bisherigen manuellen Entwurf. Der Originalbezug entfällt für diese Auswertung.',
    'The copied details will overwrite the current manual draft. The original will no longer be linked to this evaluation.',
    '复制的详情将替换当前手动草稿，本次评估将取消与原件的关联。',
  ],
  copyConfirm: ['Kopieren und bearbeiten', 'Copy and edit', '复制并编辑'],
  back: ['Zur Originalauswahl', 'Back to original selection', '返回原件选择'],
  missing: ['Fehlende Angaben', 'Missing details', '缺少的信息'],
  missingHint: [
    'Ergänze die offenen Angaben anhand der Belege, bevor du die Auswertung startest.',
    'Complete the missing details from the evidence before starting the evaluation.',
    '开始分析前，请依据凭据补充缺少的信息。',
  ],
  closeCompanyFlows: [
    'Firmenabläufe schließen',
    'Close company workflows',
    '关闭企业流程',
  ],
  companyFlows: [
    'Firmenabläufe anzeigen',
    'Show company workflows',
    '显示企业流程',
  ],
  replyView: ['Antwortansicht öffnen', 'Open reply view', '打开回复视图'],
  replyTitle: ['Antwortansicht', 'Reply view', '回复视图'],
  replyQuestion: [
    'Welche Kundenkondition ist für die Antwort freigegeben?',
    'Which customer terms are approved for the reply?',
    '回复可使用哪些已批准的客户条款？',
  ],
  replyNotice: [
    'Ein Entwurf benötigt einen freigegebenen Beleg zur Kundenkondition.',
    'A draft requires approved evidence of the customer terms.',
    '创建草稿需要已批准的客户条款凭据。',
  ],
  backPrice: [
    'Zur internen Prüfung',
    'Back to internal review',
    '返回内部审核',
  ],
  foreignOffer: [
    'Mindestens ein Angebot gehört zu einem anderen Auftrag. Wähle den passenden Originalbeleg.',
    'At least one offer belongs to a different order. Select the matching original.',
    '至少一份报价属于其他订单。请选择匹配的原件。',
  ],
  visitOpen: [
    'Terminwunsch prüfen',
    'Review requested visit',
    '检查拜访时间请求',
  ],
  visitClose: ['Terminprüfung schließen', 'Close visit review', '关闭拜访检查'],
  openCalendar: [
    'Kalendertermin öffnen',
    'Open calendar appointment',
    '打开日历预约',
  ],
  calendarExcerpt: [
    'Bestätigter Kalendereintrag',
    'Confirmed calendar entry',
    '已确认的日历记录',
  ],
  calendarTask: ['Aufgaben-ID', 'Task ID', '任务编号'],
  viewCertificate: [
    'Fundstelle ansehen',
    'View evidence location',
    '查看凭据出处',
  ],
  certificateExcerpt: [
    'Auszug aus der Zeugnisfassung',
    'Excerpt from the certificate version',
    '证书版本摘录',
  ],
  openDocumentExcerpt: [
    'Belegauszug öffnen',
    'Open evidence excerpt',
    '打开凭据摘录',
  ],
  documentExcerpt: [
    'Auszug aus dem Originalbeleg',
    'Excerpt from the original document',
    '原始凭据摘录',
  ],
  openMailExcerpt: ['Mailauszug öffnen', 'Open mail excerpt', '打开邮件摘录'],
  mailExcerpt: [
    'Auszug aus der Originalmail',
    'Excerpt from the original email',
    '原始邮件摘录',
  ],
  missingExcerpt: [
    'Für diese Fundstelle ist kein lesbarer Auszug verfügbar.',
    'A readable excerpt is unavailable for this reference.',
    '此出处无可阅读的摘录。',
  ],
  checkingReturn: [
    'Rückkehr wird geprüft …',
    'Checking access before returning…',
    '正在检查返回权限…',
  ],
  backCalculation: ['Zur Auswertung', 'Back to evaluation', '返回分析'],
  openRecord: ['CRM-Original öffnen', 'Open CRM original', '打开 CRM 原件'],
  backRecord: [
    'Zur ursprünglichen Fundstelle',
    'Back to the original record',
    '返回原始出处',
  ],
  details: ['Fassung und Fundstellen', 'Version and references', '版本和出处'],
  version: ['Fassung', 'Version', '版本'],
  references: ['Fundstellen', 'References', '出处'],
  mail: ['E-Mail', 'Email', '邮件'],
  crm: ['CRM', 'CRM', 'CRM'],
  calendar: ['Kalender', 'Calendar', '日历'],
  document: ['Dokument', 'Document', '文档'],
} as const;

export function officeOriginalText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof messages) => messages[key][index];
}
