const words = {
  copy: ['Profilkopie wählen', 'Choose a profile copy', '选择档案副本'],
  manual: [
    'Manuelle Angabe ohne automatischen Abgleich',
    'Manual entry without automated comparison',
    '手动输入，不自动核对',
  ],
  noCopies: [
    'Keine Kopien verfügbar. Bitte Profil und Anhangsrechte prüfen.',
    'No copies available. Check the profile and attachment permissions.',
    '没有可用的副本。请检查档案和附件权限。',
  ],
  copyChanged: [
    'Die Profilkopie fehlt oder hat eine neue Fassung. Beleg und Fundstelle erneut wählen.',
    'The profile copy is unavailable or has a new version. Select the document and its location again.',
    '档案副本不可用或已有新版本。请重新选择凭证及出处。',
  ],
  page: [
    'Als Fundstelle die Seiten- oder Abschnittsnummer eingeben. Nur eine einzelne eindeutige Fristzeile in PDF oder DOCX lässt sich automatisch abgleichen.',
    'Enter the page or section number as the location. Only a single unambiguous deadline line in PDF or DOCX can be matched automatically.',
    '请输入页码或章节号。只能自动核对 PDF 或 DOCX 中的单行明确期限。',
  ],
  amend: ['Zuordnung bearbeiten', 'Edit mapping', '编辑映射'],
  stale: [
    'Die Tabelle hat sich geändert. Bitte schließen und neu öffnen.',
    'Table changed. Close and reopen it.',
    '表格已更改。请关闭后重新打开。',
  ],
  review: [
    'Zuordnung prüfen. Danach „Struktur prüfen“ und „Übernehmen“ wählen.',
    'Review the mapping, then check the structure and apply.',
    '请检查映射，然后验证结构并应用。',
  ],
  binding: ['Aktenbezug', 'Case link', '案卷关联'],
  title: [
    'Frist mit Akte verbinden',
    'Link a deadline to a case',
    '关联期限和案卷',
  ],
  note: [
    'Ein vorhandenes Datum mit einem Beleg verbinden. Die zusätzlichen Felder sind nur für die Leitung sichtbar. Vor dem Speichern die Struktur prüfen.',
    'Link an existing date to evidence. Added fields are visible to management only. Check the structure before saving.',
    '将已有日期关联至凭证。新增字段仅对管理人员可见。保存前请检查结构。',
  ],
  prepare: [
    'Felder für die Akte vorbereiten',
    'Prepare case fields',
    '准备案卷字段',
  ],
  empty: [
    'Zuerst im Datumsfeld einen belegten Datensatzwert eintragen und die Sichtbarkeit für Leitung prüfen.',
    'First enter a documented date in the date field and check visibility for management.',
    '请先输入有凭证的日期，并检查管理人员的可见权限。',
  ],
  participantRole: ['Rolle in der Akte', 'Role in this case', '案卷中的角色'],
  correspondent: ['Kontaktadresse', 'Contact email', '联系邮箱'],
  required: ['Benötigte Dokumente', 'Required documents', '必需文件'],
  optionalHint: [
    'Zusatzangaben sind optional. Rolle nur mit Kontaktadresse eintragen. Dokumentarten mit | trennen.',
    'These additional details are optional. A role requires a contact email. Separate document types with |.',
    '附加信息均可选填。填写角色时需要联系邮箱。用 | 分隔文件类型。',
  ],
  subject: ['Akte', 'Case', '案卷'],
  purpose: ['Zweck', 'Purpose', '用途'],
  source: ['Beleg-ID', 'Document ID', '凭证编号'],
  section: ['Fundstelle', 'Location', '出处'],
  version: ['Fassung', 'Version', '版本'],
  day: ['Belegdatum', 'Evidence date', '凭证日期'],
  expires: ['Zugriff endet am', 'Access expires on', '访问到期日'],
  deadlineField: ['Fristfeld', 'Deadline field', '期限字段'],
  deadlineOrigin: ['Herkunft der Frist', 'Deadline source', '期限来源'],
  deadlineGap: ['Offene Prüfung', 'Evidence to check', '待核查的凭证'],
  deadlineZone: ['Zeitzone (IANA)', 'Time zone (IANA)', '时区（IANA）'],
  deadlineBasis: ['Grundlage der Frist', 'Basis for the deadline', '期限依据'],
  deadlineBlank: ['Keine Angabe', 'Unspecified', '未填写'],
  deadlineCourt: ['Gericht', 'Court', '法院'],
  deadlineAuthority: ['Behörde', 'Authority', '主管机关'],
  deadlineAgreement: ['Vereinbarung', 'Agreement', '协议'],
  deadlineLawyer: ['Anwalt', 'Lawyer', '律师'],
  deadlineOther: ['Sonstige Herkunft', 'Other source', '其他来源'],
  deadlineDelivery: [
    'Zustellung fehlt',
    'Proof of delivery missing',
    '缺少送达凭证',
  ],
  deadlineUncertain: [
    'Unsichere Lesung',
    'Uncertain reading',
    '内容识读不确定',
  ],
  deadlineAttachment: ['Anlage fehlt', 'Attachment missing', '缺少附件'],
  deadlineStatedDate: [
    'Datumsangabe im Beleg',
    'Date stated in the document',
    '凭证中注明的日期',
  ],
  deadlineUrgent: [
    'Dringend prüfen. Eine Endfrist ist noch nicht bestätigt.',
    'Review urgently. The final deadline has yet to be confirmed.',
    '请尽快核查，最终期限尚未确认。',
  ],
  deadlineState: ['Friststatus', 'Deadline status', '期限状态'],
  catalog: ['Katalog', 'Catalog', '目录'],
  destination: ['Ziel', 'Destination', '目标'],
  views: ['Ansichten', 'Views', '视图'],
  account: ['Quellbereich', 'Source scope', '来源范围'],
  revoked: ['Entzug', 'Revocation', '撤销'],
  type: ['Dokumentart', 'Document type', '文档类型'],
  invalid: [
    'Bitte alle Werte und das Ende des Zugriffs prüfen.',
    'Check all values and the expiry date.',
    '请检查所有值及访问到期日。',
  ],
} as const;
export type MappingKey = keyof typeof words;
export function caseMappingText(language: string) {
  return (key: MappingKey) =>
    words[key][
      language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1
    ];
}
