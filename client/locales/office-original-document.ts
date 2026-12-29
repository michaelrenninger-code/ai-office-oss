const messages = {
  rows: ['Belegzeilen', 'Document lines', '凭据行'],
  amount: ['Menge', 'Quantity', '数量'],
  day: ['Belegdatum', 'Document date', '凭据日期'],
  originalText: ['Originaltext', 'Original text', '原文'],
  certificateData: ['Zeugnisdaten', 'Certificate details', '证书数据'],
} as const;

export function officeOriginalDocumentText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof messages) => messages[key][index];
}
