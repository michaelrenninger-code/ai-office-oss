const messages = {
  calendarTime: [
    'Aktueller Kalendereintrag',
    'Current calendar entry',
    '当前日历记录',
  ],
  reviewScope: [
    'Terminwunsch, Fahrzeiten und Rest der Tour prüfen.',
    'Review the requested time, travel and the rest of the tour.',
    '核查期望的时间、行驶时间和后续行程。',
  ],
} as const;

export function officeCalendarVisitText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof messages) => messages[key][index];
}
