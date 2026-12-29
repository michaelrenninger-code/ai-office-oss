const words = {
  creditor: ['Gläubiger', 'Creditor', '债权人'],
  reminderStage: ['Mahnstufe', 'Reminder stage', '催款阶段'],
  collection: ['Inkassoschreiben', 'Debt collection letter', '债务催收函'],
  quote: [
    'Erfasster Wortlaut zu Folgen',
    'Recorded wording on consequences',
    '已录入的后果原文',
  ],
  source: ['Quelle', 'Source', '来源'],
  location: ['Fundstelle', 'Location', '出处'],
  version: ['Version', 'Version', '版本'],
  claim: [
    'Die Forderungsangabe belegt weder eine Anerkennung noch eine Zahlung.',
    'The stated claim does not establish acknowledgment or payment.',
    '所述债权不能证明债务已获承认或已支付。',
  ],
} as const;

export function officeClaimDetailsText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
