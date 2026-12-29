const words = {
  title: ['Ähnliche Felder prüfen', 'Review similar fields', '检查相似字段'],
  available: [
    'Passende vorhandene Felder',
    'Matching existing fields',
    '匹配的现有字段',
  ],
  compatible: [
    'Passende Felddefinition',
    'Compatible field definition',
    '字段定义兼容',
  ],
  different: [
    'Abweichende Felddefinition',
    'Different field definition',
    '字段定义不同',
  ],
  choose: ['Vorhandenes Feld wählen', 'Choose existing field', '选择现有字段'],
  use: ['Verwenden', 'Use existing field', '使用现有字段'],
  other: ['Anderer Zweck …', 'Different purpose…', '其他用途…'],
  purpose: [
    'Grund für das neue Feld',
    'Reason for the new field',
    '新增字段的原因',
  ],
  purposeHint: [
    'Beschreibe den eigenen Zweck in 3 bis 180 Zeichen.',
    'Describe the distinct purpose in 3 to 180 characters.',
    '请用 3 至 180 个字符说明不同用途。',
  ],
  cancel: ['Abbrechen', 'Cancel', '取消'],
  justifyDeadline: [
    'Eigene Frist begründen',
    'Suggest reasons for a separate deadline',
    '为单独的期限填写理由',
  ],
  justifyDeadlineHint: [
    'Ergänzt Vorschläge für offene Gründe. Prüfe und bearbeite sie einzeln vor der Strukturprüfung.',
    'Fills in missing reasons with suggestions. Review and edit each one before checking the structure.',
    '为缺少理由的字段填入建议。检查结构前，请逐一检查并编辑。',
  ],
  separate: [
    'Du kannst ein vorhandenes Feld in einem eigenen Einzelfeldentwurf verwenden.',
    'You can reuse an existing field in a separate single-field draft.',
    '可以在单独的单字段草稿中使用现有字段。',
  ],
  failed: [
    'Die Bezeichnung konnte nicht übernommen werden. Prüfe den aktuellen Feldstand.',
    'Could not apply the label. Review the current field state.',
    '无法应用该名称。请检查字段的当前状态。',
  ],
} as const;

export function officeFieldComparisonText(locale: string) {
  const index = locale.startsWith('de') ? 0 : locale.startsWith('zh') ? 2 : 1;
  return {
    label: (key: keyof typeof words) => words[key][index],
    deadlineReason: (deadline: string, field: string) =>
      [
        `Eigener Beleg für ${deadline} · ${field}`,
        `Separate evidence for ${deadline} · ${field}`,
        `${deadline}的独立凭证 · ${field}`,
      ][index],
    ask: (existing: string, proposal: string) =>
      [
        `${existing} gibt es bereits. Hier als ‚${proposal}‘ anzeigen?`,
        `${existing} already exists. Display it here as “${proposal}”?`,
        `“${existing}”已存在。是否在此处显示为“${proposal}”？`,
      ][index],
    review: (name: string) =>
      [
        `Vorhandene Felder für ‚${name}‘ prüfen`,
        `Review existing fields for “${name}”`,
        `检查与“${name}”相似的现有字段`,
      ][index],
  };
}
