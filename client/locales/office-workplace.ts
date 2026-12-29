const workplaces = {
  companies: ['Unternehmen', 'Companies', '公司'],
  calendar: ['Kalender', 'Calendar', '日历'],
  mail: ['E-Mail', 'Email', '邮件'],
  calloffs: ['Abrufliste', 'Call-off list', '分批订单'],
  documents: ['Dokumente', 'Documents', '文档'],
  inbox: ['Eingang', 'Inbox', '收件箱'],
  acquisition: ['Akquise', 'Prospecting', '客户开发'],
  today: ['Akquiserücklauf', 'Campaign replies', '营销回复'],
} as const;
export type Workplace = keyof typeof workplaces;
export function workplaceTitle(language: string, place: Workplace) {
  return workplaces[place][
    language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1
  ];
}

const menu = {
  sourceContext: [
    'Zum geöffneten Eintrag',
    'For the open item',
    '适用于当前打开的记录',
  ],
  revision: ['Fassung {value}', 'Version {value}', '版本 {value}'],
  profileCode: [
    'Profilkennung {value}',
    'Profile ID {value}',
    '档案编号 {value}',
  ],
  flowCode: [
    'Ablaufkennung {value}',
    'Workflow ID {value}',
    '流程编号 {value}',
  ],
  lastOpened: ['Zuletzt geöffnet', 'Last opened', '上次打开'],
} as const;

export function workplaceMenuText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof menu, value = '') =>
    menu[key][index].replace('{value}', value);
}
