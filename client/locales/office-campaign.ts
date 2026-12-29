const words = {
  readOriginal: ['Original hier lesen', 'Read original here', '在此查看原文'],
  truncated: [
    'Auszug gekürzt. Vollständigen Text im Postfach prüfen.',
    'Excerpt shortened. Check the full text in Mail.',
    '内容已截短。请在邮箱查看完整原文。',
  ],
  priorities: ['Nächste Schritte', 'Next steps', '后续动作'],
  refreshQueue: ['Rückläufe aktualisieren', 'Refresh responses', '刷新回复'],
  verifyReply: ['Original prüfen', 'Check original', '核对原件'],
  reviewInquiry: ['Anfrage bearbeiten', 'Review inquiry', '处理询价'],
  reviewInterest: [
    'Interesse nachverfolgen',
    'Follow up on interest',
    '跟进意向',
  ],
  reviewPersonal: ['Antwort bearbeiten', 'Review reply', '处理回复'],
  reviewRole: ['Zuständigkeit klären', 'Check responsibility', '确认负责人'],
  reviewReturn: ['Rückkehr prüfen', 'Review return', '检查返回情况'],
  reviewRetry: ['Zustellung prüfen', 'Check delivery', '检查送达状态'],
  reviewDue: ['Wiedervorlage prüfen', 'Review follow-up', '检查跟进'],
  waitGap: [
    'Kontaktabstand abwarten',
    'Wait for contact interval',
    '等待联系间隔',
  ],
  held: ['Fortsetzung gesperrt', 'Continuation blocked', '已暂停继续'],
  completed: ['Bereits bearbeitet', 'Already processed', '已处理'],
  linkedReply: ['Zugeordnete Nachricht', 'Linked message', '关联邮件'],
  campaignId: ['Kampagnen-ID', 'Campaign ID', '营销活动 ID'],
  title: [
    'Manuelle CRM-Kampagnen',
    'Manual CRM campaigns',
    '手动 CRM 营销活动',
  ],
  boundary: [
    'Die Bestätigung speichert eine Quittung zur Fortsetzung. Es wird keine E-Mail versendet.',
    'Confirmation records a continuation receipt. No email is sent.',
    '确认后保存续办凭证，不发送邮件。',
  ],
  load: ['Kampagnen laden', 'Load campaigns', '加载营销活动'],
  existing: ['Gespeicherte Kampagne', 'Saved campaign', '已保存的营销活动'],
  emptyCampaigns: [
    'Keine gespeicherten Kampagnen auf dieser Seite.',
    'There are no saved campaigns on this page.',
    '此页没有已保存的营销活动。',
  ],
  choose: ['Bitte wählen', 'Choose an option', '请选择'],
  newSelection: [
    'Zielauswahl speichern',
    'Save target selection',
    '保存目标选择',
  ],
  name: ['Kampagnenname', 'Campaign name', '营销活动名称'],
  findContact: ['CRM-Kontakt suchen', 'Find a CRM contact', '查找 CRM 联系人'],
  search: ['Suchen', 'Search', '搜索'],
  contact: ['CRM-Kontakt', 'CRM contact', 'CRM 联系人'],
  original: ['Ursprüngliche Nachricht', 'Original message', '原始邮件'],
  findOriginal: [
    'Originalnachrichten laden',
    'Load original messages',
    '加载原始邮件',
  ],
  none: [
    'Keine passenden Einträge auf dieser Seite.',
    'No matching entries on this page.',
    '此页没有匹配条目。',
  ],
  noSubject: ['Ohne Betreff', 'No subject', '无主题'],
  add: ['In Auswahl übernehmen', 'Add to selection', '加入选择'],
  remove: ['Entfernen', 'Remove', '移除'],
  save: ['Kampagne speichern', 'Save campaign', '保存营销活动'],
  saved: ['Kampagne gespeichert.', 'Campaign saved.', '已保存营销活动。'],
  policy: [
    'Kontaktabstand mindestens 2 Tage. Bei temporärem Fehler ist eine Wiederholung frühestens nach 24 Stunden und höchstens 7 Tage lang möglich.',
    'The minimum contact interval is two days. One retry after a temporary failure is available after 24 hours and expires after seven days.',
    '最短联系间隔为两天。临时失败后可在 24 小时至 7 天之间重试一次。',
  ],
  reviewFeedback: ['Rückmeldungen prüfen', 'Review feedback', '检查反馈'],
  review: ['Fortsetzung prüfen', 'Review continuation', '检查续办'],
  ready: [
    'Die Fortsetzung kann bestätigt werden.',
    'Continuation is ready for confirmation.',
    '可以确认续办。',
  ],
  confirm: ['Fortsetzung bestätigen', 'Confirm continuation', '确认续办'],
  readReceipt: ['Quittung lesen', 'Read receipt', '读取凭证'],
  noReceipt: [
    'Für diesen Schritt liegt keine Quittung vor.',
    'There is no receipt for this step.',
    '此步骤没有凭证。',
  ],
  receipt: ['Fortsetzung quittiert', 'Continuation recorded', '已记录续办'],
  recorded: ['Rückmeldung gespeichert.', 'Feedback recorded.', '已保存反馈。'],
  feedback: ['Rückmeldung', 'Feedback', '反馈'],
  classify: ['Rückmeldung einordnen', 'Classify feedback', '分类反馈'],
  returnOn: [
    'Rückkehrdatum (JJJJ-MM-TT)',
    'Return date (YYYY-MM-DD)',
    '返回日期（YYYY-MM-DD）',
  ],
  feedbackConfirm: [
    'Rückmeldung verbindlich erfassen',
    'Confirm feedback',
    '确认反馈',
  ],
  proof: [
    'Passende Rückmeldung im Postfach',
    'Matching mailbox response',
    '邮箱内的匹配回复',
  ],
  markInMail: [
    'Prüfe den Wortlaut im Postfach, bevor du die Rückmeldung erfasst.',
    'Review the message in Mail before recording feedback.',
    '录入反馈前请先在邮件中查看原文。',
  ],
  stop: ['Kampagne sperren', 'Stop campaign', '停止营销活动'],
  stopConfirm: [
    'Kampagnensperre bestätigen',
    'Confirm campaign stop',
    '确认停止营销活动',
  ],
  cancel: ['Abbrechen', 'Cancel', '取消'],
  previous: ['Vorherige Seite', 'Previous page', '上一页'],
  next: ['Nächste Seite', 'Next page', '下一页'],
  busy: ['Wird geprüft …', 'Checking…', '正在检查…'],
  error: [
    'Aktion nicht bestätigt. Prüfe den gespeicherten Stand oder wiederhole denselben Schritt.',
    'Action unconfirmed. Check the saved state or retry the same step.',
    '操作尚未确认。请查看保存状态或重试相同步骤。',
  ],
  conflict: [
    'Der Stand hat sich geändert. Prüfe die Auswahl erneut.',
    'The saved state changed. Review the selection again.',
    '已保存状态发生变化，请重新检查选择。',
  ],
  forbidden: [
    'Für diese Auswahl fehlt der Zugriff.',
    'You do not have access to this selection.',
    '你无权访问此选择。',
  ],
  campaignStopped: [
    'Kampagne gesperrt.',
    'Campaign stopped.',
    '已停止营销活动。',
  ],
  relationshipChanged: [
    'Kontakt, Firma oder Adresse haben sich geändert. Manuell prüfen.',
    'The contact, employer or address changed. Review manually.',
    '联系人、雇主或地址已更改，请手动检查。',
  ],
  originalUnclear: [
    'Die ursprüngliche Nachricht ist nicht eindeutig verfügbar.',
    'The original message is unavailable or ambiguous.',
    '原始邮件不可用或不明确。',
  ],
  optOut: ['Kontaktwiderspruch', 'Contact opt-out', '联系人拒绝联系'],
  permanentFailure: [
    'Dauerhaft unzustellbare Adresse',
    'Permanent address failure',
    '地址永久投递失败',
  ],
  temporaryFailure: [
    'Temporärer Zustellfehler',
    'Temporary delivery failure',
    '临时投递失败',
  ],
  personalReply: ['Persönliche Antwort', 'Personal reply', '个人回复'],
  employerChange: ['Arbeitgeberwechsel', 'Employer change', '更换雇主'],
  ambiguous: ['Unklare Rückmeldung', 'Ambiguous response', '不明确的回复'],
  delivered: ['Zustellung belegt', 'Delivery evidenced', '已核实送达'],
  interest: ['Interesse', 'Interest', '表示兴趣'],
  inquiry: ['Anfrage', 'Inquiry', '咨询'],
  away: ['Abwesenheit', 'Out of office', '外出'],
  unclassifiedReply: [
    'Eine Rückmeldung muss geprüft werden.',
    'A response needs review.',
    '有一条回复需要检查。',
  ],
  dueOrContactGap: [
    'Termin oder Kontaktabstand noch nicht erreicht.',
    'The due date or contact interval has not been reached.',
    '尚未到期或未达到联系间隔。',
  ],
  returnDateUnclear: [
    'Rückkehrdatum prüfen.',
    'Review the return date.',
    '请检查返回日期。',
  ],
  retryExhausted: [
    'Wiederholung bereits vorbereitet.',
    'Retry already prepared.',
    '已准备重试。',
  ],
  retryExpired: [
    'Frist für die Wiederholung abgelaufen.',
    'Retry window expired.',
    '重试期限已过。',
  ],
  retryAlreadyDelivered: [
    'Die Zustellung wurde später bestätigt.',
    'Delivery was confirmed later.',
    '随后已确认送达。',
  ],
  mailDemometal: [
    'Fachliche Sperre im CRM.',
    'CRM outreach restriction.',
    'CRM 联系限制。',
  ],
  mailFormer: ['Ehemaliger Kontakt.', 'Former contact.', '旧联系人。'],
  stepAlreadyPrepared: [
    'Dieser Kampagnenschritt wurde bereits quittiert.',
    'This campaign step already has a receipt.',
    '此营销活动步骤已有凭证。',
  ],
} as const;

export type CampaignCopy = keyof typeof words;
export function campaignText(locale: string) {
  const language = locale.startsWith('de')
    ? 0
    : locale.startsWith('zh')
      ? 2
      : 1;
  return (key: string) =>
    (Object.hasOwn(words, key) ? words[key as CampaignCopy] : words.error)[
      language
    ];
}
