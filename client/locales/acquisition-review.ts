const changedRows: Readonly<Record<string, string>> = {
  de: 'Nur geänderte Zeilen',
  en: 'Only changed rows',
  es: 'Solo filas modificadas',
  fr: 'Uniquement les lignes modifiées',
  id: 'Hanya baris yang berubah',
  ja: '変更された行のみ',
  ko: '변경된 행만',
  'pt-BR': 'Apenas linhas alteradas',
  ru: 'Только изменённые строки',
  vi: 'Chỉ các hàng đã thay đổi',
  zh: '仅显示已更改的行',
  'zh-TW': '僅顯示已變更的列',
};

export function acquisitionReviewText(language: string) {
  return (
    changedRows[language] ??
    changedRows[language.split('-')[0]] ??
    changedRows.en
  );
}
