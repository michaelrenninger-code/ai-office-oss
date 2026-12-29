const words = {
  entry: ['Spam prüfen', 'Review spam', '检查垃圾邮件'],
  title: ['Lokale Behandlung', 'Local handling', '本地处理'],
  scope: [
    'Gilt nur für zulässige Nachrichten in „Noch zuordnen“ und für diesen Prüfstand. Das Postfach beim Anbieter bleibt unverändert.',
    'Applies only to eligible messages in Unassigned mail for this review. The mailbox at the provider stays as it is.',
    '仅处理本次审核中“待分配邮件”里符合条件的邮件。服务商处的邮箱保持不变。',
  ],
  keep: [
    'Eine gespeicherte Stimme „Kein Spam“ nimmt diesen Absender von der nächsten Anwendung aus.',
    'A saved “Not spam” vote excludes this sender from the next application.',
    '保存“不是垃圾邮件”的选择后，下次应用时会排除此发件人。',
  ],
  dirty: [
    'Speichere zuerst deine Änderungen und prüfe den neuen Stand.',
    'Save your changes first and review the updated results.',
    '请先保存更改，再审核更新后的结果。',
  ],
  eligible: ['Zulässige Treffer', 'Eligible matches', '符合条件的匹配项'],
  approved: ['Freigegeben', 'Approved', '已批准'],
  approve: [
    'Gespeicherte Spam-Auswahl freigeben',
    'Approve saved spam choices',
    '批准已保存的垃圾邮件选择',
  ],
  apply: [
    'Freigegebene Treffer lokal ausblenden',
    'Hide approved matches locally',
    '在本地隐藏已批准的匹配项',
  ],
  restore: ['Wiederherstellen', 'Restore', '恢复'],
  approveTitle: [
    'Gespeicherte Auswahl freigeben?',
    'Approve the saved choices?',
    '批准已保存的选择？',
  ],
  approveDetail: [
    'Bestätige die gespeicherte Spam-Auswahl für {count} zulässige Treffer dieses Prüfstands. Die lokale Anwendung folgt separat.',
    'Approve the saved spam choices for {count} eligible matches in this review. Applying them locally is a separate step.',
    '批准本次审核中 {count} 个符合条件的匹配项的已保存选择。之后需要单独在本地应用。',
  ],
  applyTitle: [
    'Freigegebene Treffer ausblenden?',
    'Hide approved matches?',
    '隐藏已批准的匹配项？',
  ],
  applyDetail: [
    'Blende {count} freigegebene Treffer aus „Noch zuordnen“ aus. Die Freigabe gilt nur für den aktuellen Prüfstand.',
    'Hide {count} approved matches from Unassigned mail. The approval applies to the current review only.',
    '从“待分配邮件”中隐藏 {count} 个已批准的匹配项。批准仅适用于本次审核。',
  ],
  restoreTitle: [
    'Diesen Treffer wiederherstellen?',
    'Restore this match?',
    '恢复此匹配项？',
  ],
  restoreDetail: [
    'Diese Nachricht erscheint wieder unter „Noch zuordnen“. Die Ausnahme gilt für diesen einzelnen Treffer.',
    'This message returns to Unassigned mail. The exception applies to this match only.',
    '这封邮件会重新显示在“待分配邮件”中。例外仅适用于此匹配项。',
  ],
  confirm: ['Bestätigen', 'Confirm', '确认'],
  cancel: ['Abbrechen', 'Cancel', '取消'],
  hidden: ['Spam/Werbung', 'Spam and advertising', '垃圾邮件和广告'],
  hiddenHint: [
    'Lokal ausgeblendete Nachrichten',
    'Locally hidden messages',
    '在本地隐藏的邮件',
  ],
  empty: [
    'Keine passenden ausgeblendeten Nachrichten.',
    'No matching hidden messages.',
    '没有匹配的已隐藏邮件。',
  ],
  subject: ['Ohne Betreff', 'No subject', '无主题'],
  search: [
    'Ausgeblendete Nachrichten suchen',
    'Search hidden messages',
    '搜索已隐藏的邮件',
  ],
  spam: ['Spam', 'Spam', '垃圾邮件'],
  advertising: ['Werbung', 'Advertising', '广告'],
  previous: ['Vorherige Seite', 'Previous page', '上一页'],
  next: ['Nächste Seite', 'Next page', '下一页'],
  failed: [
    'Die lokale Änderung wurde nicht bestätigt. Prüfe den neu geladenen Stand, bevor du fortfährst.',
    'The local change was not confirmed. Review the refreshed results before continuing.',
    '本地更改尚未确认。继续前请审核刷新后的结果。',
  ],
} as const;

export function localMailText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words, count = 0) =>
    words[key][column].replace('{count}', String(count));
}
