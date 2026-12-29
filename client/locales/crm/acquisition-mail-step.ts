const labels = {
  title: ['Akquise', 'Acquisition', '客户拓展'],
  review: {
    status: ['Prüfung offen', 'Review pending', '待审查'],
    action: ['Ereignis prüfen', 'Review event', '检查事件'],
  },
  stop: {
    status: ['Ansprache gesperrt', 'Outreach blocked', '禁止联系'],
    action: [
      'Sperrgrund prüfen',
      'Review reason for block',
      '查看禁止联系的原因',
    ],
  },
  bounce: {
    status: ['Rückläufer', 'Mail bounced', '邮件退回'],
    action: ['Adresse prüfen', 'Check address', '检查地址'],
  },
  away: {
    status: ['Abwesenheit', 'Out of office', '外出回复'],
    action: ['Frist prüfen', 'Check deadline', '检查期限'],
  },
  inquiry: {
    status: ['Rückfrage eingegangen', 'Inquiry received', '收到询问'],
    action: ['Rückfrage prüfen', 'Review inquiry', '查看询问'],
  },
  answered: {
    status: ['Antwort eingegangen', 'Reply received', '收到回复'],
    action: ['Antwort ansehen', 'View reply', '查看回复'],
  },
} as const;

export type AcquisitionMailStatus = Exclude<keyof typeof labels, 'title'>;

export function acquisitionMailStepText(
  locale: string | undefined,
  status: AcquisitionMailStatus,
) {
  const index = locale?.startsWith('de') ? 0 : locale?.startsWith('zh') ? 2 : 1;
  return {
    title: labels.title[index],
    status: labels[status].status[index],
    action: labels[status].action[index],
  };
}
