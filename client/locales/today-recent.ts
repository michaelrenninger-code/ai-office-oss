const words = {
  title: ['Zuletzt bearbeitet', 'Recently edited', '最近编辑'],
  returnOriginal: ['Zuvor geöffnet', 'Previously opened', '此前打开'],
  checkingReturn: [
    'Zuvor geöffneten Eintrag prüfen …',
    'Checking the previously opened record…',
    '正在核实此前打开的记录…',
  ],
  returnUnavailable: [
    'Der zuletzt geöffnete Eintrag ist derzeit nicht verfügbar.',
    'The previously opened record is currently unavailable.',
    '上次打开的记录当前不可用。',
  ],
  returnInterrupted: [
    'Die zuletzt bearbeiteten Einträge konnten gerade nicht geprüft werden.',
    'Recently edited records could not be checked.',
    '当前无法核实最近编辑的记录。',
  ],
  retryReturn: [
    'Zuletzt bearbeitete Einträge erneut prüfen',
    'Retry checking recently edited records',
    '重新核实最近编辑的记录',
  ],
  companies: ['Firma', 'Company', '公司'],
  contacts: ['Person', 'Contact', '联系人'],
  tasks: ['Aufgabe', 'Task', '任务'],
  opportunities: ['Verkaufschance', 'Opportunity', '商机'],
  leads: ['Lead', 'Lead', '线索'],
} as const;

export function todayRecentText(locale: string | undefined) {
  const index = locale?.startsWith('de') ? 0 : locale?.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof words) => words[key][index];
}
