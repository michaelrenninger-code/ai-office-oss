const messages = {
  matches: [
    '{matches} von {all} Abläufen',
    '{matches} of {all} workflows',
    '{all} 个流程中有 {matches} 个匹配',
  ],
  revision: ['Fassung {revision}', 'Version {revision}', '版本 {revision}'],
} as const;

export function officeCalculationListText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof messages) => messages[key][index];
}
