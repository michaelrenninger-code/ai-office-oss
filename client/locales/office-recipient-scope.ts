const descriptions = {
  crm: [
    'Wähle Branchen innerhalb der aktuellen Kontaktseite. Es werden nur persönliche Entwürfe erstellt.',
    'Choose industries on this page of contacts. Only personal drafts will be created.',
    '请在此页联系人中选择行业。仅创建个人草稿。',
  ],
  acquisition: [
    'Wähle Branchen im aktuellen Mandat. Es werden nur persönliche Entwürfe erstellt.',
    'Choose industries in the current mandate. Only personal drafts will be created.',
    '请在当前委托中选择行业。仅创建个人草稿。',
  ],
  chat: [
    'Wähle Branchen aus deinen zugänglichen Kontakten. Chattexte und Dateien werden nicht übernommen.',
    'Choose industries from contacts you can access. Chat messages and files are excluded.',
    '请从可访问的联系人中选择行业。不使用聊天消息或文件。',
  ],
};
export function recipientScope(
  language: string,
  entry: keyof typeof descriptions,
) {
  return descriptions[entry][
    language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1
  ];
}
