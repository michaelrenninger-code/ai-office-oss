const labels = {
  status: [
    'Die Ausführung konnte nicht bestätigt werden. Prüfen Sie den gespeicherten Stand.',
    'Execution could not be confirmed. Check the saved status.',
    '无法确认执行结果。请检查已保存的状态。',
  ],
  check: ['Stand prüfen', 'Check saved status', '检查已保存的状态'],
  failed: [
    'Der gespeicherte Stand ist gerade nicht verfügbar.',
    'The saved status is currently unavailable.',
    '暂时无法读取已保存的状态。',
  ],
};

export function planRecoveryText(language: string, key: keyof typeof labels) {
  return labels[key][
    language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1
  ];
}
