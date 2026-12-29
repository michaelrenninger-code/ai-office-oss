const words = {
  tasks: ['Aufgaben', 'Tasks', '任务'],
  attachments: ['Anhänge', 'Attachments', '附件'],
  taskLink: ['Aufgaben · {name}', 'Tasks · {name}', '任务 · {name}'],
  attachmentLink: ['Anhänge · {name}', 'Attachments · {name}', '附件 · {name}'],
  backCompany: ['Zurück zum Unternehmen', 'Back to company', '返回公司'],
  backRecord: ['Zurück zum Datensatz', 'Back to record', '返回记录'],
} as const;

export function crmMailRecordText(language?: string) {
  const index = language?.startsWith('de')
    ? 0
    : language?.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
