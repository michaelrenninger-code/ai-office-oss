const words = {
  open: ['Neue Kontakte', 'New contacts', '新联系人'],
  back: ['Zurück zur Arbeit', 'Back to work', '返回工作区'],
  draft: ['Entwurf speichern', 'Save draft', '保存草稿'],
  activate: [
    'Kontaktart aktivieren',
    'Activate contact type',
    '启用联系人类型',
  ],
  inactive: [
    'Gespeichert, noch nicht aktiv',
    'Saved, not active yet',
    '已保存，尚未启用',
  ],
  pending: ['Noch nicht gespeichert', 'Not saved yet', '尚未保存'],
  clear: ['Entwurf verwerfen', 'Discard draft', '放弃草稿'],
  name: ['Name', 'Name', '姓名'],
  email: ['E-Mail-Adresse', 'Email address', '电子邮件地址'],
  type: ['Kontaktart', 'Contact type', '联系人类型'],
  pick: ['Bitte wählen', 'Choose a type', '请选择'],
  review: ['Kontakt prüfen', 'Review contact', '检查联系人'],
  confirm: ['Neue Personen speichern', 'Save new people', '保存新联系人'],
  reviewClearRows: [
    'Eindeutige Zeilen einzeln auswählen',
    'Select clear rows individually',
    '逐一选择无冲突的行',
  ],
  change: ['Eingaben korrigieren', 'Correct entries', '修改输入'],
  none: [
    'Zuerst eine Kontaktart aktivieren.',
    'Activate a contact type first.',
    '请先启用联系人类型。',
  ],
  new: ['Neu', 'New', '新增'],
  identical: ['Identisch', 'Identical', '相同'],
  unclear: ['Unklar', 'Unclear', '不明确'],
  error: ['Fehler', 'Error', '错误'],
  failed: [
    'Prüfung oder Speicherung fehlgeschlagen. Profilstand und Berechtigungen prüfen.',
    'Could not review or save. Check the profile revision and access.',
    '无法检查或保存。请检查版本与权限。',
  ],
  uncertain: [
    'Die Speicherbestätigung fehlt. Mit demselben Vorgang kannst du das Ergebnis abrufen.',
    'The save confirmation is missing. Retry the same operation to retrieve its result.',
    '未收到保存确认。请重试同一操作以获取结果。',
  ],
  retryResult: [
    'Speicherung erneut abfragen',
    'Check save result again',
    '重新查询保存结果',
  ],
  scope: [
    'Nur neue Personen in diesem Profil. Keine Firmen und kein Versand.',
    'Only new people in this profile. No companies or messages.',
    '仅在此档案中添加联系人。不创建公司或发送消息。',
  ],
  people: ['Gespeicherte Personen', 'Saved people', '已保存的联系人'],
  intent: ['Zur Zielauswahl', 'Back to goal selection', '返回目标选择'],
} as const;
export function privateText(language: string) {
  const locale = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof words) => words[key][locale];
}
