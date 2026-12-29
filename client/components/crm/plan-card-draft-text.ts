const labels = {
  unknown: [
    'Ob der Entwurf gespeichert wurde, ist ungeklärt.',
    'It is unclear whether the draft was saved.',
    '目前无法确认草稿是否已保存。',
  ],
  check: [
    'Entwurf im Postfach prüfen',
    'Check draft in mailbox',
    '在邮箱中核对草稿',
  ],
  verified: [
    'Entwurf im Postfach bestätigt. Dieser Schritt hat keine E-Mail versendet.',
    'Draft confirmed in the mailbox. This step did not send an email.',
    '已在邮箱中确认草稿。此步骤未发送邮件。',
  ],
  error: [
    'Das Postfach konnte gerade nicht geprüft werden.',
    'The mailbox could not be checked.',
    '暂时无法核对邮箱。',
  ],
  reply: ['Antwort auf', 'Reply to', '回复原邮件'],
  forward: ['Weiterleitung von', 'Forward of', '转发原邮件'],
};

export function planDraftText(language: string, key: keyof typeof labels) {
  return labels[key][
    language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1
  ];
}
