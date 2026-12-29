export function acquisitionScopeText(language: string) {
  if (language.startsWith('de'))
    return {
      unassigned: 'Ohne Mandatszuordnung',
      note: 'Hier siehst du nur Einträge ohne Mandatszuordnung. DEMOMETAL und andere Mandate sind ausgeblendet. Den vollständigen für dich freigegebenen Bestand findest du unter Unternehmen und Kontakte.',
    };
  if (language.startsWith('zh'))
    return {
      unassigned: '未分配业务委托',
      note: '此处仅显示未分配业务委托的记录。DEMOMETAL 和其他业务委托已隐藏。公司和联系人页面显示你有权查看的完整记录。',
    };
  return {
    unassigned: 'Without a mandate',
    note: 'This view shows records without a mandate. DEMOMETAL and other mandates are hidden. Open Companies or Contacts to see all records available to you.',
  };
}
