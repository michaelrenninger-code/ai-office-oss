const labels = {
  backRecord: [
    'Zurück zum CRM-Datensatz',
    'Back to CRM record',
    '返回 CRM 记录',
  ],
  loadingMessage: [
    'Nachricht wird geladen …',
    'Loading message…',
    '正在加载邮件…',
  ],
  design: ['Unterstützung gestalten', 'Design support', '设计辅助功能'],
  studio: [
    'Studio · Unterstützung für E-Mails',
    'Studio · Mail support',
    '工作室 · 邮件辅助',
  ],
  generic: ['Antwort vorbereiten', 'Prepare reply', '准备回复'],
  brief: [
    'Eine Antwort mit Quellen und offenen Fragen vorschlagen. Nur ausdrücklich freigegebene Belege verwenden. Nichts senden.',
    'Suggest a reply with sources and open questions. Use only explicitly approved evidence. Do not send anything.',
    '仅使用明确授权的凭证，提供附来源和待确认问题的回复建议。请勿发送。',
  ],
  privacy: [
    'Inaktiver Ablaufentwurf. Die Originalmail bleibt offen. Mailtext und Anhänge werden nicht übernommen.',
    'Inactive workflow draft. The original stays open. Message text and attachments are excluded.',
    '此流程草稿不会启用。原邮件保持打开，不包含正文或附件。',
  ],
  profile: ['Arbeitsprofil', 'Work profile', '工作档案'],
  chooseProfile: ['Profil wählen', 'Choose a profile', '选择档案'],
  noProfile: [
    'Für dieses Konto ist kein bearbeitbares Arbeitsprofil verknüpft.',
    'No editable profile is linked to this account.',
    '此账户未关联可编辑的档案。',
  ],
  instruction: ['Auftrag', 'Instructions', '任务'],
  backMail: ['Zurück zur Mail', 'Back to message', '返回邮件'],
  saveSupport: [
    'Studio-Entwurf speichern',
    'Save Studio draft',
    '保存工作室草稿',
  ],
  savedSupport: [
    'Im Studio gespeichert · inaktiv',
    'Saved in Studio · inactive',
    '已在工作室保存 · 未启用',
  ],
  blockedSupport: [
    'Eingerichtet · Zugriff gesperrt',
    'Configured · access blocked',
    '已配置 · 禁止访问',
  ],
  configured: ['Bereits eingerichtet', 'Already configured', '已配置'],
  draftExists: [
    'Studio-Entwurf vorhanden',
    'Studio draft available',
    '已有工作室草稿',
  ],
  stale: [
    'Zuordnung oder Entwurf geändert. Bitte neu öffnen und prüfen.',
    'Profile link or draft changed. Reopen to review.',
    '档案关联或草稿已更改，请重新打开核对。',
  ],
  failedSupport: [
    'Studio nicht verfügbar. Originalmail unverändert.',
    'Studio unavailable. Original message unchanged.',
    '工作室不可用，原邮件未更改。',
  ],
  checkingSupport: [
    'Studio wird geprüft …',
    'Checking Studio…',
    '正在检查工作室…',
  ],
  discardSupport: ['Änderungen verwerfen', 'Discard changes', '放弃更改'],
  keepEditing: ['Weiter bearbeiten', 'Keep editing', '继续编辑'],
  sourceActions: [
    'Auswertung dieser Nachricht',
    'Review this message',
    '分析此邮件',
  ],
  draftActions: ['Mailentwürfe planen', 'Plan message drafts', '计划邮件草稿'],
  reply: ['Antwort als Entwurf planen', 'Plan a reply draft', '计划回复草稿'],
  forward: [
    'Weiterleitung als Entwurf planen',
    'Plan a forward draft',
    '计划转发草稿',
  ],
  source: ['Originalmail', 'Original message', '原邮件'],
  loading: [
    'Originalmail wird geprüft …',
    'Checking the original message…',
    '正在核对原邮件…',
  ],
  unavailable: [
    'Die Originalmail oder ihr Postfach ist für diesen Plan nicht verfügbar.',
    'The original message or its mailbox is unavailable for this plan.',
    '此计划无法使用原邮件或其邮箱。',
  ],
  chooseAlias: [
    'Absenderalias auswählen',
    'Select a sending identity',
    '选择发件身份',
  ],
  review: ['Plankarte vorbereiten', 'Prepare plan card', '准备计划卡片'],
  body: ['Nachrichtentext', 'Message text', '邮件正文'],
  recipients: [
    'Empfänger (durch Kommas getrennt)',
    'Recipients (comma-separated)',
    '收件人（逗号分隔）',
  ],
  attachments: [
    'Originalanhänge sind in diesem Planweg gesperrt.',
    'Original attachments are excluded from this plan.',
    '此计划不包含原邮件附件。',
  ],
  htmlOnly: [
    'Für diese Originalmail ohne Textfassung ist die Weiterleitung im Plan gesperrt.',
    'Forwarding in a plan requires a plain-text version of the original.',
    '使用计划转发时，原邮件必须有纯文本版本。',
  ],
  failed: [
    'Die Plankarte konnte nicht vorbereitet werden. Prüfe Originalmail, Absender und Empfänger.',
    'The plan card could not be prepared. Check the original message, sender and recipients.',
    '无法准备计划卡片。请核对原邮件、发件人和收件人。',
  ],
  uncertain: [
    'Das Ergebnis ist ungeklärt. Wiederhole die Anfrage mit denselben Eingaben.',
    'The result is unknown. Retry with the same values.',
    '结果未知。请使用相同的输入重试。',
  ],
  retry: ['Anfrage wiederholen', 'Retry request', '重试请求'],
  sourceChanged: [
    'Die Originalmail oder der Absender hat sich geändert. Prüfe beides erneut.',
    'The original message or sender changed. Check both again.',
    '原邮件或发件身份已更改，请重新核对。',
  ],
  reviewSource: [
    'Original und Absender prüfen',
    'Check original and sender',
    '核对原邮件和发件人',
  ],
  lastPlan: ['Letzten Plan öffnen', 'Open last plan', '打开最近一次的计划'],
  close: ['Schließen', 'Close', '关闭'],
} as const;

export function mailPlanLabel(language: string, key: keyof typeof labels) {
  return labels[key][
    language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1
  ];
}
