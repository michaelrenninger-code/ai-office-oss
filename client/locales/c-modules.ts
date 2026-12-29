const words = {
  linkedMail: ['Zugeordnete Post', 'Assigned mail', '已归档邮件'],
  noLinkedMail: [
    'Keine direkt zugeordneten Nachrichten.',
    'No messages are assigned directly.',
    '没有直接关联的邮件。',
  ],
  partialMail: [
    'Nicht alle Postfächer konnten geprüft werden.',
    'Some mailboxes could not be checked.',
    '部分邮箱无法检查。',
  ],
  noSubject: ['Ohne Betreff', 'No subject', '无主题'],
  priorLinks: ['Zurück', 'Previous', '上一页'],
  nextLinks: ['Weiter', 'Next', '下一页'],
  backList: ['Zurück zur Liste', 'Back to list', '返回列表'],
  previousRecord: ['Zurück zum Eintrag', 'Back to record', '返回记录'],
  connected: ['Verknüpfte Einträge', 'Linked records', '关联记录'],
  recordUnavailable: [
    'Dieser Eintrag ist nicht mehr verfügbar.',
    'This record is no longer available.',
    '此记录已不可用。',
  ],
  today: ['Zurück zu Heute', 'Back to Today', '返回今天'],
  ownAccount: ['Mein Konto', 'My account', '我的账户'],
  loading: ['Akten werden geladen …', 'Loading cases …', '正在加载案卷…'],
  checkCopy: [
    'Ungeprüfte Kopie jetzt prüfen',
    'Check pending copy now',
    '立即核对待检查的副本',
  ],
  cases: ['Akten und Fristen', 'Cases and deadlines', '案卷和期限'],
  subject: ['Akte', 'Case', '案卷'],
  chooseCase: ['Akte wählen', 'Choose a case', '选择案卷'],
  noCases: [
    'Keine freigegebenen Akten. Bitte die Zuordnung zur Aktenansicht und die Lese- und Anhangsrechte prüfen.',
    'No authorized cases. Check the case view mapping and permissions for tables and attachments.',
    '没有可查看的案卷。请检查案卷映射、表格读取和附件权限。',
  ],
  denied: [
    'Die Akten konnten nicht geladen werden. Profil und Berechtigungen prüfen.',
    'Could not load cases. Check the profile and permissions.',
    '无法加载案卷。请检查工作档案和访问权限。',
  ],
  backCalendar: ['Zurück zum Kalender', 'Back to calendar', '返回日历'],
  taskUnavailable: [
    'Aufgabe in diesem Profil nicht verfügbar.',
    'Task unavailable in this profile.',
    '此档案中无法查看该任务。',
  ],
  back: ['Zurück zu Aufgaben', 'Back to tasks', '返回任务'],
  title: ['Arbeit im Profil', 'Work in this profile', '工作档案中的事项'],
  profile: ['Arbeitsprofil', 'Work profile', '工作档案'],
  choose: ['Profil wählen', 'Choose a profile', '选择档案'],
  section: ['Bereich', 'Section', '区域'],
  tasks: ['Aufgaben', 'Tasks', '任务'],
  calendar: ['CRM-Kalender', 'CRM calendar', 'CRM 日历'],
  acquisition: ['Akquise', 'Prospecting', '客户拓展'],
  mail: ['Mailverlauf', 'Mail history', '邮件历史'],
  chatSources: ['Fachchat-Quellen', 'Chat sources', '对话来源'],
  notifications: ['Benachrichtigungen', 'Notifications', '通知'],
  companies: ['Firma', 'Company', '企业'],
  contacts: ['Kontakt', 'Contact', '联系人'],
  company: ['Kundenbeziehung', 'Customer relationship', '客户关系'],
  allCompanies: [
    'Alle freigegebenen Firmen',
    'All authorized companies',
    '所有已授权企业',
  ],
  rules: ['Gültige Kundenregeln', 'Effective customer rules', '生效的客户规则'],
  find: ['Einträge suchen', 'Search entries', '搜索条目'],
  controls: [
    'Bereich filtern und aktualisieren',
    'Filter and refresh section',
    '筛选和刷新区域',
  ],
  clear: ['Filter zurücksetzen', 'Clear filters', '清除筛选'],
  noMatches: [
    'Keine passenden Einträge in „{section}“. Ändere die Suche oder setze die Filter zurück.',
    'No matching entries in “{section}”. Change the search or clear the filters.',
    '“{section}”中没有匹配条目。请修改搜索条件或清除筛选。',
  ],
  tasksEmpty: [
    'In diesem Profil sind keine Aufgaben sichtbar.',
    'No tasks are visible in this profile.',
    '此档案中没有可查看的任务。',
  ],
  calendarEmpty: [
    'Für dieses Profil sind keine Aufgaben mit Termin im CRM-Kalender sichtbar.',
    'There are no visible scheduled tasks for this profile in the CRM calendar.',
    'CRM 日历中没有此档案可查看的已排期任务。',
  ],
  acquisitionEmpty: [
    'Für dieses Profil sind keine Akquisekontakte sichtbar.',
    'No prospecting contacts are visible in this profile.',
    '此档案中没有可查看的拓展联系人。',
  ],
  mailEmpty: [
    'Für dieses Profil sind keine zugeordneten Nachrichten sichtbar.',
    'No assigned messages are visible in this profile.',
    '此档案中没有可查看的已分配邮件。',
  ],
  chatSourcesEmpty: [
    'Für dieses Profil sind keine Fachchat-Quellen sichtbar.',
    'No chat sources are visible in this profile.',
    '此档案中没有可查看的对话来源。',
  ],
  notificationsEmpty: [
    'Für dieses Profil sind keine Benachrichtigungen sichtbar.',
    'No notifications are visible in this profile.',
    '此档案中没有可查看的通知。',
  ],
  due: ['Fälligkeit', 'Due date', '截止日期'],
  taskName: ['Aufgabe', 'Task', '任务'],
  mailSubject: ['Betreff', 'Subject', '主题'],
  sourceName: ['Quelle', 'Source', '来源'],
  notificationName: ['Benachrichtigung', 'Notification', '通知'],
  mailInfo: ['Absender und Postfach', 'Sender and mailbox', '发件人和邮箱'],

  name: ['Eintrag', 'Entry', '条目'],
  type: ['Kategorie', 'Category', '类别'],
  allTypes: ['Alle Kategorien', 'All categories', '所有类别'],
  date: ['Zeitpunkt', 'Date and time', '日期和时间'],
  info: ['Details', 'Details', '详细信息'],
  refresh: ['Neu laden', 'Refresh', '刷新'],
  unread: ['Ungelesen', 'Unread', '未读'],
  read: ['Gelesen', 'Read', '已读'],
  calendarHint: [
    'Fälligkeiten aus dem CRM-Aufgabenkalender.',
    'Due dates from the CRM task calendar.',
    '来自 CRM 任务日历的截止日期。',
  ],
  acquisitionHint: [
    'Zulässige Kontakte der gewählten Beziehung.',
    'Eligible contacts in the selected relationship.',
    '所选关系中的合规联系人。',
  ],
  chatSourcesHint: [
    'Datenquellen für einen Fachchat prüfen. Der profilspezifische Chatverlauf ist noch nicht angebunden.',
    'Review data sources for a chat. Profile-specific chat history is still unavailable.',
    '查看对话的数据来源。目前尚未接入按工作档案划分的对话历史。',
  ],
  limited: [
    'Weitere Treffer vorhanden. Grenze die Suche ein.',
    'More results are available. Narrow your search.',
    '还有更多结果，请缩小搜索范围。',
  ],
} as const;

export function moduleText(language: string) {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words) => words[key][column];
}
