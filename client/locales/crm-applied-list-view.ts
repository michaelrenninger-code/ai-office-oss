const messages = {
  de: {
    unavailable: 'Diese Ansicht ist nicht verfügbar. Mindestens ein Filter, eine Spalte oder die Sortierung kann mit dem aktuellen Zugriff oder den aktuellen Einstellungen nicht angewendet werden.',
    reset: 'Ansicht zurücksetzen',
  },
  en: {
    unavailable: 'This view is unavailable. At least one filter, column, or sort cannot be applied with your current access or settings.',
    reset: 'Reset view',
  },
  zh: {
    unavailable: '此视图不可用。当前权限或设置无法应用至少一个筛选条件、列或排序。',
    reset: '重置视图',
  },
};

export function appliedListViewText(language: string) {
  return language.startsWith('de') ? messages.de : language.startsWith('zh') ? messages.zh : messages.en;
}
