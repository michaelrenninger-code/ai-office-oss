const words = {
  open: [
    'Profilvorlagen einrichten',
    'Set up profile templates',
    '设置档案模板',
  ],
  module: ['Bereich', 'Module', '模块'],
  choose: ['Bitte wählen', 'Choose', '选择'],
  template: ['Vorlage', 'Template', '模板'],
  agent: ['Fachagent', 'Specialist agent', '专业智能体'],
  close: ['Schließen', 'Close', '关闭'],
  review: ['Entwurf prüfen', 'Review draft', '审核草稿'],
  save: ['Inaktiv speichern', 'Save inactive draft', '保存为未激活草稿'],
  retry: ['Speicherung erneut prüfen', 'Retry save', '重试保存'],
  pending: ['Bitte warten …', 'Working …', '处理中…'],
  unavailable: [
    'Vorlagen nicht verfügbar. Profil und Berechtigungen prüfen.',
    'Templates unavailable. Check the profile and permissions.',
    '模板不可用，请检查档案和权限。',
  ],
  missing: [
    'Bitte zuerst einen lesenden Fachagenten mit dieser Fähigkeit im Profil einrichten.',
    'Set up a profile agent with this skill and read access first.',
    '请先配置具有此技能和读取权限的档案智能体。',
  ],
  ready: [
    'Geprüft. Nur zur Anzeige im ausgewählten Profil. Keine automatische Ausführung.',
    'Reviewed. Display only in this profile. No automatic execution.',
    '已审核，仅在当前档案中显示，不自动执行。',
  ],
  saved: [
    'Entwurf gespeichert. Er bleibt ausgeschaltet.',
    'Draft saved and left inactive.',
    '草稿已保存，暂未启用。',
  ],
  exists: ['Schon vorhanden', 'Already present', '已存在'],
  failed: [
    'Prüfung nicht abgeschlossen. Auswahl und Zugriffsrechte erneut prüfen.',
    'Review incomplete. Check your selection and permissions.',
    '审核未完成，请检查选择和访问权限。',
  ],
  uncertain: [
    'Speicherung noch nicht bestätigt. Bitte erneut prüfen.',
    'Save not confirmed. Please retry.',
    '保存尚未确认，请重试。',
  ],
  chat: ['Fachchat', 'Specialist chat', '专业对话'],
  automation: ['Automatisierung', 'Automation', '自动化'],
  workflow: ['Workflow', 'Workflow', '工作流'],
} as const;
export function dailyText(language = 'de') {
  const column = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (k: keyof typeof words) => words[k][column];
}
