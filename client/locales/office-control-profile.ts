const words = {
  title: ['Profildetails', 'Profile details', '档案详情'],
  symbol: ['Symbol', 'Symbol', '图标'],
  color: ['Farbe', 'Color', '颜色'],
  visible: ['Sichtbar', 'Visible', '可见'],
  hidden: ['Ausgeblendet', 'Hidden', '已隐藏'],
  fieldTypesUnavailable: [
    'Spaltentypen sind in dieser Profilansicht nicht verfügbar.',
    'Column data types are unavailable in this profile view.',
    '此档案视图无法显示列数据类型。',
  ],
  sourceRevision: [
    'Vorlagenfassung bei Übernahme',
    'Copied template revision',
    '复制时的模板版本',
  ],
  catalogSource: [
    'Aktueller Vorlagenname',
    'Current template name',
    '当前模板名称',
  ],
  sourceLabel: ['Bezeichnung in der Vorlage', 'Template label', '模板标签'],
  noVisibleSource: [
    'Keine sichtbare Vorlagenherkunft.',
    'No visible template source.',
    '没有可见的模板来源。',
  ],
} as const;

export function controlProfileText(language = 'de-DE') {
  const index = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
