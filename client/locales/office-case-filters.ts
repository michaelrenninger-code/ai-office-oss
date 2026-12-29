const words = {
  title: ['Belegfilter', 'Evidence filters', '凭证筛选'],
  contact: ['Kontakt', 'Contact', '联系人'],
  day: ['Belegdatum', 'Evidence date', '凭证日期'],
  type: ['Art', 'Type', '类型'],
  due: ['Frist', 'Deadline', '期限'],
  all: ['Alle', 'All', '全部'],
  searchCopies: [
    'Anhangstellen durchsuchen',
    'Search attachment locations',
    '搜索附件位置',
  ],
  searchMoreCopies: [
    'Weitere Anhangstellen durchsuchen',
    'Search more attachment locations',
    '搜索更多附件位置',
  ],
  searchingCopies: [
    'Anhangstellen werden durchsucht.',
    'Searching attachment locations.',
    '正在搜索附件位置。',
  ],
  stopCopySearch: [
    'Anhangsuche beenden',
    'Stop attachment search',
    '停止搜索附件',
  ],
  copySearchInterrupted: [
    'Die Suche wurde unterbrochen. Weitere Anhangstellen erneut durchsuchen.',
    'The search was interrupted. Retry to check the remaining attachment locations.',
    '搜索已中断。请重试并核实剩余的附件位置。',
  ],
  copySearchFailed: [
    'Die Anhangstellen konnten nicht durchsucht werden.',
    'Could not search the attachment locations.',
    '无法搜索附件位置。',
  ],
} as const;

export function officeCaseFiltersText(language: string) {
  const index = language === 'de' ? 0 : language === 'zh' ? 2 : 1;
  return (key: keyof typeof words) => words[key][index];
}

export function copySearchCounts(
  locale: string,
  checked: number,
  total: number,
  hits: number,
) {
  const format = new Intl.NumberFormat(locale);
  const c = format.format(checked);
  const t = format.format(total);
  const h = format.format(hits);
  if (locale.startsWith('de'))
    return [`${c} von ${t} Anhangstellen geprüft`, `${h} Treffer vor Filtern`];
  if (locale.startsWith('zh'))
    return [`已检查 ${t} 处附件位置中的 ${c} 处`, `筛选前有 ${h} 个结果`];
  return [
    `${c} of ${t} attachment locations checked`,
    `${h} ${hits === 1 ? 'match' : 'matches'} before filters`,
  ];
}
