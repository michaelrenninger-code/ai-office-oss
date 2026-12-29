const labels = {
  title: ['Profil wechseln?', 'Switch profiles?', '切换档案？'],
  description: [
    'In diesem Profil sind Änderungen offen.',
    'There are unsaved changes in this profile.',
    '此档案中有尚未保存的更改。',
  ],
  stay: ['Hier bleiben', 'Stay here', '留在此处'],
  discard: ['Verwerfen und wechseln', 'Discard and switch', '放弃更改并切换'],
  saving: ['Entwurf wird gesichert …', 'Saving draft…', '正在保存草稿…'],
  failed: [
    'Der Entwurf konnte nicht gesichert werden. Die Änderungen bleiben geöffnet.',
    'Could not save the draft. Your changes are still open.',
    '无法保存草稿。您的更改仍保留在当前页面。',
  ],
} as const;

export function profileSwitchDraftText(language: string | undefined) {
  const locale = language?.startsWith('de')
    ? 0
    : language?.startsWith('zh')
      ? 2
      : 1;
  return {
    label: (key: keyof typeof labels) => labels[key][locale],
    save: (name: string) =>
      [
        `Entwurf bei ${name} sichern und wechseln`,
        `Save draft in ${name} and switch`,
        `将草稿保存到 ${name} 并切换`,
      ][locale],
  };
}
