const words = {
  action: ['Aktionsvorschau', 'Action preview', '操作预览'],
  triggerOnly: ['Nur Auslöser prüfen', 'Check trigger only', '仅检查触发条件'],
  archive: ['Anhänge ablegen', 'Archive attachment', '归档附件'],
  order: ['Bestellung erfassen', 'Record order', '录入订单'],
  recognize: ['Aufgaben erkennen', 'Detect task', '识别任务'],
  forward: ['Weiterleiten', 'Forward', '转发'],
  reserve: ['Termin reservieren', 'Reserve time', '预约时间'],
  reply: ['Antworten', 'Reply', '回复'],
  readback: ['Synthetische Rücklese', 'Synthetic readback', '模拟回读'],
  matching: ['Passende Zielprobe', 'Matching target sample', '匹配的目标样本'],
  missing: ['Keine Rücklese', 'No readback', '无回读'],
  changedSource: [
    'Abweichende Quellrevision',
    'Different source revision',
    '来源版本不同',
  ],
  wrongTarget: ['Abweichendes Ziel', 'Different target', '目标不同'],
  verified: ['Rücklese bestätigt', 'Readback matched', '回读匹配'],
  targetAccess: [
    'Zielzugriff in der Probe',
    'Target access in the trial',
    '测试中的目标访问权限',
  ],
  allowed: ['Erlaubt', 'Allowed', '允许'],
  denied: ['Gesperrt', 'Denied', '拒绝'],
  availability: [
    'Verfügbarkeit im Testkalender',
    'Availability in the test calendar',
    '测试日历中的可用性',
  ],
  available: ['Frei', 'Available', '空闲'],
  busy: ['Belegt', 'Busy', '忙碌'],
  absent: ['Zuständige Person abwesend', 'Assignee absent', '负责人不在'],
  orderId: ['Testbestellung', 'Test order', '测试订单'],
  position: ['Testposition', 'Test line item', '测试行项目'],
  duration: ['Dauer in Minuten', 'Duration in minutes', '时长（分钟）'],
  date: ['Termin im Testkalender', 'Date in the test calendar', '测试日历日期'],
  time: ['Lokale Uhrzeit', 'Local time', '本地时间'],
  zone: ['IANA-Zeitzone', 'IANA time zone', 'IANA 时区'],
  objectId: [
    'Synthetische Objektkennung',
    'Synthetic object identifier',
    '模拟对象标识',
  ],
  version: ['Quellrevision', 'Source revision', '来源版本'],
  source: ['Gebundene Quelle', 'Bound source', '绑定来源'],
  sourceDetails: [
    'Quellkennung anzeigen',
    'Show source identifier',
    '显示来源标识符',
  ],
  target: ['Zieladapter der Probe', 'Trial target adapter', '测试目标适配器'],
  flow: ['Ablaufrevision', 'Workflow revision', '流程版本'],
  file: ['Dateiablage', 'File storage', '文件存储'],
  task: ['Aufgabenvorschlag', 'Task proposal', '任务建议'],
  mail: ['Postfachentwurf', 'Mailbox draft', '邮箱草稿'],
  calendar: ['Testkalender', 'Test calendar', '测试日历'],
  fileCopy: ['Kopie des Originals', 'Copy of the original', '原件副本'],
  orderEntry: [
    'Bestellposition zur Freigabe vorlegen',
    'Present the order line for approval',
    '提交订单行以供审批',
  ],
  taskProposal: ['Aufgabe vorschlagen', 'Suggest a task', '建议任务'],
  forwardDraft: [
    'Weiterleitungsentwurf · Versand separat beauftragen',
    'Forwarding draft · sending requires a separate request',
    '转发草稿 · 发送需要单独请求',
  ],
  tentativeSlot: [
    'Terminoption vormerken · ohne Einladung',
    'Tentative slot · no invitation',
    '暂定时段 · 不发送邀请',
  ],
  replyDraft: [
    'Antwortentwurf · Versand separat beauftragen',
    'Reply draft · sending requires a separate request',
    '回复草稿 · 发送需要单独请求',
  ],
  scope: [
    'Nur synthetische Rücklese. Echte Zielübergabe gesperrt.',
    'Synthetic readback only. Live handoff is blocked.',
    '仅模拟回读。真实交接已禁用。',
  ],
} as const;
export function actionPreviewText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words) => words[key][column];
}
