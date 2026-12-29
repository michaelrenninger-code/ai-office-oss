const words = {
  title: ['Angebotsfilter', 'Offer filter', '报价筛选'],
  off: ['Aus', 'Off', '关闭'],
  on: ['Ein', 'On', '开启'],
  amount: ['Mindestbetrag in EUR', 'Minimum amount in EUR', '最低金额（欧元）'],
  amountError: [
    'Gib einen Betrag ab 0 EUR mit höchstens zwei Nachkommastellen ein.',
    'Enter an amount of EUR 0 or more with up to two decimal places.',
    '请输入不低于 0 欧元且最多两位小数的金额。',
  ],
  apply: ['Mindestbetrag übernehmen', 'Apply minimum amount', '应用最低金额'],
  pending: [
    'Übernimm den Mindestbetrag oder schalte den Angebotsfilter aus.',
    'Apply the minimum amount or turn off the offer filter.',
    '请应用最低金额或关闭报价筛选。',
  ],
  turnOff: [
    'Schalte den Angebotsfilter aus, bevor du den Auslöser oder die Startart wechselst.',
    'Turn off the offer filter before changing the trigger or start mode.',
    '更改触发器或启动方式前，请关闭报价筛选。',
  ],
  wait: [
    'Kalendertage ab Angebotsdatum',
    'Calendar days from the offer date',
    '自报价日期起的日历天数',
  ],
  legacyWait: [
    'Bisherige Wartezeit in Tagen',
    'Existing wait in days',
    '现有等待天数',
  ],
  preview: ['Vorschau der Angebotsregel', 'Offer rule preview', '报价规则预览'],
  fromAmount: [
    'Angebote ab einschließlich {value} EUR.',
    'Offers of at least EUR {value}.',
    '金额达到 {value} 欧元的报价（含等于）。',
  ],
  fromDate: [
    'Bei fehlender Antwort nach {value} Kalendertagen ab Angebotsdatum.',
    'If there is no reply after {value} calendar days from the offer date.',
    '自报价日期起 {value} 个日历日后仍未收到回复。',
  ],
  priorRule: [
    'Der Angebotsfilter ist aus. Die bisherige Regel für fehlende Antworten gilt.',
    'The offer filter is off. The existing missing-reply rule applies.',
    '报价筛选已关闭。未收到回复时仍使用现有规则。',
  ],
  chosenOutput: [
    'Persönliche Aufgabe · Zuständig: Ich. Kein Mailversand.',
    'Personal task · Assigned to me. No email is sent.',
    '个人任务 · 负责人：我。不发送电子邮件。',
  ],
  chooseOutput: [
    'Als Ergebnis ausschließlich Nachverfolgen (O5) wählen, die Aufgabe benennen und die Zuständigkeit auf Ich setzen.',
    'Choose Follow-up (O5) as the sole result, name the task and assign it to yourself.',
    '请选择跟进（O5）作为唯一结果，为任务命名，并将负责人设为自己。',
  ],
  eventIssue: [
    'Die Angebotsregel braucht eine Automation, die nur beim Ereignis „Antwort fehlt“ startet.',
    'The offer rule requires an automation that starts only when a reply is missing.',
    '报价规则需要仅在未收到回复时启动的自动化。',
  ],
  sampleTitle: [
    'Synthetische Angebotsprobe',
    'Synthetic offer test',
    '模拟报价测试',
  ],
  sampleAmount: [
    'Angebotsbetrag in EUR',
    'Offer amount in EUR',
    '报价金额（欧元）',
  ],
  sampleDate: [
    'Angebotsdatum in der Probe',
    'Sample offer date',
    '模拟报价日期',
  ],
  observedDay: ['Prüfdatum', 'Check date', '检查日期'],
  sampleReply: [
    'Antwort im Testverlauf',
    'Reply in the test thread',
    '测试会话中的回复',
  ],
  noReply: ['Keine Antwort', 'No reply', '无回复'],
  automatic: ['Automatische Antwort', 'Automatic reply', '自动回复'],
  answer: ['Fachliche Antwort', 'Substantive reply', '实质性回复'],
  unclear: ['Unklare Antwort', 'Unclear reply', '回复不明确'],
  dateIssue: [
    'Wähle ein Prüfdatum ab dem Angebotsdatum.',
    'Choose a check date on or after the offer date.',
    '请选择不早于报价日期的检查日期。',
  ],
  bindingsIssue: [
    'Entferne für diese Regel die bisherige Startkonfiguration, zusätzliche Schritte oder einen gebundenen Agenten, falls vorhanden.',
    'Remove the existing trigger configuration, extra steps or an assigned agent if present.',
    '如果存在旧触发配置、附加步骤或已分配的智能体，请先移除。',
  ],
} as const;

export function officeOfferText(language = 'de-DE') {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words, value = '') =>
    words[key][column].replace('{value}', () => value);
}
