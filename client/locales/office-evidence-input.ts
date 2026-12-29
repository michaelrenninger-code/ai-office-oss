type Copy = readonly [german: string, english: string, chinese: string];

const labels = {
  title: ['Synthetische Belegdaten', 'Synthetic evidence data', '合成证据数据'],
  hint: [
    'Gib die Belegdaten in die Felder ein. Die fachliche Prüfung folgt nach deiner Bestätigung.',
    'Enter the evidence in these fields. The review runs after you confirm.',
    '请在字段中填写证据数据。确认后将执行业务检查。',
  ],
  incomplete: [
    'Vervollständige die Pflichtfelder und Listen.',
    'Complete the required fields and lists.',
    '请填写必填字段并补充所需列表。',
  ],
  tooLarge: [
    'Kürze den Auszug auf höchstens 4.000 Zeichen.',
    'Shorten the excerpt to no more than 4,000 characters.',
    '请将摘录缩短至最多 4,000 个字符。',
  ],
  minimumRow: [
    'Mindestens einen Eintrag ergänzen.',
    'Add at least one entry.',
    '请至少添加一条记录。',
  ],
  chooseZone: ['Ortszeitzone wählen', 'Choose local time zone', '选择当地时区'],
  findZone: [
    'Stadt oder Zeitzone suchen',
    'Search for a city or time zone',
    '搜索城市或时区',
  ],
  utcOffset: ['Abstand zu UTC', 'UTC offset', '与 UTC 的时差'],
  offsetHint: [
    'UTC oder Zeitabstand mit Vorzeichen und Doppelpunkt eingeben.',
    'Enter UTC or a signed time offset with a colon.',
    '请输入 UTC 或含正负号和冒号的时差。',
  ],
  originalRows: [
    'Position, Menge, Einheit und Datum aus jeder Zeile des Belegs übernehmen.',
    'Enter the line number, quantity, unit, and date from each line of the document.',
    '请录入原始单据每一行的行号、数量、单位和日期。',
  ],
  useOriginal: ['Originaltext bearbeiten', 'Edit original text', '编辑原文'],
  useRows: ['Belegzeilen bearbeiten', 'Edit document rows', '编辑单据行'],
  originalFormat: [
    'Je Zeile Position, Menge, Einheit und Datum durch Leerzeichen oder Tabulatoren trennen.',
    'Separate the line number, quantity, unit and date with spaces or tabs on each line.',
    '每行的行号、数量、单位和日期用空格或制表符分隔。',
  ],
  dateFormat: ['Jahr-Monat-Tag', 'Year-month-day', '年-月-日'],
  evidenceLink: [
    'Übernimm die Kennung aus dem zugehörigen Beleg.',
    'Use the identifier from the corresponding original.',
    '请使用对应原始凭证中的标识符。',
  ],
  currencyFormat: [
    'Dreibuchstabiger Währungscode',
    'Three-letter currency code',
    '三字母货币代码',
  ],
  decimalFormat: [
    'Bis zu sechs Nachkommastellen',
    'Up to six decimal places',
    '最多六位小数',
  ],
  optionalField: [
    'Optionales Feld hinzufügen',
    'Add optional field',
    '添加可选字段',
  ],
  add: ['Eintrag hinzufügen', 'Add entry', '添加条目'],
  remove: ['Entfernen', 'Remove', '移除'],
  choose: ['Bitte wählen', 'Select', '请选择'],
  chooseDate: ['Datum wählen', 'Choose date', '选择日期'],
  unknownDate: ['Datum unbekannt', 'Date unknown', '日期未知'],
  emptyList: ['Keine Einträge', 'No entries', '暂无条目'],
  entryRange: [
    'Einträge {first}–{last}',
    'Entries {first}–{last}',
    '条目 {first}–{last}',
  ],
  pasteJson: ['JSON einfügen', 'Paste JSON', '粘贴 JSON'],
  editFields: ['Felder bearbeiten', 'Edit fields', '编辑字段'],
  sourceDetails: [
    'Geprüften Belegauszug ansehen',
    'View reviewed evidence excerpt',
    '查看已检查的证据摘录',
  ],
  reuseSource: [
    'Beleg als Eingabe verwenden',
    'Use evidence as input',
    '将证据用作输入',
  ],
  reused: [
    'Der geprüfte Auszug wurde übernommen. Du kannst ihn vor der Vorschau bearbeiten.',
    'The reviewed excerpt is loaded. You can edit it before opening the preview.',
    '已载入检查过的摘录，你可以在预览前进行编辑。',
  ],
} satisfies Record<string, Copy>;

