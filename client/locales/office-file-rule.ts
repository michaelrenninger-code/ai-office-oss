const labels = {
  original: ['Originalname', 'Original name', '原文件名'],
  dateAndOriginal: ['Datum + Original', 'Date + original', '日期 + 原文件名'],
  custom: ['Eigenes Muster', 'Custom pattern', '自定义模式'],
  maxLength: [
    'Maximal 140 Zeichen.',
    'Maximum 140 characters.',
    '最多 140 个字符。',
  ],
  moveFirst: [
    'Erstes Feld ans Ende',
    'Move first token to the end',
    '将首个标记移至末尾',
  ],
  preview: ['Testvorschau', 'Test preview', '测试预览'],
  invalid: [
    'Muster oder Ordner prüfen.',
    'Check the pattern or folder.',
    '请检查模式或文件夹。',
  ],
  undo: ['Rückgängig', 'Undo', '撤销'],
  editTokens: [
    'Bausteine verschieben oder entfernen',
    'Reorder or remove tokens',
    '调整顺序或移除标记',
  ],
  left: ['Nach links', 'Move left', '左移'],
  right: ['Nach rechts', 'Move right', '右移'],
  remove: ['Entfernen', 'Remove', '移除'],
};

export function fileRuleText(language = 'de') {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof labels) => labels[key][index];
}
