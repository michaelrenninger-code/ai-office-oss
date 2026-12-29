const words = {
  showAll: ['Ganze Nachricht lesen', 'Read full message', '查看完整邮件'],
  shorten: ['Weniger anzeigen', 'Show less', '收起'],
  original: ['Originalnachricht', 'Original message', '原始邮件'],
  loading: [
    'Originalnachricht wird geladen …',
    'Loading the original message …',
    '正在加载原始邮件…',
  ],
  unavailable: [
    'Diese Originalnachricht ist in diesem Arbeitsprofil nicht verfügbar. Lade den Mailverlauf neu, um den Zugriff zu prüfen.',
    'This original message is unavailable in this work profile. Refresh mail history to check access.',
    '此工作档案中无法查看该原始邮件。请刷新邮件历史以检查访问权限。',
  ],
  failed: [
    'Die Originalnachricht konnte nicht geladen werden.',
    'The original message could not be loaded.',
    '未能加载原始邮件。',
  ],
  retry: [
    'Originalnachricht erneut prüfen',
    'Check the original message again',
    '重新检查原始邮件',
  ],
  noSubject: ['Ohne Betreff', 'No subject', '无主题'],
  sender: ['Absender', 'Sender', '发件人'],
  received: ['Empfangen', 'Received', '接收时间'],
  mailbox: ['Postfach', 'Mailbox', '邮箱'],
  alias: ['Empfangsadresse', 'Received at address', '收件地址'],
  emptyBody: [
    'Kein Nachrichtentext verfügbar.',
    'No message text is available.',
    '没有可查看的邮件正文。',
  ],
} as const;

export function moduleMailText(language: string) {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words) => words[key][column];
}
