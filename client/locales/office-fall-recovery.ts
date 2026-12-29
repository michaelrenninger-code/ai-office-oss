const de = {
  reply: 'Fortsetzung pausiert. Rückmeldung manuell prüfen.',
  source:
    'Fortsetzung pausiert. Quelle fehlt oder der geprüfte Stand hat sich geändert.',
};
const en: typeof de = {
  reply: 'Continuation paused. Review the reply manually.',
  source:
    'Continuation paused. The source is missing or the reviewed version has changed.',
};
const zh: typeof de = {
  reply: '继续操作已暂停。请人工核对回复。',
  source: '继续操作已暂停。来源缺失或已审核版本发生了变更。',
};

export function casePauseText(language: string) {
  return language.startsWith('de') ? de : language.startsWith('zh') ? zh : en;
}
