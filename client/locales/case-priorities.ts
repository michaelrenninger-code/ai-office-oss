import { caseDayText } from './office-case-day.js';

const words = {
  title: ['Fallübersicht', 'Case overview', '案件概览'],
  next: ['Nächster Schritt', 'Next step', '下一步'],
  more: ['Weitere Einträge', 'More entries', '更多条目'],
  open: ['Akte öffnen', 'Open case', '打开案卷'],
} as const;

export function casePrioritiesText(locale: string) {
  const language = locale.startsWith('de')
    ? 'de'
    : locale.startsWith('zh')
      ? 'zh'
      : 'en';
  const index = language === 'de' ? 0 : language === 'zh' ? 2 : 1;
  return {
    ...caseDayText[language],
    title: words.title[index],
    next: words.next[index],
    more: words.more[index],
    open: words.open[index],
  };
}
