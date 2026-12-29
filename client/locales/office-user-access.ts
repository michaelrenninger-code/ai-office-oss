const words = {
  open: ['Zuweisungen ansehen', 'View assignments', '查看权限分配'],
  title: ['Wirksame Zuweisungen', 'Effective assignments', '生效的权限分配'],
  recipient: ['Empfänger', 'Recipient', '接收人'],
  origin: ['Herkunft der Zuweisungen', 'Assignment sources', '权限分配来源'],
  direct: ['Direkt zugewiesen', 'Direct assignment', '直接分配'],
  team: ['Über Team', 'Via team', '通过团队继承'],
  inherited: ['Geerbt über', 'Inherited through', '继承来源'],
  everyone: [
    'Alle angemeldeten Nutzer',
    'All signed-in users',
    '所有已登录用户',
  ],
  default: ['Systemstandard', 'System default', '系统默认'],
  coverage: [
    'Konfigurierter Geltungsbereich',
    'Configured coverage',
    '已配置的适用范围',
  ],
  types: ['Ressourcentypen', 'Resource types', '资源类型'],
  resources: ['Einzelne Ressourcen', 'Individual resources', '单独资源'],
  unrestricted: [
    'Die Zuweisungen enthalten einen uneingeschränkten Berechtigungssatz.',
    'The assignments include an unrestricted permission set.',
    '分配中包含一个不受限制的权限集。',
  ],
  noCoverage: [
    'Keine Ressourcen in den Zuweisungen ausgewiesen.',
    'No resources listed in the assignments.',
    '分配中未列出任何资源。',
  ],
  limits: [
    'Hier siehst du die Zuweisungen und ihre Herkunft. Für einen konkreten Zugriff gelten zusätzlich die Regeln für Aktion, Datensatz, Feld und Arbeitskontext.',
    'This view shows the assignments and their sources. A specific access decision also depends on the action, record, field, and work context.',
    '此处显示权限分配及其来源。具体访问还须符合操作、记录、字段和工作场景的规则。',
  ],
  inspect: [
    'Einzelnen Zugriff prüfen',
    'Check a specific permission',
    '检查具体权限',
  ],
  empty: [
    'Keine wirksamen Zuweisungen.',
    'No effective assignments.',
    '没有生效的权限分配。',
  ],
  loading: [
    'Zuweisungen werden geladen.',
    'Loading assignments.',
    '正在加载权限分配。',
  ],
  error: [
    'Die Zuweisungen sind derzeit nicht verfügbar.',
    'Assignments are currently unavailable.',
    '目前无法查看权限分配。',
  ],
  retry: ['Erneut laden', 'Reload', '重新加载'],
  close: ['Schließen', 'Close', '关闭'],
} as const;

export function officeUserAccessText(locale: string | undefined) {
  const index = locale?.startsWith('de') ? 0 : locale?.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof words) => words[key][index];
}
