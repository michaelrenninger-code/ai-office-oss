const words = {
  backReport: ['Zurück zum Bericht', 'Back to report', '返回报表'],
  title: ['Formel', 'Formula', '公式'],
  left: ['Erstes Feld', 'First field', '第一个字段'],
  right: ['Zweites Feld', 'Second field', '第二个字段'],
  operator: ['Rechenzeichen', 'Operator', '运算符'],
  unit: ['Ergebniseinheit', 'Result unit', '结果单位'],
  precision: ['Nachkommastellen', 'Decimal places', '小数位数'],
  pick: ['Feld wählen', 'Choose a field', '选择字段'],
  'crm:companies.annualRevenue': [
    'CRM-Unternehmen · Jahresumsatz',
    'CRM company · Annual revenue',
    'CRM 公司 · 年收入',
  ],
  'crm:opportunities.amount': [
    'CRM-Verkaufschance · Betrag',
    'CRM opportunity · Amount',
    'CRM 商机 · 金额',
  ],
  unavailableOperand: [
    'Feld nicht verfügbar',
    'Field unavailable',
    '字段不可用',
  ],
  nativePreview: [
    'Das Ergebnis wird im Geschäftsdatensatz mit dem passenden CRM-Original berechnet.',
    'The result is calculated on the business record using its matching CRM original.',
    '结果在业务记录中使用匹配的 CRM 原始记录计算。',
  ],
  add: ['Addieren (+)', 'Add (+)', '加法（+）'],
  subtract: ['Subtrahieren (−)', 'Subtract (−)', '减法（−）'],
  multiply: ['Multiplizieren (×)', 'Multiply (×)', '乘法（×）'],
  divide: ['Dividieren (÷)', 'Divide (÷)', '除法（÷）'],
  scalar: ['Ohne Einheit', 'No unit', '无单位'],
  piece: ['Stück', 'Pieces', '件'],
  result: ['Formelergebnis', 'Formula result', '公式结果'],
  results: ['Formelergebnisse', 'Formula results', '公式结果'],
  exact: ['Exakter Wert', 'Exact value', '精确值'],
  currencyRates: ['Kursgrundlagen', 'Exchange rate sources', '汇率依据'],
  currencyRateChoose: [
    'Wechselkurs hinterlegen',
    'Set exchange rate',
    '设置汇率',
  ],
  currencyRateConfirmed: [
    'Bestätigter Wechselkurs',
    'Confirmed exchange rate',
    '已确认的汇率',
  ],
  currencyRateHint: [
    'Gib an, wie viel eine Einheit der Ausgangswährung in der Zielwährung wert ist.',
    'Enter how much one unit of the source currency is worth in the target currency.',
    '请输入一单位原币对应的目标币金额。',
  ],
  currencyRateFrom: ['Ausgangswährung', 'Source currency', '原币'],
  currencyRateTo: ['Zielwährung', 'Target currency', '目标币'],
  currencyRateValue: ['Kurs pro Einheit', 'Rate per unit', '每单位汇率'],
  currencyRateDate: ['Kursdatum', 'Rate date', '汇率日期'],
  currencyRateSource: ['Kursquelle', 'Rate source', '汇率来源'],
  currencyRateConfirm: [
    'Kursgrundlage übernehmen',
    'Confirm exchange rate',
    '确认汇率依据',
  ],
  currencyRateRemove: [
    'Kursgrundlage entfernen',
    'Remove exchange rate',
    '移除汇率依据',
  ],
  previousLoad: [
    'Vorige Formel laden',
    'Load previous formula',
    '加载上一版公式',
  ],
  previousLoading: [
    'Vorige Formel wird geladen …',
    'Loading previous formula…',
    '正在加载上一版公式…',
  ],
  previousLoaded: [
    'Vorige Formel als Entwurf geladen.',
    'Previous formula loaded as a draft.',
    '已将上一版公式加载为草稿。',
  ],
  previousNone: [
    'Keine vorige Formel verfügbar.',
    'No previous formula available.',
    '没有可用的上一版公式。',
  ],
  previousChanged: [
    'Der Profilstand hat sich geändert. Öffne das Feld erneut.',
    'The profile revision has changed. Reopen the field.',
    '工作档案版本已变更。请重新打开该字段。',
  ],
  previousFailed: [
    'Die vorige Formel konnte nicht geladen werden.',
    'The previous formula could not be loaded.',
    '无法加载上一版公式。',
  ],
  legacy: [
    'Für dieses Feld ist keine Formel hinterlegt.',
    'No formula is stored for this field.',
    '此字段尚未保存公式。',
  ],
  missing: [
    'Ein Eingabewert oder ein Eingabefeld fehlt.',
    'An input value or field is missing.',
    '缺少输入值或输入字段。',
  ],
  unavailable: [
    'Ein Eingabefeld ist nicht verfügbar.',
    'An input field is unavailable.',
    '有一个输入字段不可用。',
  ],
  unitMismatch: [
    'Die Einheiten passen für diese Berechnung nicht zusammen.',
    'The units are incompatible for this calculation.',
    '单位不适用于此计算。',
  ],
  divisionByZero: [
    'Division durch null. Es gibt kein Ergebnis.',
    'Division by zero. No result is available.',
    '除数为零，无法得出结果。',
  ],
  cycle: [
    'Die Formel verweist im Kreis auf ein Feld.',
    'The formula contains a circular reference.',
    '公式包含循环引用。',
  ],
  invalid: [
    'Die Formel oder ein Eingabewert ist ungültig.',
    'The formula or an input value is invalid.',
    '公式或输入值无效。',
  ],
  profile: ['Profil für Formeln', 'Profile for formulas', '公式工作档案'],
  chooseProfile: ['Profil auswählen', 'Select a profile', '选择工作档案'],
  searchResults: ['Formeltreffer', 'Formula matches', '公式匹配结果'],
  reportRecordFormulas: [
    'Alle Formeln dieses Datensatzes',
    'All formulas for this record',
    '此记录的所有公式',
  ],
  reportAllFormulas: [
    'Alle Formeln im Profil',
    'All formulas in this profile',
    '此工作档案中的所有公式',
  ],
  reportNoProfile: [
    'Kein Profil verfügbar.',
    'No profile is available.',
    '没有可用的工作档案。',
  ],
  report: ['Formelbericht', 'Formula report', '公式报表'],
  quantitySearchHint: [
    'Name, ≥ 5 kg oder < 100 EUR',
    'Name, ≥ 5 kg or < 100 EUR',
    '名称、≥ 5 kg 或 < 100 EUR',
  ],
  reportSearch: [
    'Tabellenname, Feldname oder Menge',
    'Table name, field name or quantity',
    '表名、字段名或数量',
  ],
  reportAnyUnit: ['Alle Einheiten', 'All units', '所有单位'],
  reportComparison: ['Vergleich', 'Comparison', '比较方式'],
  lt: ['Kleiner als', 'Less than', '小于'],
  lte: ['Kleiner oder gleich', 'Less than or equal to', '小于或等于'],
  eq: ['Gleich', 'Equal to', '等于'],
  gte: ['Größer oder gleich', 'Greater than or equal to', '大于或等于'],
  gt: ['Größer als', 'Greater than', '大于'],
  reportThreshold: ['Grenzwert', 'Threshold', '阈值'],
  reportOrder: [
    'Werte in passenden Einheiten sortieren',
    'Sort values in compatible units',
    '对兼容单位的数值排序',
  ],
  reportDefaultOrder: ['Nach Name', 'By name', '按名称'],
  reportAsc: ['Aufsteigend', 'Ascending', '升序'],
  reportDesc: ['Absteigend', 'Descending', '降序'],
  reportRun: ['Bericht abrufen', 'Run report', '运行报表'],
  reportReset: ['Filter zurücksetzen', 'Reset filters', '重置筛选条件'],
  reportLoading: ['Bericht wird geladen …', 'Loading report…', '正在加载报表…'],
  reportLongWait: [
    'Der Abruf dauert länger als üblich.',
    'This request is taking longer than usual.',
    '请求耗时比平时更长。',
  ],
  reportEmpty: [
    'Keine passenden Formelergebnisse.',
    'No matching formula results.',
    '没有匹配的公式结果。',
  ],
  reportCount: ['Ergebnisse: {count}', 'Results: {count}', '结果数：{count}'],
  reportGroups: ['Ergebnisse je Einheit', 'Results by unit', '按单位统计结果'],
  reportThresholdUnit: [
    'Wähle die Einheit des Grenzwerts.',
    'Select the unit for the threshold.',
    '请选择阈值的单位。',
  ],
  reportThresholdInvalid: [
    'Gib eine Zahl mit bis zu 36 Vorkommastellen und 12 Nachkommastellen ein.',
    'Enter a number with up to 36 digits before and 12 digits after the decimal separator.',
    '请输入小数点前最多 36 位、小数点后最多 12 位的数字。',
  ],
  reportContextChanged: [
    'Der Bericht passt nicht mehr zum geöffneten Tabellenstand. Lade das Profil neu.',
    'The report no longer matches the open table revision. Reload the profile.',
    '报表与当前表版本不再匹配。请重新加载工作档案。',
  ],
  reportLoadFailed: [
    'Der Bericht konnte nicht geladen werden.',
    'The report could not be loaded.',
    '无法加载报表。',
  ],
  reportExport: ['JSON herunterladen', 'Download JSON', '下载 JSON'],
  reportExporting: [
    'JSON wird abgerufen …',
    'Requesting JSON…',
    '正在请求 JSON…',
  ],
  reportExported: ['Download gestartet.', 'Download started.', '已开始下载。'],
  reportExportFailed: [
    'Die JSON-Datei konnte nicht heruntergeladen werden.',
    'The JSON file could not be downloaded.',
    '无法下载 JSON 文件。',
  ],
} as const;

export function officeFormulaText(language: string | undefined) {
  const index = language?.startsWith('de')
    ? 0
    : language?.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof words) => words[key][index];
}
