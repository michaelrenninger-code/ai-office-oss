const labels = {
  reviewPurpose: [
    'Wähle ein Arbeitsprofil, um seine Quellen, aktiven Abläufe und offenen Prüfungen zu sehen.',
    'Choose a work profile to review its sources, active flows and outstanding checks.',
    '选择工作档案以查看来源、已启用的流程和待核查项。',
  ],
  findFlow: ['Ablauf suchen', 'Find flow', '查找流程'],
  filters: ['Filter', 'Filters', '筛选'],
  flowVersions: ['Ablauffassungen', 'Flow versions', '流程版本'],
  priority: ['Priorität', 'Priority', '优先级'],
  allPriorities: ['Alle Prioritäten', 'All priorities', '所有优先级'],
  needsReview: ['Klärungsbedarf', 'Needs review', '需要核查'],
  noFlows: [
    'Für dieses Profil sind keine Abläufe sichtbar.',
    'No flows are visible for this profile.',
    '此档案没有可见的流程。',
  ],
  noMatchingFlows: [
    'Keine Abläufe für diese Filter.',
    'No flows match these filters.',
    '没有符合筛选条件的流程。',
  ],
  clearFilters: ['Filter zurücksetzen', 'Clear filters', '清除筛选条件'],
  openReview: ['Prüfung anzeigen', 'Show review', '显示审查'],
  retry: ['Erneut versuchen', 'Try again', '重试'],
  step: ['Schritt', 'Step', '步骤'],
  emptyList: ['Leere Liste', 'Empty list', '空列表'],
  missingStep: [
    'Zielschritt nicht verfügbar',
    'Destination step unavailable',
    '目标步骤不可用',
  ],
  compare: ['Abweichende Felder', 'Changed fields', '不同字段'],
  same: [
    'Die angezeigten Felder stimmen überein.',
    'The displayed fields match.',
    '显示的字段一致。',
  ],
  missingVersion: [
    'Die freigegebene Fassung fehlt im bestätigten Verlauf. Ein Feldvergleich ist nicht möglich.',
    'The approved revision is missing from the verified history. Fields cannot be compared.',
    '已确认的历史记录中缺少获批版本，无法比较字段。',
  ],
  savedValue: ['Gespeichert', 'Saved', '已保存'],
  approvedValue: ['Freigegeben', 'Approved', '已批准'],
  sameRevision: [
    'Gespeicherte und freigegebene Fassung sind identisch.',
    'The saved and approved revisions are identical.',
    '已保存和已批准的版本相同。',
  ],
  noApproval: [
    'Für diesen Ablauf ist keine Fassung freigegeben.',
    'No revision of this flow is approved.',
    '此流程没有已批准的版本。',
  ],
  comparisonNote: [
    'Die Reihenfolge zählt. Die Freigabe allein erlaubt keinen Start.',
    'Order matters. Approval alone does not permit a launch.',
    '顺序会影响比较。仅有批准并不意味着允许启动。',
  ],
  savedRevision: ['Gespeicherte Fassung', 'Saved revision', '已保存版本'],
  activeRevision: ['Freigegebene Fassung', 'Approved revision', '已批准版本'],
  inactive: ['Nicht freigegeben', 'Not approved', '未批准'],
  active: ['Aktiv', 'Active', '已生效'],
  blocked: ['Start gesperrt', 'Launch blocked', '禁止启动'],
  profileAccess: [
    'Profilrechte für Quellen oder Ziele fehlen',
    'Profile access to sources or destinations is missing',
    '缺少来源或目标的配置权限',
  ],
  sourceAccess: [
    'Mindestens eine Datenbindung ist ungültig oder nicht verfügbar',
    'At least one data binding is invalid or unavailable',
    '至少一个数据绑定无效或不可用',
  ],
  agentBinding: [
    'Fachagent, Modell oder Werkzeugbindung prüfen',
    'Check the specialist, model or tool binding',
    '请检查专业智能体、模型或工具绑定',
  ],
  knowledgeAccess: [
    'Wissenszugriff für diese Fassung ist nicht bestätigt',
    'Knowledge access is unverified for this revision',
    '本版本的知识访问未经验证',
  ],
  confirmation: [
    'Aktuelle Freigabe fehlt',
    'Current approval is missing',
    '缺少当前批准',
  ],
  allowed: [
    'Zugriff für die vorgesehenen Eingaben geprüft',
    'Access checked for the intended inputs',
    '已检查预期输入的访问权限',
  ],
  unverified: [
    'Zugriff für diesen Schritt nicht bestätigt',
    'Access unverified for this step',
    '此步骤的访问权限未经验证',
  ],
  mailTool: ['Postfach', 'Mailbox', '邮箱'],
  sources: [
    'Geprüfte Datenbindungen',
    'Checked data bindings',
    '已检查的数据绑定',
  ],
  review: ['Gespeicherte Prüfung', 'Saved review', '已保存的检查'],
  none: [
    'Kein Prüfbeleg für diese Fassung',
    'No review evidence for this revision',
    '此版本没有检查证据',
  ],
  previous: [
    'Gespeicherter Befund. Aktuelle Freigabe separat prüfen.',
    'Recorded result. Check current approval separately.',
    '已记录结果。请单独检查当前批准。',
  ],
  passed: ['Bestanden', 'Passed', '已通过'],
  failed: ['Fehlgeschlagen', 'Failed', '未通过'],
  skipped: ['Nicht anwendbar', 'Not applicable', '不适用'],
  notChecked: [
    'Live-Modell nicht geprüft',
    'Live model untested',
    '实际模型未经测试',
  ],
};

export function officeControlText(language?: string) {
  const index = language?.startsWith('en')
    ? 1
    : language?.startsWith('zh')
      ? 2
      : 0;
  return (key: keyof typeof labels) => labels[key][index];
}
