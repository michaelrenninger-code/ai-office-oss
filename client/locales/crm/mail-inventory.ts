const words = {
  title: ['Frühere Post prüfen', 'Check earlier mail', '检查历史邮件'],
  scope: [
    'Die Prüfung zählt bereits lokal synchronisierte Nachrichten. Ohne Abruf beim Anbieter, Volltexte oder Übernahme von Nachrichten.',
    'This check counts previously synchronized local mail. It does not fetch from the provider, read full messages, or import messages.',
    '此检查仅统计已同步到本地的邮件。不会从服务提供商获取邮件、读取正文或导入邮件。',
  ],
  coverage: [
    'Die Vollständigkeit des Zeitraums ist nicht belegt.',
    'Coverage for the period is unverified.',
    '此时间段的覆盖范围尚未验证。',
  ],
  choose: ['Quellen auswählen', 'Choose sources', '选择邮件来源'],
  refreshSources: [
    'Quellen erneut prüfen',
    'Check sources again',
    '重新检查邮件来源',
  ],
  source: ['Konto und Ordner', 'Account and folder', '账号和文件夹'],
  pick: [
    'Konto und Ordner auswählen',
    'Select an account and folder',
    '选择账号和文件夹',
  ],
  inbound: ['Eingang', 'Incoming', '收件'],
  sent: ['Gesendet', 'Sent', '发件'],
  year: ['UTC-Jahr', 'UTC year', 'UTC 年份'],
  yearHint: [
    'Gib ein Jahr von 1900 bis 2100 ein.',
    'Enter a year from 1900 to 2100.',
    '请输入 1900 至 2100 年之间的年份。',
  ],
  method: ['Wie wird gezählt?', 'How are messages counted?', '如何统计邮件？'],
  details: [
    'Weitere Vorkommen derselben Internet-Message-ID im gewählten Ordner und Jahr zählen als mögliche Überschneidungen. Undatierte Nachrichten im Ordner werden separat erfasst. Die Größe ist die Summe gemeldeter Größen und bleibt unbekannt, wenn Größenangaben fehlen.',
    'Additional occurrences of the same Internet Message ID in the selected folder and year count as possible overlaps. Undated messages in the folder are counted separately. Size is the sum of reported sizes and is unknown if any sizes are missing.',
    '同一互联网邮件标识在所选文件夹和年份中重复出现的额外次数记为可能的重叠。文件夹中无日期的邮件单独统计。大小为已报告大小的总和，缺少大小数据时显示未知。',
  ],
  acknowledge: [
    'Ich bestätige die Prüfung des lokalen Bestands',
    'I confirm the local inventory check',
    '我确认检查本地邮件库存',
  ],
  start: ['Bestand prüfen', 'Check inventory', '检查库存'],
  results: [
    'Ergebnis der Bestandsprüfung',
    'Inventory results',
    '库存检查结果',
  ],
  count: [
    'Nachrichten im gewählten Jahr',
    'Messages in the selected year',
    '所选年份的邮件数',
  ],
  overlaps: ['Mögliche Überschneidungen', 'Possible overlaps', '可能的重叠'],
  bytes: ['Gemeldete Größe', 'Reported size', '已报告的大小'],
  unknownDate: [
    'Nachrichten ohne Datum im Ordner',
    'Undated messages in the folder',
    '文件夹中无日期的邮件数',
  ],
  unknown: ['Unbekannt', 'Unknown', '未知'],
  noSources: [
    'Keine freigegebenen lokalen Quellen verfügbar.',
    'No authorized local sources are available.',
    '没有已授权的本地邮件来源。',
  ],
  checking: [
    'Lokal wird geprüft …',
    'Checking local mail…',
    '正在检查本地邮件…',
  ],
  loading: [
    'Quellen werden geprüft …',
    'Checking sources…',
    '正在检查邮件来源…',
  ],
  failed: [
    'Die Prüfung konnte nicht abgeschlossen werden. Bitte versuche es erneut.',
    'The check could not be completed. Please try again.',
    '无法完成检查，请重试。',
  ],
  stale: [
    'Die Quelle ist nicht mehr bestätigt. Wähle die freigegebenen Quellen erneut aus.',
    'The source is no longer verified. Choose the authorized sources again.',
    '邮件来源已不再有效，请重新选择已授权的来源。',
  ],
  cancel: ['Schließen', 'Close', '关闭'],
} as const;

export function mailInventoryText(locale: string) {
  const index = locale.startsWith('de') ? 0 : locale.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof words) => words[key][index];
}
