const words = {
  title: [
    'Private Kontaktliste prüfen',
    'Review private contact list',
    '审核私人联系人名单',
  ],
  file: ['CSV- oder TSV-Datei', 'CSV or TSV file', 'CSV 或 TSV 文件'],
  local: [
    'Die Datei wird hier gelesen. Pro Prüfung sind höchstens 100 Datenzeilen möglich.',
    'The file is read here. You can review up to 100 data rows at a time.',
    '文件在此处读取。每次最多审核 100 条数据行。',
  ],
  delimiter: ['CSV-Trennzeichen', 'CSV delimiter', 'CSV 分隔符'],
  comma: ['Komma', 'Comma', '逗号'],
  semicolon: ['Semikolon', 'Semicolon', '分号'],
  read: ['Datei lesen', 'Read file', '读取文件'],
  reading: ['Datei wird gelesen …', 'Reading file …', '正在读取文件 …'],
  invalidFile: [
    'Die Datei konnte nicht gelesen werden. Prüfe das CSV- oder TSV-Format, die Kodierung (UTF-8 oder UTF-16 mit BOM) und die Grenze von 100 Datenzeilen.',
    'The file could not be read. Check the CSV or TSV format, encoding (UTF-8 or UTF-16 with BOM), and 100-row limit.',
    '无法读取文件。请检查 CSV 或 TSV 格式、编码（UTF-8 或带 BOM 的 UTF-16）以及 100 行的上限。',
  ],
  tooMany: [
    'Die Liste enthält mehr als 100 Datenzeilen. Wähle eine kleinere Datei.',
    'The list has more than 100 data rows. Choose a smaller file.',
    '名单超过 100 条数据行。请选择较小的文件。',
  ],
  invalidSource: [
    'Der Dateiname muss gültig sein und darf höchstens 160 Zeichen haben.',
    'The file name must be valid and at most 160 characters long.',
    '文件名必须有效，且不得超过 160 个字符。',
  ],
  source: ['Quelldatei', 'Source file', '源文件'],
  mapping: ['Quellspalten zuordnen', 'Map source columns', '映射源列'],
  chooseColumn: ['Spalte auswählen', 'Select a column', '选择列'],
  nameColumn: ['Spalte für Name', 'Name column', '姓名列'],
  emailColumn: ['Spalte für E-Mail', 'Email column', '电子邮件列'],
  keyColumn: ['Spalte für Quellkennung', 'Source ID column', '来源标识列'],
  contactTypeColumn: [
    'Spalte für Kontaktart (optional)',
    'Contact type column (optional)',
    '联系人类型列（可选）',
  ],
  enterContactType: [
    'Kontaktarten selbst wählen',
    'Choose contact types manually',
    '手动选择联系人类型',
  ],
  sourceContactType: [
    'Kontaktart aus Datei',
    'Contact type from file',
    '来自文件的联系人类型',
  ],
  useLine: [
    'Zeilennummern verwenden, wenn keine Kennung vorhanden ist',
    'Use line numbers if the file has no source ID',
    '源文件无标识时使用行号',
  ],
  separateColumns: [
    'Ordne den Zielwerten verschiedene Quellspalten zu.',
    'Map each value to a different source column.',
    '请为每个目标值映射不同的源列。',
  ],
  commonType: [
    'Gemeinsame Kontaktart',
    'Shared contact type',
    '共用联系人类型',
  ],
  chooseType: [
    'Kontaktart auswählen',
    'Select a contact type',
    '选择联系人类型',
  ],
  noTypes: [
    'Lege zuerst eine aktive Kontaktart im Profil an.',
    'Create an active contact type in the profile first.',
    '请先在档案中创建一个有效的联系人类型。',
  ],
  confirmType: [
    'Diese Kontaktart für gleichartige Zeilen bestätigen',
    'Confirm this contact type for rows of the same kind',
    '确认同类行使用此联系人类型',
  ],
  confirmHint: [
    'Bei einer gemischten Liste kannst du die Kontaktart für jede Zeile einzeln wählen.',
    'For a mixed list, you can choose the contact type for each row individually.',
    '如果名单包含不同类别，请为每行分别选择联系人类型。',
  ],
  lastUnclear: [
    'Diese Zeile war bei der letzten Prüfung nicht eindeutig.',
    'This row was ambiguous in the last check.',
    '此行在上次检查中存在歧义。',
  ],
  lastError: [
    'Diese Zeile wurde bei der letzten Prüfung abgelehnt.',
    'This row was rejected in the last check.',
    '此行未通过上次检查。',
  ],
  preview: ['Vorschau der Datenzeilen', 'Data row preview', '数据行预览'],
  line: ['Zeile {line}', 'Line {line}', '第 {line} 行'],
  key: ['Quellkennung', 'Source ID', '来源标识'],
  name: ['Name', 'Name', '姓名'],
  email: ['E-Mail', 'Email', '电子邮件'],
  type: ['Kontaktart', 'Contact type', '联系人类型'],
  useCommon: ['Gemeinsame Kontaktart', 'Shared contact type', '共用联系人类型'],
  edit: ['Zeile {line} korrigieren', 'Correct line {line}', '更正第 {line} 行'],
  edited: ['Korrektur abschließen', 'Finish correction', '完成更正'],
  invalidKey: [
    'Die Quellkennung muss eindeutig sein und darf höchstens 160 Zeichen haben.',
    'The source ID must be unique and at most 160 characters long.',
    '来源标识必须唯一，且不得超过 160 个字符。',
  ],
  extraCells: [
    'Diese Zeile enthält mehr Zellen als die Kopfzeile. Korrigiere die Datei und lies sie erneut ein.',
    'This row contains more cells than the header. Correct the file and read it again.',
    '此行的单元格多于表头。请更正文件后重新读取。',
  ],
  invalidName: [
    'Gib einen Namen mit höchstens 140 Zeichen ein.',
    'Enter a name of up to 140 characters.',
    '请输入不超过 140 个字符的姓名。',
  ],
  invalidEmail: [
    'Gib eine gültige E-Mail-Adresse ein.',
    'Enter a valid email address.',
    '请输入有效的电子邮件地址。',
  ],
  invalidType: [
    'Wähle eine aktive Kontaktart.',
    'Choose an active contact type.',
    '请选择有效的联系人类型。',
  ],
  empty: ['Noch offen', 'Unassigned', '待分配'],
  chooseValidRows: [
    'Gültige Zeilen einzeln auswählen',
    'Select valid rows individually',
    '逐一选择有效的行',
  ],
  check: ['Liste prüfen', 'Review list', '审核名单'],
} as const;

export function contactListText(locale: string) {
  const column = locale.startsWith('zh') ? 2 : locale.startsWith('de') ? 0 : 1;
  return (key: keyof typeof words, line?: number) =>
    words[key][column].replace('{line}', String(line ?? ''));
}
