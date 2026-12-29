const labels = {
  open: ['Erinnerungen prüfen', 'Review reminders', '查看提醒'],
  title: [
    'Erinnerungen für importierte Aufgabe',
    'Reminders for an imported task',
    '导入任务的提醒',
  ],
  description: [
    'Importierte Aufgaben aus dem Altbestand lösen erst nach einzelner Übernahme Erinnerungen aus. Erinnerungen gehen nur an Sie als Aufgabenbesitzer und folgen Ihren Mitteilungsregeln.',
    'Tasks from the legacy import become eligible for reminders after individual adoption. Reminders go only to you as the task owner and follow your notification rules.',
    '旧系统导入的任务须逐项确认接管后才可发送提醒。提醒仅发给您这位任务负责人，并遵循您的通知规则。',
  ],
  loading: [
    'Aufgabenstand wird geprüft …',
    'Checking the task…',
    '正在检查任务…',
  ],
  active: [
    'Erinnerungen sind aktiviert.',
    'Reminders are enabled.',
    '提醒已启用。',
  ],
  inactive: [
    'Erinnerungen sind deaktiviert.',
    'Reminders are disabled.',
    '提醒已停用。',
  ],
  activate: [
    'Übernehmen und Erinnerungen aktivieren',
    'Adopt and enable reminders',
    '接管并启用提醒',
  ],
  revoke: ['Übernahme widerrufen', 'Withdraw adoption', '撤销接管'],
  refresh: [
    'Aufgabenstand neu prüfen',
    'Review the task again',
    '重新查看任务',
  ],
  error: [
    'Der aktuelle Aufgabenstand konnte nicht bestätigt werden. Sie können ihn erneut prüfen.',
    'The current task state could not be confirmed. You can review it again.',
    '无法确认当前任务状态。您可以重新查看任务。',
  ],
};

export function taskAdoptionText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof labels) => labels[key][index];
}