const fields = new Map<string, Copy>([
  ['accountId', ['Postfach-ID', 'Mailbox ID', '邮箱 ID']],
  ['approval', ['Freigabebeleg', 'Approval evidence', '批准证据']],
  ['article', ['Artikel', 'Article', '商品']],
  [
    'at',
    [
      'Prüfzeitpunkt mit Zeitzone',
      'Review timestamp with time zone',
      '含时区的检查时间',
    ],
  ],
  ['basis', ['Preismenge', 'Price quantity', '计价数量']],
  ['batch', ['Charge', 'Batch', '批次']],
  ['bufferMinutes', ['Puffer in Minuten', 'Buffer in minutes', '缓冲分钟数']],
  ['campaignId', ['Kampagnen-ID', 'Campaign ID', '活动 ID']],
  ['cancellation', ['Stornobeleg', 'Cancellation evidence', '取消凭证']],
  ['claims', ['Aussagen mit Beleg', 'Claims with evidence', '有证据的声明']],
  ['companyEvidence', ['Firmenbeleg', 'Company evidence', '公司证据']],
  ['companyId', ['Firmen-ID', 'Company ID', '公司 ID']],
  ['conditions', ['Konditionen', 'Terms', '条款']],
  ['confirmed', ['Bestätigt', 'Confirmed', '已确认']],
  [
    'confirmedAppointment',
    ['Bestätigter Termin', 'Confirmed appointment', '已确认预约'],
  ],
  ['confirmedDate', ['Bestätigtes Datum', 'Confirmed date', '已确认日期']],
  [
    'confirmedVersion',
    ['Bestätigte Fassung', 'Confirmed version', '已确认版本'],
  ],
  ['contactId', ['Kontakt-ID', 'Contact ID', '联系人 ID']],
  ['currency', ['Währung', 'Currency', '货币']],
  ['date', ['Datum', 'Date', '日期']],
  ['day', ['Tag', 'Day', '日期']],
  [
    'deliveryToleranceDays',
    ['Liefertoleranz in Tagen', 'Delivery tolerance in days', '交付容差天数'],
  ],
  ['description', ['Beschreibung', 'Description', '说明']],
  ['documentId', ['Dokument-ID', 'Document ID', '文档 ID']],
  ['documents', ['Dokumente', 'Documents', '文档']],
  ['drawingNumber', ['Zeichnungsnummer', 'Drawing number', '图纸编号']],
  [
    'durationMinutes',
    ['Dauer in Minuten', 'Duration in minutes', '时长（分钟）'],
  ],
  ['end', ['Ende', 'End', '结束']],
  ['field', ['Art der Aussage', 'Claim type', '声明类型']],
  ['following', ['Folgetermine', 'Following appointments', '后续预约']],
  [
    'freeWindows',
    [
      'Belegte freie Zeitfenster',
      'Evidenced free time windows',
      '有证据的空闲时段',
    ],
  ],
  ['from', ['Von', 'From', '起始']],
  ['grade', ['Belegstufe', 'Evidence grade', '证据等级']],
  ['id', ['ID', 'ID', 'ID']],
  ['identityRef', ['Identitätsbeleg', 'Identity evidence', '身份凭证']],
  [
    'invoiceDays',
    ['Rechnungsfrist in Tagen', 'Invoice deadline in days', '发票期限天数'],
  ],
  ['items', ['Aufgabeneinträge', 'Task entries', '任务条目']],
  ['kind', ['Art', 'Type', '类型']],
  ['lineId', ['Positions-ID', 'Line ID', '行项目 ID']],
  ['lines', ['Positionen', 'Line items', '行项目']],
  [
    'location',
    ['Ort oder Fundstelle', 'Location or source location', '地点或出处'],
  ],
  ['messageId', ['Nachrichten-ID', 'Message ID', '消息 ID']],
  ['messages', ['Nachrichten', 'Messages', '消息']],
  [
    'minutes',
    ['Fahrzeit in Minuten', 'Travel time in minutes', '行程耗时（分钟）'],
  ],
  ['number', ['Vorgangsnummer', 'Project number', '项目编号']],
  ['offer', ['Angebotsdaten', 'Offer details', '报价详情']],
  ['offers', ['Angebote', 'Offers', '报价']],
  ['open', ['Offen', 'Open', '未完成']],
  ['openQuantity', ['Offene Menge', 'Outstanding quantity', '剩余数量']],
  ['orderId', ['Auftrags-ID', 'Order ID', '订单 ID']],
  [
    'original',
    ['Ursprünglicher Belegtext', 'Original evidence text', '原始证据文本'],
  ],
  ['policy', ['Fristen und Zeitraum', 'Deadlines and period', '期限和时段']],
  ['position', ['Position', 'Line number', '行号']],
  ['previous', ['Vorheriger Termin', 'Previous appointment', '前一预约']],
  ['price', ['Preis', 'Price', '价格']],
  ['priceBasis', ['Preisbasis', 'Price basis', '计价基础']],
  ['projects', ['Offene Vorgänge', 'Open projects', '未结项目']],
  ['quantity', ['Menge', 'Quantity', '数量']],
  [
    'received',
    [
      'Eingangszeit mit Zeitzone',
      'Received timestamp with time zone',
      '含时区的接收时间',
    ],
  ],
  ['ref', ['Belegreferenz', 'Evidence reference', '证据引用']],
  ['reference', ['Belegreferenz', 'Evidence reference', '证据引用']],
  ['replies', ['Rückmeldungen', 'Replies', '回复']],
  ['reportEndDay', ['Letzter Berichtstag', 'Last report day', '报告截止日']],
  [
    'reportFreshMinutes',
    [
      'Berichtsaktualität in Minuten',
      'Report freshness in minutes',
      '报告新鲜度（分钟）',
    ],
  ],
  ['reportStartDay', ['Erster Berichtstag', 'First report day', '报告起始日']],
  ['request', ['Anfrage', 'Request', '请求']],
  ['requested', ['Gewünschter Termin', 'Requested appointment', '期望预约']],
  [
    'responsibility',
    ['Zuständigkeitsbeleg', 'Responsibility evidence', '职责凭证'],
  ],
  ['revision', ['Zeichnungsstand', 'Drawing revision', '图纸版本']],
  ['role', ['Rolle', 'Role', '角色']],
  ['roles', ['Rollenverlauf', 'Role history', '角色历史']],
  ['rows', ['Belegzeilen', 'Evidence rows', '证据行']],
  ['scope', ['Geltungsbereich', 'Scope', '范围']],
  ['start', ['Beginn', 'Start', '开始']],
  ['status', ['Status', 'Status', '状态']],
  ['tasks', ['Aufgabenbestand', 'Existing tasks', '现有任务']],
  ['time', ['Uhrzeit', 'Time', '时间']],
  ['timeZone', ['Zeitzone', 'Time zone', '时区']],
  ['to', ['Nach', 'To', '到达']],
  ['tour', ['Tourende', 'Tour end', '行程结束']],
  ['travel', ['Fahrzeiten', 'Travel times', '行程耗时']],
  ['unit', ['Einheit', 'Unit', '单位']],
  ['until', ['Bis', 'Until', '截止']],
  ['userId', ['Zuständige Benutzer-ID', 'Responsible user ID', '负责用户 ID']],
  ['value', ['Belegter Wert', 'Evidenced value', '有证据的值']],
  ['version', ['Fassung', 'Version', '版本']],
  ['zone', ['Zeitzone', 'Time zone', '时区']],
]);
const context = new Map<string, Copy>([
  [
    'demometal-employer.companyId',
    [
      'Firma für den Widerspruchsabgleich',
      'Company for matching opt-outs',
      '用于匹配异议的公司',
    ],
  ],
  ['demometal-employer.roles.role', ['Tätigkeit', 'Job role', '职务']],
  [
    'demometal-employer.roles.from',
    ['Beginn der Tätigkeit', 'Role start date', '任职开始日期'],
  ],
  [
    'demometal-employer.roles.until',
    ['Ende der Tätigkeit', 'Role end date', '任职结束日期'],
  ],
  [
    'demometal-project.request',
    ['Angefragte Zeichnung', 'Drawing in the request', '询价图纸'],
  ],
  [
    'demometal-project.projects',
    ['Vergleichsvorgänge', 'Projects to compare', '待比较项目'],
  ],
  [
    'demometal-project.projects.approval.date',
    ['Freigabedatum', 'Approval date', '批准日期'],
  ],
  [
    'demometal-follow-up.messages',
    ['Bisherige Korrespondenz', 'Previous correspondence', '既往通信'],
  ],
  ['demometal-follow-up.tasks.items.id', ['Aufgaben-ID', 'Task ID', '任务 ID']],
  [
    'demometal-potenzial.companyEvidence',
    [
      'Beleg zur Firma und Zeichnung',
      'Evidence for the company and drawing',
      '公司和图纸凭证',
    ],
  ],
  ['demometal-potenzial.claims.value', ['Aussage', 'Finding', '结论']],
  [
    'akquise-ruecklauf.replies.kind',
    ['Art der Rückmeldung', 'Reply classification', '回复分类'],
  ],
  [
    'akquise-ruecklauf.replies.confirmed',
    ['Zuordnung bestätigt', 'Match confirmed', '匹配已确认'],
  ],
  ['np-calloff.documents.id', ['Beleg-ID', 'Document ID', '凭证 ID']],
  [
    'np-calloff.documents.original',
    [
      'Positionen im Originalbeleg',
      'Lines in the original document',
      '原始凭证中的行项目',
    ],
  ],
  [
    'np-calloff.lines.confirmedDate',
    ['Bestätigter Liefertermin', 'Confirmed delivery date', '已确认的交货日期'],
  ],
  [
    'np-visit-change.confirmed',
    ['Bestätigter Termin', 'Confirmed appointment', '已确认预约'],
  ],
  ['np-visit-change.*.location', ['Ort', 'Location', '地点']],
  [
    'np-visit-change.travel.from',
    ['Abfahrtsort', 'Departure location', '出发地'],
  ],
  ['np-visit-change.travel.to', ['Zielort', 'Destination', '目的地']],
  ['np-batch.documents', ['Chargenbelege', 'Batch documents', '批次凭证']],
  ['np-batch.documents.id', ['Dokument-ID', 'Document ID', '文档 ID']],
  [
    'np-batch.documents.rows.location',
    ['Fundstelle im Beleg', 'Location in the document', '凭证中的位置'],
  ],
  ['np-antwort.offers.id', ['Angebots-ID', 'Quote ID', '报价 ID']],
  ['np-antwort.offers.from', ['Gültig ab', 'Valid from', '生效时间']],
  ['np-antwort.offers.until', ['Gültig bis', 'Valid until', '有效期至']],
  [
    'np-antwort.conditions',
    ['Bestätigte Konditionen', 'Confirmed terms', '已确认条款'],
  ],
  [
    'np-antwort.offers.offer.conditions',
    ['Konditionen im Angebot', 'Terms in the quote', '报价条款'],
  ],
]);

