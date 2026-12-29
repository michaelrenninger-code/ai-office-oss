const words = {
  company: ['Unternehmen des Belegs', 'Document company', '单据所属公司'],
  title: [
    'Lokales Beleg-Testarchiv',
    'Local document test archive',
    '本地单据测试档案',
  ],
  loading: [
    'Testarchiv wird geladen …',
    'Loading test archive…',
    '正在加载测试档案…',
  ],
  unavailable: [
    'Das Testarchiv ist nicht verfügbar.',
    'The test archive is unavailable.',
    '测试档案不可用。',
  ],
  empty: [
    'Für dieses Unternehmen sind noch keine Testbelege vorhanden.',
    'This company has no test documents yet.',
    '此公司尚无测试单据。',
  ],
  refresh: ['Testarchiv aktualisieren', 'Refresh test archive', '刷新测试档案'],
  searchLabel: [
    'Belegnummer oder Art',
    'Document number or type',
    '单据编号或类型',
  ],
  search: ['Suchen', 'Search', '搜索'],
  searchEmpty: [
    'Keine passenden Belege vorhanden.',
    'No matching documents.',
    '没有匹配的单据。',
  ],
  invoice: ['Rechnung', 'Invoice', '发票'],
  order: ['Bestellung', 'Order', '订单'],
  document: ['Beleg', 'Document', '单据'],
  position: ['Position', 'Line', '行号'],
  article: ['Artikel', 'Item', '商品'],
  quantity: ['Menge', 'Quantity', '数量'],
  price: ['Einzelpreis', 'Unit price', '单价'],
  priceHidden: ['Ausgeblendet', 'Hidden', '已隐藏'],
} as const;

export function companyDocumentArchiveText(language?: string) {
  const index = language?.startsWith('de')
    ? 0
    : language?.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
