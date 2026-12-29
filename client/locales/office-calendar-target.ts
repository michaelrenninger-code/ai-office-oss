const copy = {
  title: [
    'Eigener CRM-Aufgabenkalender',
    'My CRM task calendar',
    '我的 CRM 任务日历',
  ],
  check: ['Aufgabenzeitpunkte prüfen', 'Check task times', '检查任务时间'],
  again: ['Aktuellen Stand neu prüfen', 'Check current state', '检查当前状态'],
  readback: [
    'Stand erneut abgleichen',
    'Verify the snapshot again',
    '重新核对快照',
  ],
  pending: ['Aufgaben werden geprüft …', 'Checking tasks…', '正在检查任务…'],
  blocked: [
    'Reservierung gesperrt im CRM-Aufgabenkalender. Er zeigt Fälligkeiten einzelner Aufgaben.',
    'Reservation blocked in the CRM task calendar. It shows individual task due times.',
    'CRM 任务日历中的预约已禁用。该日历显示各任务的到期时间。',
  ],
  present: [
    'Im Zeitraum liegt mindestens ein sichtbarer eigener Aufgabenzeitpunkt.',
    'At least one visible due time for your own tasks falls in this interval.',
    '在此时段内至少有一个可见的本人任务到期时间。',
  ],
  noneVisible: [
    'Im Zeitraum liegt kein sichtbarer eigener Aufgabenzeitpunkt.',
    'No visible due time for your own tasks falls in this interval.',
    '在此时段内没有可见的本人任务到期时间。',
  ],
  unknown: [
    'Die Terminverfügbarkeit bleibt unbekannt.',
    'Appointment availability remains unknown.',
    '预约可用性仍未知。',
  ],
  window: ['Geprüfter Zeitraum', 'Checked interval', '所检查的时段'],
  utc: ['UTC-Zeitraum', 'UTC interval', 'UTC 时段'],
  minutes: ['Minuten', 'minutes', '分钟'],
  matched: [
    'Der gelesene Stand stimmt mit der ersten Prüfung überein.',
    'The readback matches the first check.',
    '回读与首次检查一致。',
  ],
  changed: [
    'Der Stand hat sich geändert oder die Probe ist überholt. Bitte neu prüfen.',
    'The snapshot changed or the trial was superseded. Run a fresh check.',
    '快照已更改或测试版本已过期。请重新检查。',
  ],
  error: [
    'Der Kalenderstand konnte nicht gelesen werden. Zugriff und Testlauf prüfen.',
    'Could not read the calendar snapshot. Check access and the trial.',
    '无法读取日历快照。请检查访问权限和测试。',
  ],
} as const;

export function calendarTargetText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof copy) => copy[key][column];
}

const reservationCopy = {
  title: ['Terminreservierung', 'Appointment reservation', '预约'],
  blocked: [
    'Reservierung gesperrt. Es ist kein Terminkalender angeschlossen.',
    'Reservation blocked. No appointment calendar is connected.',
    '预约已禁用。尚未连接预约日历。',
  ],
  unverified: [
    'Buchungsstand muss nachgelesen werden.',
    'Read back the booking status to continue.',
    '请先回读预约状态。',
  ],
  missing: [
    'Für diesen Testlauf wurde keine Reservierung gefunden.',
    'No reservation was found for this trial.',
    '未找到此测试运行的预约。',
  ],
  available: [
    'Der Zeitraum war bei der Prüfung frei.',
    'The interval was available when checked.',
    '检查时此时段可用。',
  ],
  occupied: [
    'Der Zeitraum ist belegt. Für eine neue Freigabe bitte erneut prüfen.',
    'The interval is occupied. Check again before confirming.',
    '该时段已被占用。请重新检查后再确认。',
  ],
  reserved: ['Termin reserviert.', 'Appointment reserved.', '预约成功。'],
  receipt: ['Buchungsbeleg', 'Reservation receipt', '预约凭证'],
  utc: copy.utc,
  check: [
    'Terminkalender prüfen',
    'Check appointment calendar',
    '检查预约日历',
  ],
  readback: ['Reservierung nachlesen', 'Read back reservation', '回读预约'],
  cancel: ['Bestätigung verwerfen', 'Discard confirmation', '放弃确认'],
  confirm: [
    'Ich bestätige genau den angezeigten UTC-Zeitraum.',
    'I confirm the exact UTC interval shown.',
    '我确认所显示的确切 UTC 时段。',
  ],
  reserve: [
    'Bestätigten Zeitraum reservieren',
    'Reserve confirmed interval',
    '预约已确认的时段',
  ],
  reading: ['Kalender wird gelesen …', 'Reading calendar…', '正在读取日历…'],
  reserving: [
    'Termin wird reserviert …',
    'Reserving appointment…',
    '正在预约…',
  ],
  uncertain: [
    'Die Buchung konnte nicht bestätigt werden. Bitte den Buchungsstand nachlesen.',
    'The booking could not be confirmed. Read back the booking status.',
    '无法确认预约结果。请回读预约状态。',
  ],
  checkError: [
    'Der Zeitraum konnte nicht geprüft werden. Bitte den Zugriff und den gespeicherten Testlauf prüfen.',
    'The interval could not be checked. Verify access and the saved trial.',
    '无法检查该时段。请核实访问权限及保存的测试运行。',
  ],
  readError: [
    'Der Buchungsstand konnte nicht gelesen werden. Bitte den Zugriff und den gespeicherten Testlauf prüfen.',
    'The booking status could not be read. Verify access and the saved trial.',
    '无法读取预约状态。请核实访问权限及保存的测试运行。',
  ],
} as const;

export function calendarReservationText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof reservationCopy) => reservationCopy[key][column];
}

const controlCopy = {
  date: ['Datum', 'Date', '日期'],
  badZone: ['Zeitzone prüfen.', 'Check the time zone.', '请检查时区。'],
  previousMonth: ['Vormonat', 'Previous month', '上个月'],
  nextMonth: ['Folgemonat', 'Next month', '下个月'],
  month: ['Monat', 'Month', '月'],
  year: ['Jahr', 'Year', '年'],
  clear: ['Wert leeren', 'Clear value', '清除值'],
  today: ['Heute', 'Today', '今天'],
  tomorrow: ['Morgen', 'Tomorrow', '明天'],
  nextBusinessDay: ['Nächster Werktag', 'Next business day', '下一个工作日'],
  badLocalTime: [
    'Ortszeit fehlt oder ist doppelt. Uhrzeit prüfen.',
    'The local time is missing or ambiguous. Check the time.',
    '本地时间不存在或有歧义。请检查时间。',
  ],
  chooseTime: ['Uhrzeit auswählen', 'Select a time', '选择时间'],
  time24: ['Uhrzeit · 24 Stunden', 'Time · 24-hour clock', '时间 · 24 小时制'],
  fineTime: [
    'Stunde und Minute auswählen',
    'Select hour and minute',
    '选择小时和分钟',
  ],
  hour: ['Stunde', 'Hour', '小时'],
  minute: ['Minute', 'Minute', '分钟'],
  minuteAbbreviation: ['Min.', 'min', '分钟'],
} as const;

export function calendarControlText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof controlCopy) => controlCopy[key][column];
}
