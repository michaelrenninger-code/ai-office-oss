const rows = {
  title: ['Einstellung wurde geändert', 'Setting has changed', '设置已更改'],
  explanation: [
    'Dein Entwurf ist noch offen. Inzwischen wurde eine andere Fassung gespeichert. Wenn du den aktuellen Stand lädst, wird nur dieser Entwurf verworfen.',
    'Your draft is still open. Someone saved a different version. Loading the current version discards only this draft.',
    '你的草稿仍然保留。其他版本已保存。加载最新版本只会放弃此草稿。',
  ],
  keep: ['Entwurf behalten', 'Keep draft', '保留草稿'],
  reload: ['Aktuellen Stand laden', 'Load current version', '加载最新版本'],
  error: [
    'Laden fehlgeschlagen. Dein Entwurf bleibt erhalten.',
    'Could not reload. Your draft is still available.',
    '加载失败。你的草稿仍然保留。',
  ],
  changed: [
    'Inzwischen geändert. Lade die aktuellen Einstellungen und prüfe sie erneut.',
    'Settings changed. Reload and review them again.',
    '设置已更改。请重新加载并核对。',
  ],
};
export function preferenceText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof rows) => rows[key][index];
}
