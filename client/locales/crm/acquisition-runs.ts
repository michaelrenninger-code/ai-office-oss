const words = {
  clock: [
    'Uhrzeit für Wiedervorlage (optional)',
    'Follow-up time (optional)',
    '跟进时间（可选）',
  ],
  newTask: ['Aufgabe anlegen', 'Create task', '创建任务'],
  newOpportunity: ['Verkaufschance anlegen', 'Create opportunity', '创建商机'],
  name: ['Bezeichnung', 'Name', '名称'],
  closing: ['Erwarteter Abschluss', 'Expected close', '预计成交日期'],
  due: ['Fällig am', 'Due date', '截止日期'],
  pick: ['Datum wählen', 'Select date', '选择日期'],
  demand: [
    'Belegter Bedarf aus dem Original (mindestens 5 Zeichen)',
    'Demand confirmed by the original (at least 5 characters)',
    '原文确认的需求（至少 5 个字符）',
  ],
  cancel: ['Abbrechen', 'Cancel', '取消'],
  mail: ['Zugeordnete E-Mails', 'Linked emails', '相关邮件'],
  facts: ['Recherchebelege', 'Research evidence', '研究证据'],
  created: ['Im CRM angelegt', 'Created in CRM', '已在 CRM 中创建'],

  open: ['Nur offene', 'Pending only', '仅待处理'],
  resume: [
    'Nächsten offenen Fall laden',
    'Load next pending case',
    '下一个待处理项目',
  ],
  company: ['Unternehmen öffnen', 'Open company', '查看企业'],
  run: ['Projektabläufe', 'Project runs', '项目流程'],
  list: ['Passende Einträge', 'Matching records', '匹配记录'],
  idle: [
    'Noch kein manueller Schritt aktiv. Lege ihn in der Projektverwaltung an.',
    'No manual step yet. Set one up in project settings.',
    '请在项目设置中添加手动步骤。',
  ],
  none: [
    'Keine passenden Einträge im Projekt.',
    'No matching project records.',
    '未找到匹配记录。',
  ],
  expired: [
    'Aktives Wissen fehlt oder ist abgelaufen.',
    'Active knowledge missing or expired.',
    '缺少有效知识。',
  ],
  review: ['Ergebnis prüfen', 'Review result', '查看结果'],
  next: ['Nächste', 'Next', '下一页'],
  prev: ['Zurück', 'Previous', '上一页'],
  evidence: ['Beleg und Grundlagen', 'Evidence and context', '证据和背景'],
  action: ['Nächster Schritt', 'Next step', '下一步'],
  questions: ['Offene Fragen', 'Open questions', '待解答的问题'],
  notice: [
    'Die Prüfung bleibt im Projekt. Sie versendet nichts und legt keine Aufgabe oder Chance an.',
    'This review stays in the project. It sends nothing and creates no task or opportunity.',
    '仅保存到项目内。不会发送消息或创建任务或商机。',
  ],
  save: ['Im Projekt dokumentieren', 'Save to project', '保存到项目'],
  saved: ['Dokumentiert', 'Recorded', '已记录'],
  error: [
    'Prüfung nicht verfügbar. Bitte Projekt und Berechtigung erneut prüfen.',
    'Review unavailable. Check project and access again.',
    '请检查项目和权限。',
  ],
  wait: ['Wird geprüft …', 'Checking …', '检查中…'],
  search: ['Suchen', 'Search', '搜索'],
  history: ['Ereignisse im Firmenverlauf', 'Company events', '公司事件'],
};
export function runText(language: string) {
  return (key: keyof typeof words) =>
    words[key][
      language.startsWith('zh') ? 2 : language.startsWith('en') ? 1 : 0
    ];
}
