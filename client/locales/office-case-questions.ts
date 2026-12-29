const words = {
  manualTrial: ['Manuelle Probe', 'Manual trial', '手动试用'],
  trialScope: [
    'Lokale Vorschau ohne KI. Keine Aufgabe, Speicherung oder Aktivierung.',
    'Local preview without AI. No task, save or activation.',
    '本地预览，不使用人工智能，不创建任务、不保存、不启用。',
  ],
  accountLabel: ['Konto', 'Account', '账户'],
  profileFiles: ['Profilablage', 'Profile storage', '档案存储'],
  linkedContact: ['Zugeordneter Kontakt', 'Linked contact', '关联联系人'],
  linkedRole: ['Rolle im Schreiben', 'Role in document', '文档中的角色'],
  moreCopies: [
    'Weitere Belege einbeziehen',
    'Include other documents',
    '包含其他凭证',
  ],
  resetTrial: ['Auswahl zurücksetzen', 'Reset selection', '重置选择'],
  'pr-index': ['Dokumentenindex', 'Document index', '文档索引'],
  'pr-record': ['Chronologie', 'Timeline', '时间线'],
  'pr-find': ['Nachschlagen', 'Look up', '查找'],
  trialResult: ['Ergebnis der Probe', 'Trial result', '试用结果'],
  narrowSelection: [
    'Auswahl prüfen und weniger Belege wählen.',
    'Review the selection and choose fewer documents.',
    '请检查并减少所选凭证。',
  ],
  reviewTask: ['Prüfaufgabe', 'Review task', '核实任务'],
  trialConflict: [
    'Angaben abgleichen. Keine bestätigte Frist.',
    'Check the evidence. No confirmed deadline.',
    '请核对凭证，截止日期尚未确认。',
  ],
  usage: ['Verwendet in …', 'Used in …', '使用位置…'],
  returnSource: ['Zurück zur Fundstelle', 'Back to citation', '返回引用处'],
  revision: ['Version', 'Version', '版本'],
  reviewSource: ['Beleg noch zu prüfen', 'Evidence needs review', '凭据待核实'],
  checkedCopy: [
    'Profilkopie geprüft. Angaben im Zusammenhang prüfen.',
    'Profile copy checked. Review the facts in context.',
    '档案副本已检查，请结合上下文核实内容。',
  ],
  manualSource: [
    'Manuelle Zuordnung ohne geprüfte Kopie',
    'Manual link without a checked copy',
    '手动关联，副本未经核实',
  ],
  suggested: ['Frage auswählen', 'Choose a question', '选择问题'],
  matchAddress: [
    'Nur Schreiben mit dieser ausdrücklich zugeordneten Adresse.',
    'Only letters explicitly linked to this address.',
    '仅包括明确关联到此地址的信件。',
  ],
  unavailable: [
    'Diese Akte ist nicht mehr verfügbar. Bitte eine andere Akte auswählen.',
    'This case is no longer available. Choose another case.',
    '此案卷已不可用，请选择其他案卷。',
  ],
  original: [
    'Profilkopie herunterladen',
    'Download profile copy',
    '下载档案副本',
  ],
  cancelOriginal: [
    'Abruf der Profilkopie abbrechen',
    'Cancel profile copy download',
    '取消下载档案副本',
  ],
  originalInterrupted: [
    'Der Abruf wurde unterbrochen. Versuche es mit derselben Profilkopie erneut.',
    'The download was interrupted. Try the same profile copy again.',
    '下载已中断。请重试下载同一个档案副本。',
  ],
  originalFailed: [
    'Kopie nicht verfügbar. Akte neu laden und Berechtigung prüfen.',
    'Copy unavailable. Reload the case and check access.',
    '副本不可用。请重新加载案卷并检查权限。',
  ],
  title: ['Frage zur Akte', 'Ask about this case', '询问此案卷'],
  scope: [
    'Nur freigegebene Belege dieser Akte. Die Angaben ersetzen keine Rechtsberatung.',
    'Only authorized evidence in this case. This is not legal advice.',
    '仅限本案卷中获准查看的凭证，不构成法律意见。',
  ],
  history: [
    'Was ist in diesem Vorgang passiert?',
    'What happened in this case?',
    '此案发生了什么？',
  ],
  open: [
    'Welche Dokumente und Fristen sind offen?',
    'Which documents and deadlines are outstanding?',
    '还有哪些文件和期限待处理？',
  ],
  documents: [
    'Welche Dokumente fehlen?',
    'Which documents are missing?',
    '缺少哪些文件？',
  ],
  deadlines: [
    'Welche Fristen sind offen?',
    'Which deadlines are open?',
    '还有哪些期限？',
  ],
  locate: [
    'Wo finde ich dieses Schreiben?',
    'Where can I find this letter?',
    '在哪里能找到这封信？',
  ],
  amounts: [
    'Welche Beträge und Währungen nennen die Belege?',
    'Which amounts and currencies do the documents state?',
    '凭证中列出了哪些金额和币种？',
  ],
  compare: [
    'Abweichende Beträge oder Währungen. Bitte die Belege einzeln prüfen.',
    'Amounts or currencies differ. Review each document.',
    '金额或币种不一致，请逐份核对凭证。',
  ],
  individual: [
    'Einzelangaben aus den Quellen. Zahlungen und Gutschriften sind separat aufgeführt.',
    'Source amounts are shown individually. Payments and credits are listed separately.',
    '各凭证的金额单独列出，付款与贷项分别显示。',
  ],
  noAmount: ['Kein belegter Betrag', 'No supported amount', '无凭证支持的金额'],
  invoices: [
    'Welche Rechnungen gehören zu dieser Mahnung?',
    'Which invoices relate to this reminder?',
    '哪些发票与此催款通知有关？',
  ],
  contact: [
    'Welche Korrespondenz liegt mit dieser Person vor?',
    'What correspondence is on file with this person?',
    '与此人有哪些通信记录？',
  ],
  mentioned: [
    'Welche Frist ist genannt?',
    'Which deadline is mentioned?',
    '提到了哪个期限？',
  ],
  participants: ['Wer war beteiligt?', 'Who was involved?', '有哪些参与者？'],
  writer: [
    'Was schrieb diese Person?',
    'What did this person write?',
    '此人写了什么？',
  ],
  changes: ['Was hat sich geändert?', 'What changed?', '有什么变化？'],
  fromDay: ['Vergleichen ab', 'Compare from', '比较起始日期'],
  before: ['Vorher', 'Before', '之前'],
  after: ['Ab dem gewählten Tag', 'From the selected day', '自所选日期起'],
  summary: [
    'Erfasste Hinweise zum Schreiben. Den Wortlaut findest du im Original.',
    'Recorded notes about the message. See the original for the exact wording.',
    '以下为信件记录摘要，原文请查看原件。',
  ],
  ask: ['Frage stellen', 'Ask', '提问'],
  clarify: [
    'Welche Akte oder welchen Zeitraum meinst du? Welche der angebotenen Fragen passt dazu?',
    'Which case or period do you mean? Choose a matching question.',
    '你指哪个案卷或时间段？请选择匹配的问题。',
  ],
  choose: ['Bitte auswählen', 'Please choose', '请选择'],
  document: ['Schreiben auswählen', 'Choose a document', '选择文件'],
  person: ['Kontakt auswählen', 'Choose a contact', '选择联系人'],
  noEvidence: [
    'Dazu finde ich keinen bestätigten Nachweis.',
    'There is no clear evidence for this in the current case.',
    '此案卷中没有明确的证据。',
  ],
  noList: [
    'Keine Anforderungsliste hinterlegt. Die Vollständigkeit lässt sich nicht prüfen.',
    'No checklist is on file. Completeness cannot be verified.',
    '没有文件清单，无法核实是否齐全。',
  ],
  complete: [
    'Alle aufgeführten Dokumentarten sind belegt.',
    'All listed document types have evidence.',
    '列出的文件类型均有凭证。',
  ],
  noDate: [
    'Keine offenen Fristen in den freigegebenen Angaben.',
    'No open deadlines in the authorized records.',
    '已授权的记录中没有未处理的期限。',
  ],
  requiredBy: ['Anforderung laut', 'Required according to', '要求来源'],
  answer: ['Antwort mit Fundstellen', 'Answer with sources', '含出处的回答'],
  source: ['Quelle', 'Source', '来源'],
  reference: [
    'Zuordnung laut Akte',
    'Reference recorded in the case',
    '案卷所记的关联',
  ],
} as const;
export function caseQuestionsText(language: string) {
  const index = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
