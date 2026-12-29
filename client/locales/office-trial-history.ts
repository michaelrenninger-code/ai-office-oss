const en = {
  older: 'Older runs',
  newer: 'Newer runs',
  pageScope: 'Filter applies to this page.',
  outcome: 'Test outcome',
  all: 'All outcomes',
  completed: 'Completed',
  blocked: 'Blocked',
  ignored: 'Skipped',
  noMatches: 'No test runs match this filter.',
  retry: 'Retry history read',
  back: 'Back to test history',
};

const de: typeof en = {
  older: 'Ältere Testläufe',
  newer: 'Neuere Testläufe',
  pageScope: 'Der Filter gilt für diese Seite.',
  outcome: 'Testergebnis filtern',
  all: 'Alle Ergebnisse',
  completed: 'Abgeschlossen',
  blocked: 'Gesperrt',
  ignored: 'Übersprungen',
  noMatches: 'Zu diesem Filter gibt es keine Testläufe.',
  retry: 'Testverlauf erneut laden',
  back: 'Zurück zum Testverlauf',
};

const zh: typeof en = {
  older: '更早的测试',
  newer: '较新的测试',
  pageScope: '筛选仅适用于本页。',
  outcome: '筛选测试结果',
  all: '所有结果',
  completed: '已完成',
  blocked: '已阻止',
  ignored: '已跳过',
  noMatches: '没有符合此筛选条件的测试运行。',
  retry: '重新加载测试历史',
  back: '返回测试历史',
};

export function trialHistoryCopy(language: string) {
  return language.startsWith('de') ? de : language.startsWith('zh') ? zh : en;
}
