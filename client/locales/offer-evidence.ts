const labels = {
  open: ['Regel öffnen', 'Open rule', '打开规则'],
  title: ['Angebot ohne Antwort', 'Offer without a reply', '未收到回复的报价'],
  proof: ['Angebotsbeleg', 'Offer document', '报价凭证'],
  rule: ['Regel', 'Rule', '规则'],
  wait: [
    'Kalendertage ab Angebotsdatum',
    'calendar days after the offer date',
    '个自然日（自报价日期起）',
  ],
  minimum: ['Mindestbetrag', 'Minimum amount', '最低金额'],
  task: ['Meine Aufgabe', 'My task', '我的任务'],
  loading: ['Beleg wird geprüft …', 'Checking document…', '正在检查凭证…'],
  denied: [
    'Der Beleg ist nicht verfügbar.',
    'This document is unavailable.',
    '无法查看此凭证。',
  ],
};
export function evidenceText(language: string) {
  const i = language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof labels) => labels[key][i];
}
