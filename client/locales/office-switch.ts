const labels = {
  applicationDetails: ['Über AI OFFICE', 'About AI OFFICE', '关于 AI OFFICE'],
  applicationVersion: ['Fassung', 'Version', '版本'],
  switch: ['Profil wechseln', 'Switch profile', '切换档案'],
  choose: ['Profil wählen', 'Choose profile', '选择档案'],
  loading: ['Profile werden geprüft …', 'Checking profiles…', '正在核对档案…'],
  empty: [
    'Kein aktives Arbeitsprofil verfügbar.',
    'No active work profile available.',
    '没有可用的工作档案。',
  ],
  retry: ['Profile erneut laden', 'Reload profiles', '重新加载档案'],
  failed: [
    'Profilwechsel nicht bestätigt. Bitte erneut wählen.',
    'Could not confirm the switch. Choose a profile again.',
    '未能确认切换，请重新选择。',
  ],
} as const;
export function switchText(language: string) {
  const locale = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (k: keyof typeof labels) => labels[k][locale];
}