const options = new Map<string, Copy>([
  ['true', ['Ja', 'Yes', '是']],
  ['false', ['Nein', 'No', '否']],
  ['objection', ['Widerspruch', 'Objection', '异议']],
  ['reply', ['Antwort', 'Reply', '回复']],
  ['automatic', ['Automatische Antwort', 'Automatic reply', '自动回复']],
  ['outbound', ['Ausgehend', 'Outbound', '发出']],
  ['open', ['Offen', 'Open', '未完成']],
  ['closed', ['Geschlossen', 'Closed', '已关闭']],
  ['company', ['Firma', 'Company', '公司']],
  ['group', ['Unternehmensgruppe', 'Company group', '企业集团']],
  ['industry', ['Branche', 'Industry', '行业']],
  ['part-class', ['Teileklasse', 'Part category', '零件类别']],
  ['purchasing', ['Einkauf', 'Purchasing', '采购']],
  ['contact', ['Kontakt', 'Contact', '联系人']],
  ['mail', ['E-Mail', 'Email', '电子邮件']],
  ['Verbindungselemente', ['Verbindungselemente', 'Fasteners', '紧固件']],
  [
    'Andere Teileklasse',
    ['Andere Teileklasse', 'Other part category', '其他零件类别'],
  ],
  ['responsibility', ['Zuständigkeit', 'Responsibility', '职责']],
  ['title', ['Position', 'Job title', '职位']],
  ['confirmed', ['Bestätigt', 'Confirmed', '已确认']],
  ['uncertain', ['Unklar', 'Uncertain', '不确定']],
  ['verified', ['Verifiziert', 'Verified', '已验证']],
  ['bounced', ['Unzustellbar', 'Bounced', '退信']],
  ['inquiry', ['Anfrage', 'Inquiry', '咨询']],
  ['interest', ['Interesse', 'Interest', '感兴趣']],
  ['personalReply', ['Persönliche Antwort', 'Personal reply', '个人回复']],
  ['optOut', ['Abmeldung', 'Opt-out', '退订']],
  [
    'permanentFailure',
    ['Dauerhaft unzustellbar', 'Permanent failure', '持续投递失败'],
  ],
  ['ambiguous', ['Mehrdeutig', 'Ambiguous', '含义不明']],
  ['Lieferung', ['Lieferung', 'Delivery', '交付']],
  ['Rechnung', ['Rechnung', 'Invoice', '发票']],
  ['Avis', ['Avis', 'Notice', '通知']],
  ['net', ['Netto', 'Net', '净额']],
  ['gross', ['Brutto', 'Gross', '总额']],
]);

export function evidenceText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return {
    language: (['de', 'en', 'zh'] as const)[index],
    label: (key: keyof typeof labels) => labels[key][index],
    field: (key: string, path: readonly string[] = []) =>
      (context.get(path.join('.')) ??
        context.get([path[0], '*', key].join('.')) ??
        fields.get(key))?.[index] ?? key,
    option: (key: string) => options.get(key)?.[index] ?? key,
    row: (position: number) =>
      [`Eintrag ${position}`, `Entry ${position}`, `条目 ${position}`][index],
    add: (label: string) =>
      [
        `Eintrag hinzufügen · ${label}`,
        `Add entry · ${label}`,
        `添加条目 · ${label}`,
      ][index],
    remove: (label: string) =>
      [`Entfernen · ${label}`, `Remove · ${label}`, `移除 · ${label}`][index],
  };
}

export type EvidenceText = ReturnType<typeof evidenceText>;
