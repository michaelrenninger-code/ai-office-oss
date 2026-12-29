const words = {
  original: ['Originaleinheit', 'Original unit', '原始单位'],
  display: ['Anzeigeeinheit', 'Display unit', '显示单位'],
  precision: ['Nachkommastellen', 'Decimal places', '小数位数'],
  none: ['Ohne Einheit', 'No unit', '无单位'],
  locked: [
    'Die Originaleinheit gespeicherter Werte bleibt erhalten.',
    'Stored values keep their original unit.',
    '已保存的值保留原始单位。',
  ],
  invalid: [
    'Wert, Einheit und Nachkommastellen prüfen.',
    'Check value, unit and decimal places.',
    '请检查数值、单位及小数位数。',
  ],
  preview: ['Vorschau', 'Preview', '预览'],
  rounded: ['Gerundete Anzeige', 'Rounded display', '显示值已舍入'],
  compare: ['Mengen vergleichen', 'Compare quantities', '比较数量'],
  basis: ['Einheit übernehmen von', 'Use units from', '使用此字段的单位'],
  minimum: ['Mindestwert', 'Minimum', '最小值'],
  total: ['Summe der Auswahl', 'Selected total', '已选合计'],
  empty: [
    'Kein Wert erreicht die Schwelle.',
    'No values meet the minimum.',
    '没有达到最小值的记录。',
  ],
  clear: ['Filter zurücksetzen', 'Clear filter', '清除筛选'],
  piece: ['Stück', 'pieces', '件'],
} as const;
export function measurementText(language: string) {
  return (key: keyof typeof words) =>
    words[key][
      language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1
    ];
}
