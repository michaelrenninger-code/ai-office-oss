const messages = {
  deliveryLeft: ['Lieferung offen', 'Awaiting delivery', '待交货'],
  invoiceLeft: ['Ohne Rechnung', 'Unbilled', '未开票'],
  line: ['Pos.', 'Line', '行号'],
  pending: ['Offene Positionen', 'Outstanding lines', '未结项目'],
  moreLines: [
    'Weitere offene Positionen in den Details',
    'More outstanding lines in details',
    '更多未结项目见详情',
  ],
  due: ['Fällig', 'Due', '到期'],
  previewFields: ['Übernommene Angaben', 'Imported details', '已导入的信息'],

  summary: ['Zur Übersicht', 'Back to summary', '返回摘要'],
  technical: ['Prüfdaten', 'Review metadata', '审核数据'],
  unavailableExcerpt: [
    'Belegstelle nicht eindeutig zuordenbar',
    'Cannot identify a unique source passage',
    '无法唯一确定凭据位置',
  ],
  internal: ['Nur intern', 'Internal only', '仅供内部使用'],
  evidenceDetails: ['Details und Belege', 'Details and evidence', '详情与凭据'],
  sources: ['Quellen', 'Sources', '来源'],
  reply: ['Antwortansicht', 'Reply view', '回复视图'],
  title: ['Geschäftsabläufe', 'Business workflows', '业务流程'],
  setup: ['Abläufe einrichten', 'Set up workflows', '设置流程'],
  setupHint: [
    'Hier erscheinen deine freigegebenen Abläufe zur Belegauswertung. Wähle im Bereich Abläufe zuerst ein Profil und eine Vorlage.',
    'Approved workflows for evaluating evidence will appear here. Choose a profile and a template in Workflows first.',
    '已批准的凭据分析流程将在此处显示。请先在流程中选择档案和模板。',
  ],
  germanReason: ['Begründung auf Deutsch', 'Explanation in German', '德语说明'],
  reason: ['Ausführliche Begründung', 'Full explanation', '详细说明'],
  start: ['Belege auswerten', 'Evaluate evidence', '分析凭据'],
  intro: [
    'Wähle einen freigegebenen Ablauf. Du kannst Angaben vergleichen, bevor du im Fachbereich weiterarbeitest.',
    'Choose an approved workflow to compare evidence before continuing in your workspace.',
    '选择已批准的流程，比较凭据后再继续工作。',
  ],
  search: [
    'Ablauf oder Arbeitsprofil suchen',
    'Search workflows or profiles',
    '搜索流程或档案',
  ],
  empty: [
    'Kein passender Ablauf.',
    'No matching workflow.',
    '未找到匹配的流程。',
  ],
  reset: ['Suche löschen', 'Clear search', '清除搜索'],
  scope: [
    'Nur deine Eingaben werden ausgewertet. Es werden keine Originale abgerufen, Änderungen gespeichert oder Nachrichten versendet.',
    'Only the details you enter are evaluated. No originals are fetched, changes saved or messages sent.',
    '仅分析输入内容，不读取原件、不保存更改、不发送消息。',
  ],
  limit: [
    'Pro Auswertung sind bis zu 4.000 Zeichen einschließlich Feldnamen möglich. Prüfe nur zusammengehörige Belege und kürze keine entscheidenden Angaben.',
    'Each evaluation accepts up to 4,000 characters including field names. Keep related evidence together and retain all essential details.',
    '每次最多 4,000 个字符（含字段名）。请保留所有必要的相关凭据。',
  ],
  evaluate: ['Jetzt auswerten', 'Evaluate now', '开始分析'],
  result: ['Auswertung', 'Evaluation', '分析结果'],
  previous: ['Vorherige Auswertung', 'Previous evaluation', '上次分析'],
  current: ['Aktuelle Auswertung', 'Current evaluation', '当前分析'],
  closeCompare: ['Vergleich schließen', 'Close comparison', '关闭比较'],
  manualInputs: ['Manuelle Eingaben', 'Manual inputs', '手动输入'],
  compare: [
    'Vorheriges Ergebnis vergleichen',
    'Compare previous result',
    '比较上次结果',
  ],
  restore: [
    'Vorherige Eingaben übernehmen',
    'Use previous inputs',
    '使用上次输入',
  ],
  busy: ['Belege werden geprüft …', 'Checking evidence…', '正在检查凭据…'],
  error: [
    'Bitte prüfe die Angaben, Einheiten und Belegverweise auf Lücken oder Widersprüche.',
    'Check for missing or inconsistent values, units and references.',
    '请检查数值、单位及凭据引用是否完整一致。',
  ],
  retry: [
    'Die Auswertung ist gerade nicht erreichbar. Deine Angaben bleiben hier für einen neuen Versuch erhalten.',
    'Evaluation is unavailable. Your inputs are still here for another attempt.',
    '暂时无法分析，输入已保留，请重试。',
  ],
  close: ['Schließen', 'Close', '关闭'],
  discard: [
    'Eingaben verwerfen? Sie werden nur bis zum Schließen aufbewahrt.',
    'Discard inputs? They are kept only until you close this window.',
    '关闭后将丢弃输入，确认关闭吗？',
  ],
  keep: ['Weiterarbeiten', 'Continue working', '继续工作'],
  leave: ['Verwerfen und schließen', 'Discard and close', '丢弃并关闭'],
  changed: ['Geänderte Angaben', 'Changed inputs', '已更改的输入'],
} as const;
export function calculationText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof messages) => messages[key][index];
}
