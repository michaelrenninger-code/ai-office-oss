const copy = {
  event: ['Ereignis', 'Event', '事件'],
  launchEvents: [
    'Ereignisprobe öffnen',
    'Open event simulation',
    '打开事件模拟',
  ],
  eventMode: ['Nur Ereignisprobe', 'Event simulation only', '仅模拟事件'],
  configure: [
    'Konkrete Auslöserdaten hinterlegen',
    'Set up detailed trigger facts',
    '设置详细触发条件',
  ],
  remove: [
    'Konkrete Auslöserdaten entfernen',
    'Remove detailed trigger facts',
    '移除详细触发条件',
  ],
  scope: [
    'Manuelle Probe · nur synthetische Kennungen',
    'Manual trial · synthetic identifiers only',
    '手动测试 · 仅使用模拟标识',
  ],
  tenantId: [
    'Mandatskennung (synthetisch)',
    'Tenant identifier (synthetic)',
    '租户标识（模拟）',
  ],
  replyTenantId: [
    'Mandatskennung der Antwort (synthetisch)',
    'Reply tenant identifier (synthetic)',
    '回复租户标识（模拟）',
  ],
  sourceId: ['Quellkennung', 'Source identifier', '来源标识'],
  owner: [
    'Zuständige Person (Testkennung)',
    'Assignee (test identifier)',
    '负责人（测试标识）',
  ],
  date: ['Lokales Startdatum', 'Local start date', '本地开始日期'],
  zone: ['IANA-Zeitzone', 'IANA time zone', 'IANA 时区'],
  dst: [
    'Fehlende Uhrzeit bei Zeitumstellung',
    'Missing time during clock changes',
    '时钟变更中不存在的时间',
  ],
  skip: ['Auslassen', 'Skip', '跳过'],
  move: [
    'Auf erste gültige Minute verschieben',
    'Move to the first valid minute',
    '移至首个有效分钟',
  ],
  invalid: [
    'Quellkennung, Zuständigkeit, Datum und Zeitzone prüfen.',
    'Check the source, assignee, date and time zone.',
    '请检查来源、负责人、日期和时区。',
  ],
  triggerFilter: [
    'Die Ausnahme schließt alle Treffer aus.',
    'The exclusion rules out every match.',
    '排除规则过滤掉了所有匹配。',
  ],
  triggerSchedule: [
    'Startdatum, Uhrzeit und Wiederholung prüfen. Eigene Intervalle sind hier nicht verfügbar.',
    'Check the start date, time and repetition. Custom intervals are unavailable here.',
    '请检查开始日期、时间和重复规则。此处不支持自定义间隔。',
  ],
  triggerFile: [
    'Für Dateien muss die Dokumentquelle mit der Quellkennung übereinstimmen.',
    'The document source must match the source identifier.',
    '文档来源必须与来源标识一致。',
  ],
  triggerTransition: [
    'Vorher und nachher müssen verschieden sein.',
    'The before and after values must differ.',
    '变更前后的值必须不同。',
  ],
  triggerMail: [
    'E-Mail als Hauptquelle und mindestens einen Nachrichtenteil auswählen.',
    'Select email as the main source and include at least one message part.',
    '请选择邮件作为主要来源，并至少选择一个邮件部分。',
  ],
  triggerWait: [
    'Frist als ganze Zahl zwischen 1 und 3650 Tagen angeben.',
    'Enter a whole number between 1 and 3650 days for the deadline.',
    '请输入 1 至 3650 之间的整数天数作为期限。',
  ],
  triggerReplyCondition: [
    'Die Bedingung „Antwort erhalten“ schließt ausbleibende Antworten aus.',
    'The “Reply received” condition excludes missing replies.',
    '“已收到回复”条件会排除未回复的情况。',
  ],
  direction: [
    'Richtung der Testnachricht',
    'Test message direction',
    '测试邮件方向',
  ],
  incoming: ['Eingang', 'Incoming', '收到'],
  outgoing: ['Gesendet', 'Sent', '发出'],
  version: ['Dateiversion', 'File version', '文件版本'],
  previous: ['Vorgängerrevision', 'Previous revision', '先前修订版本'],
  revision: ['Neue Datensatzrevision', 'New record revision', '新记录修订版本'],
  instant: [
    'Prüfzeitpunkt mit UTC-Offset',
    'Test instant with UTC offset',
    '带 UTC 偏移的测试时间',
  ],
  threadId: ['Test-Konversation', 'Test conversation', '测试会话'],
  messageId: [
    'Kennung der gesendeten Nachricht',
    'Sent message identifier',
    '已发送邮件标识',
  ],
  sentAt: [
    'Gesendet am (ISO 8601)',
    'Sent at (ISO 8601)',
    '发送时间（ISO 8601）',
  ],
  observedAt: [
    'Geprüft am (ISO 8601)',
    'Checked at (ISO 8601)',
    '检查时间（ISO 8601）',
  ],
  addReply: ['Testantwort ergänzen', 'Add a test reply', '添加测试回复'],
  removeReply: ['Testantwort entfernen', 'Remove test reply', '移除测试回复'],
  replyKind: ['Art der Testantwort', 'Test reply type', '测试回复类型'],
  replyDirection: [
    'Richtung der Testantwort',
    'Test reply direction',
    '测试回复方向',
  ],
  answer: ['Fachliche Antwort', 'Substantive reply', '实际回复'],
  automatic: ['Automatische Antwort', 'Automatic reply', '自动回复'],
  replySource: [
    'Quellkennung der Antwort',
    'Reply source identifier',
    '回复来源标识',
  ],
  replyThread: [
    'Konversation der Antwort',
    'Reply conversation',
    '回复所属会话',
  ],
  inReplyTo: [
    'Antwort auf Nachrichtenkennung',
    'In reply to message identifier',
    '所回复的邮件标识',
  ],
  replyAt: [
    'Antwort eingegangen (ISO 8601)',
    'Reply received at (ISO 8601)',
    '收到回复的时间（ISO 8601）',
  ],
  dueAt: ['Berechnetes Fristende', 'Calculated deadline', '计算出的截止时间'],
  occurrence: [
    'Gewählter UTC-Zeitpunkt',
    'Selected UTC instant',
    '选定的 UTC 时间',
  ],
} as const;
export function triggerText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof copy) => copy[key][column];
}
