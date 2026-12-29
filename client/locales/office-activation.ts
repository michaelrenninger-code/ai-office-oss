const words = {
  context: ['Umfang der Bestätigung', 'Confirmation scope', '确认范围'],
  actor: ['Akteur', 'Actor', '执行人'],
  signedIn: ['Angemeldeter Benutzer', 'Signed-in user', '当前登录用户'],
  purpose: ['Zweck', 'Purpose', '目的'],
  purposeDetail: [
    'Manuellen Testbetrieb freigeben',
    'Enable manual test runs',
    '启用手动测试',
  ],
  sources: ['Quellenumfang', 'Source scope', '来源范围'],
  files: ['Dateiquelle', 'File source', '文件来源'],
  before: ['Vorher', 'Before', '之前'],
  after: ['Nachher', 'After', '之后'],
  sourceView: ['Quellenauswahl', 'Source selection', '来源选择'],
  filter: ['Quellenfilter', 'Source filter', '来源筛选'],
  stale: [
    'Der Prüfstand hat sich geändert. Prüfe die Fassung erneut.',
    'The reviewed evidence has changed. Check the version again.',
    '审核依据已变化，请重新检查此版本。',
  ],
  target: ['Ziel', 'Target', '目标'],
  outputs: [
    'Konfigurierte Ergebnisziele für Teststarts',
    'Configured outputs for test runs',
    '测试运行的配置输出',
  ],
  version: ['Version', 'Version', '版本'],
  sequence: ['Statusstand', 'State revision', '状态版本'],
  change: ['Änderung', 'Change', '变更'],
  changeDetail: [
    'Testbetrieb aus → für manuelle Tests aktiv',
    'Test mode off → manual test mode enabled',
    '关闭测试模式 → 启用手动测试',
  ],
  cost: [
    'Kostenobergrenze der Bestätigung',
    'Confirmation cost limit',
    '确认操作的费用上限',
  ],
  costDetail: [
    '0 · Lokale Statusänderung ohne Modell- oder Anbieteraufruf. Kosten späterer Tests sind hier nicht ausgewiesen.',
    '0 · Local state change with no model or provider call. Costs for later tests are not specified here.',
    '0 · 本地状态变更，不调用模型或服务商。此处未列出后续测试的费用。',
  ],
  validity: ['Gültigkeit', 'Validity', '有效期'],
  validityDetail: [
    'Einmalig für diese Fassung und diesen Statusstand bis zur Änderung des Prüfstands.',
    'Once for this version and state revision, until the reviewed evidence changes.',
    '仅适用于此次版本和状态，审核依据发生变化后即失效。',
  ],
  rollback: ['Rücknehmbarkeit', 'Reversibility', '可撤回性'],
  rollbackDetail: [
    'Neue Teststarts lassen sich pausieren. Bereits ausgeführte Tests ändern sich dadurch nicht.',
    'New test runs can be paused. Previously completed test runs keep their results.',
    '可以暂停新的测试运行，已完成的测试结果不会改变。',
  ],
  excluded: ['Ausschlüsse', 'Exclusions', '排除范围'],
  excludedDetail: [
    'Keine Postfachüberwachung, kein Versand und keine automatische Regelausführung. Jeder Teststart ist eine eigene Entscheidung.',
    'Mailbox monitoring, sending and automatic rule execution are excluded. Each test run requires its own decision.',
    '不监控邮箱、不发送消息，也不自动执行规则。每次测试运行需单独决定。',
  ],
  unspecified: [
    'In der Fassung nicht ausgewiesen.',
    'Not specified in this version.',
    '此版本未列明。',
  ],
  display: ['Anzeige', 'Display', '显示'],
  table: ['Tabellenänderung', 'Table change', '表格变更'],
  document: ['Dokument', 'Document', '文档'],
  communication: ['Kommunikation', 'Communication', '通信'],
  followUp: ['Nachverfolgung', 'Follow-up', '跟进'],
  handoff: ['Weitergabe', 'Handoff', '移交'],
} as const;

export function officeActivationText(language = 'de') {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
