const lines = {
  resume: ['Auswahl wieder aufnehmen', 'Resume choices', '恢复选择'],
  matched: [
    'Deine Auswahl ist bereits gespeichert.',
    'Your choices are already saved.',
    '你的选择已保存。',
  ],
  changed: [
    'Der Stand hat sich geändert. Prüfe die aktuelle Auswahl.',
    'The plan has changed. Check the current choices.',
    '方案已更改。请核对当前选择。',
  ],
  editing: [
    'Ungespeicherte Auswahl. Die Zähler zeigen den gespeicherten Stand.',
    'Unsaved choices. Counts reflect the saved version.',
    '选择未保存。计数显示已保存的状态。',
  ],
  cancel: ['Auswahl verwerfen', 'Discard changes', '放弃更改'],
  availableRange: ['Fassungen', 'Versions', '版本'],
  pinned: ['Zusätzlich verfügbar', 'Also available', '另含'],
  older: ['Ältere Fassungen', 'Older versions', '更早版本'],
  newer: ['Neuere Fassungen', 'Newer versions', '更新版本'],
  number: ['Fassungsnummer', 'Version number', '版本号'],
  review: ['Prüfen', 'Review', '核对'],
  stop: ['Laden abbrechen', 'Cancel loading', '取消加载'],
  version: ['Fassung', 'Version', '版本'],
  initial: ['Ausgangszustand', 'Initial choices', '初始选择'],
  previous: [
    'Vorherigen Ersatzentwurf prüfen',
    'Review previous replacement draft',
    '查看上一份替换草稿',
  ],
  currentChoice: ['Aktuell', 'Current', '当前'],
  pastChoice: ['Frühere Auswahl', 'Previous choice', '历史选择'],
  pick: [
    'Was möchtest du übernehmen?',
    'Which choices should be restored?',
    '要恢复哪些选项？',
  ],
  keep: [
    'Ohne Häkchen bleibt die aktuelle Auswahl bestehen.',
    'Unchecked items keep their current settings.',
    '未勾选的项目保留当前设置。',
  ],
  same: [
    'Diese Auswahl entspricht dem aktuellen Stand.',
    'These choices already match the current version.',
    '所选内容与当前版本一致。',
  ],
  restoring: [
    'Vorherige Auswahl geladen. Prüfe sie vor dem Speichern. Die Zähler zeigen den gespeicherten Stand.',
    'Previous choices loaded. Review before saving. Counts reflect the saved version.',
    '已载入之前的选择。请在保存前核查。计数显示已保存的状态。',
  ],
  title: ['Ersatz für Verbindungen', 'Replacement connections', '替换连接'],
  inactive: [
    'Die Auswahl wird als inaktiver Entwurf gespeichert.',
    'Your choices are saved as an inactive draft.',
    '这些选择将保存为未激活的草稿。',
  ],
  sources: [
    'Ausgelassene Quellkonten',
    'Source accounts left out',
    '未复制的源账户',
  ],
  inbox: ['Eingang', 'Inbox', '收件箱'],
  drafts: ['Persönliche Entwürfe', 'Personal drafts', '个人草稿'],
  filing: ['Bestellablage', 'Order filing', '订单归档'],
  later: ['Später entscheiden', 'Decide later', '稍后决定'],
  off: ['Funktion deaktivieren', 'Disable function', '停用功能'],
  replace: ['Ersatz wählen', 'Choose replacement', '选择替代项'],
  mode: ['Entscheidung', 'Decision', '决定'],
  account: ['Ersatzkonto', 'Replacement account', '替代账户'],
  folder: ['Zielordner', 'Destination folder', '目标文件夹'],
  alias: ['Absenderadresse', 'Sending identity', '发件地址'],
  field: [
    'Feld im Zielprofil',
    'Field in destination profile',
    '目标档案中的字段',
  ],
  omit: [
    'Bisherigen Verlauf auslassen',
    'Leave previous history out',
    '省略以往的历史记录',
  ],
  choose: ['Bitte wählen', 'Choose an option', '请选择'],
  save: ['Ersatzentwurf speichern', 'Save replacement draft', '保存替换草稿'],
  refresh: ['Berechtigungen neu prüfen', 'Recheck permissions', '重新检查权限'],
  ready: ['Bereit', 'Ready', '已就绪'],
  open: ['Ersatz nötig', 'Replacement required', '需要替代项'],
  disabled: ['Deaktiviert', 'Disabled', '已停用'],
  saved: [
    'Ersatzentwurf gespeichert.',
    'Replacement draft saved.',
    '已保存替换草稿。',
  ],
  failed: [
    'Die Verbindungen konnten nicht bestätigt werden. Prüfe die Berechtigungen erneut.',
    'The connections could not be confirmed. Recheck permissions.',
    '无法确认连接。请重新检查权限。',
  ],
  start: [
    'Speichere zuerst das Zielprofil als Entwurf, um Ersatzverbindungen zu planen.',
    'Save the destination profile as a draft before planning replacement connections.',
    '请先将目标档案保存为草稿，再规划替代连接。',
  ],
  loading: [
    'Verbindungen werden geprüft.',
    'Checking connections.',
    '正在检查连接。',
  ],
} as const;

export function connectionText(locale: string) {
  return (key: keyof typeof lines) =>
    lines[key][locale.startsWith('de') ? 0 : locale.startsWith('zh') ? 2 : 1];
}
