const words = {
  title: [
    'Offene Schritte für heute',
    'Open actions for today',
    '今日待办事项',
  ],
  decisions: ['Entscheidungen', 'Decisions', '待决事项'],
  assignment: ['Noch zuordnen', 'To assign', '待分配'],
  returnInterrupted: [
    'Der vorherige Schritt konnte gerade nicht geprüft werden.',
    'The previous action could not be checked.',
    '当前无法核实上一项操作。',
  ],
  retryReturn: [
    'Offenen Schritt erneut prüfen',
    'Retry checking the open action',
    '重新核实待办操作',
  ],
  returnUnavailable: [
    'Zum vorherigen Schritt ist derzeit kein Eintrag verfügbar.',
    'There is currently no item to return to.',
    '当前没有可返回的事项。',
  ],
} as const;

export function todayActionsText(locale: string) {
  const index = locale.startsWith('de') ? 0 : locale.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof words) => words[key][index];
}
