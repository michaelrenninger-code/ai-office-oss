const words = {
  title: [
    'Persönliche E-Mail-Entwürfe',
    'Personal email drafts',
    '个人邮件草稿',
  ],
  open: ['Entwürfe vorbereiten', 'Prepare drafts', '准备草稿'],
  industries: [
    'Branchen (eine oder mehrere)',
    'Industries (one or more)',
    '行业（可多选）',
  ],
  chooseSender: ['Absender wählen', 'Choose sender', '选择发件人'],
  sender: ['Absender', 'Sender', '发件人'],
  noSender: [
    'Kein verfügbares persönliches Postfach.',
    'No personal mailbox is available.',
    '没有可用的个人邮箱。',
  ],
  subject: ['Betreff', 'Subject', '主题'],
  text: ['Nachricht', 'Message', '正文'],
  preview: ['Empfänger prüfen', 'Review recipients', '检查收件人'],
  confirm: ['Entwürfe bestätigen', 'Confirm drafts', '确认草稿'],
  reconfirm: [
    'Die Auswahl hat sich geändert. Bitte erneut prüfen und bestätigen.',
    'The selection changed. Review it and confirm again.',
    '收件人选择已更改。请重新检查并确认。',
  ],
  empty: [
    'Keine berechtigten Empfänger in der Auswahl.',
    'There are no eligible recipients in this selection.',
    '此选择中没有符合条件的收件人。',
  ],
  skipped: ['Ausgeschlossene Kontakte', 'Excluded contacts', '已排除的联系人'],
  saved: ['Gespeicherte Entwürfe', 'Saved drafts', '已保存草稿'],
  mailbox: ['Postfach öffnen', 'Open mailbox', '打开邮箱'],
  retry: ['Quittung prüfen', 'Check receipt', '查看凭证'],
  newSelection: ['Auswahl ändern', 'Change selection', '更改选择'],
  notSaved: [
    'Die Bestätigung konnte nicht abgeschlossen werden. Bitte eine neue Vorschau aufrufen.',
    'Confirmation could not finish. Open a new preview.',
    '无法完成确认，请打开新的预览。',
  ],
  mailDemometal: [
    'Firma oder Kontakt ist für E-Mail gesperrt.',
    'The company or contact is blocked for email.',
    '该公司或联系人已被禁止接收邮件。',
  ],
  mailFormer: [
    'Der Kontakt ist bei dieser Firma nicht mehr aktiv.',
    'The contact is no longer active at this company.',
    '该联系人已不在此公司任职。',
  ],
  noMailbox: [
    'Das ausgewählte Postfach oder der Absender ist nicht mehr verfügbar.',
    'The selected mailbox or sender is no longer available.',
    '所选邮箱或发件人已不可用。',
  ],
  blocked: [
    'Die aktuelle Berechtigung oder Kontaktsperre verhindert den Entwurf.',
    'Current permissions or an opt-out prevent the draft.',
    '当前权限或退订状态阻止了草稿。',
  ],
  changed: [
    'Kontakt, Firma oder Absender haben sich geändert.',
    'The contact, company or sender changed.',
    '联系人、公司或发件人已更改。',
  ],
  ambiguous: [
    'Mehrere ausgewählte Kontakte verwenden dieselbe Adresse.',
    'Several selected contacts share this address.',
    '多个选定联系人使用相同地址。',
  ],
  unverified: [
    'Für diesen Entwurf fehlt eine bestätigte Quittung.',
    'This draft has no confirmed receipt.',
    '此草稿缺少已确认的凭证。',
  ],
} as const;

export function recipientDraftText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
