type Copy = readonly [german: string, english: string, chinese: string];

const fields = {
  identifiers: ['Technische Referenzen', 'Technical references', '技术引用'],
  decision: ['Entscheidung', 'Decision', '结论'],
  reason: ['Begründung', 'Reason', '依据'],
  next: ['Nächster Schritt', 'Next step', '下一步'],
  detail: ['Ausführliche Begründung', 'Detailed explanation', '详细依据'],
  unavailable: [
    'Die gespeicherten Ergebnisdetails konnten nicht gelesen werden.',
    'The recorded result details could not be read.',
    '无法读取已保存的结果详情。',
  ],
  contact: ['Kontakt-ID', 'Contact ID', '联系人编号'],
  company: ['Firmen-ID', 'Company ID', '公司编号'],
  contactStop: [
    'Ansprache gesperrt seit',
    'Outreach blocked since',
    '联系禁令起始日',
  ],
  reference: ['Belegreferenz', 'Evidence reference', '证据编号'],
  currentRole: ['Aktuelle Rolle', 'Current role', '当前职务'],
  formerRole: ['Frühere Rolle', 'Previous role', '以往职务'],
  formerRoles: ['Frühere Rollen', 'Previous roles', '以往职务'],
  employer: ['Arbeitgeber-ID', 'Employer ID', '雇主编号'],
  from: ['Beginn', 'Start', '开始'],
  until: ['Ende', 'End', '结束'],
  drawing: ['Zeichnungsnummer', 'Drawing number', '图纸编号'],
  requestedRevision: [
    'Angefragter Index',
    'Requested revision',
    '请求图纸版本',
  ],
  project: ['Vorgangsnummer', 'Project number', '项目编号'],
  projectDate: ['Vorgangsdatum', 'Project date', '项目日期'],
  projectRevision: [
    'Index im Vorgang',
    'Project drawing revision',
    '项目图纸版本',
  ],
  projectCandidates: [
    'Passende offene Vorgänge',
    'Matching open projects',
    '匹配的未结项目',
  ],
  approvalDate: ['Freigabedatum', 'Approval date', '批准日期'],
  openQuantity: ['Offene Menge', 'Outstanding quantity', '剩余数量'],
  lastReply: [
    'Letzte persönliche Antwort',
    'Latest personal reply',
    '最近的本人回复',
  ],
  owner: ['ID der zuständigen Person', 'Responsible person ID', '负责人编号'],
  tasks: ['Offene Wiedervorlagen', 'Open follow-ups', '待处理的跟进事项'],
  task: ['Aufgaben-ID', 'Task ID', '任务编号'],
  industry: ['Branche', 'Industry', '行业'],
  industryEvidence: ['Branchenbelege', 'Industry evidence', '行业凭据'],
  partEvidence: ['Teilebelege', 'Part evidence', '零件凭据'],
  purchasingEvidence: [
    'Belege zur Einkaufszuständigkeit',
    'Purchasing evidence',
    '采购职责凭据',
  ],
  contactEvidence: [
    'Belege zur Kontaktqualität',
    'Contact evidence',
    '联系人凭据',
  ],
  mailEvidence: ['Belege zur Mailqualität', 'Email evidence', '邮箱凭据'],
  claimValue: ['Aussage', 'Claim', '说法'],
  claimGrade: ['Belegstufe', 'Evidence grade', '凭据等级'],
  claimScope: ['Geltung', 'Scope', '范围'],
  claimCompany: ['Firma', 'Company', '企业'],
  claimGroup: ['Konzern', 'Corporate group', '企业集团'],
  claimStatus: ['Bewertung', 'Assessment', '评估'],
  claimAccepted: ['Einbezogen', 'Considered', '已纳入'],
  claimGroupOnly: [
    'Nur auf Konzernebene belegt',
    'Evidenced at group level only',
    '仅有集团层面的凭据',
  ],
  claimGradeC: [
    'Stufe C · weiterer Beleg nötig',
    'Grade C · corroboration needed',
    'C级 · 需要补充凭据',
  ],
  claimTitleOnly: [
    'Titel allein belegt keine Zuständigkeit',
    'Job title alone leaves responsibility open',
    '职称不足以确认职责',
  ],
  claimConflict: [
    'Widersprüchliche Belege',
    'Conflicting evidence',
    '凭据相互矛盾',
  ],
  claimTitle: ['Berufsbezeichnung', 'Job title', '职称'],
  claimResponsibility: ['Zuständigkeit', 'Responsibility', '职责'],
  partClass: ['Teileklasse', 'Part category', '零件类别'],
  purchasing: [
    'Einkaufszuständigkeit',
    'Purchasing responsibility',
    '采购职责',
  ],
  contactQuality: ['Kontaktqualität', 'Contact quality', '联系信息质量'],
  mailQuality: ['Mailqualität', 'Email quality', '邮箱质量'],
  confirmed: ['Bestätigt', 'Confirmed', '已确认'],
  verified: ['Verifiziert', 'Verified', '已验证'],
  bounced: ['Unzustellbar', 'Undeliverable', '无法投递'],
  uncertain: ['Unsicher', 'Uncertain', '尚不确定'],
  unknown: ['Offen', 'Unresolved', '待确认'],
  fasteners: ['Verbindungselemente', 'Fasteners', '紧固件'],
  otherParts: ['Andere Teileklasse', 'Other part category', '其他零件类别'],
  replyMessage: ['Geprüfte Nachricht', 'Reviewed message', '已核查的邮件'],
  replyConfirmation: [
    'Einstufung der Nachricht',
    'Message classification',
    '邮件分类',
  ],
  replyUnconfirmed: ['Noch unbestätigt', 'Awaiting confirmation', '待确认'],
  outreachRestriction: [
    'Bestehende Kontaktsperre',
    'Existing contact restriction',
    '已有联系限制',
  ],
  outreachOptOut: [
    'Bestätigter Widerspruch',
    'Confirmed opt-out',
    '已确认退订',
  ],
  outreachPermanentFailure: [
    'Dauerhaft unzustellbar',
    'Permanent delivery failure',
    '永久投递失败',
  ],
  replyCount: ['Bestätigte Antworten', 'Confirmed replies', '已确认的回复'],
  replySteps: ['Verlauf der Einstufung', 'Classification history', '分类过程'],
  replyState: ['Status nach Eingang', 'Status after reply', '回复后的状态'],
  blocked: ['Gesperrt', 'Blocked', '已禁止'],
  paused: ['Pausiert', 'Paused', '已暂停'],
  review: ['Zu prüfen', 'Needs review', '待核查'],
  positions: [
    'Abgeglichene Positionen',
    'Reconciled line items',
    '已核对的项目',
  ],
  position: ['Position', 'Line item', '项目'],
  ordered: ['Bestellt', 'Ordered', '已订购'],
  cancellationReference: ['Stornobeleg', 'Cancellation reference', '取消凭据'],
  calloffDocuments: [
    'Belege zum Stichtag',
    'Documents at the cutoff',
    '截至截止时间的凭据',
  ],
  positionDocuments: [
    'Belege je Position',
    'Documents by line item',
    '各行项目的凭据',
  ],
  documentDelivery: ['Lieferbeleg', 'Delivery document', '交货单'],
  documentInvoice: ['Rechnung', 'Invoice', '发票'],
  documentNotice: ['Avis', 'Advance notice', '预告'],
  documentKind: ['Belegart', 'Document type', '凭据类型'],
  documentStatus: ['Berücksichtigung', 'Inclusion', '纳入情况'],
  documentReceived: ['Eingang des Belegs', 'Document received', '凭据收到时间'],
  documentConsidered: [
    'Zum Abgleich geprüft',
    'Reviewed for reconciliation',
    '已核查以供对账',
  ],
  documentNoticeOnly: [
    'Angekündigt · kein Wareneingang',
    'Announced · no goods received',
    '仅为预告，未计入收货',
  ],
  documentLate: [
    'Nach dem Stichtag eingegangen',
    'Received after the cutoff',
    '在截止时间后收到',
  ],
  received: ['Geliefert', 'Delivered', '已交货'],
  unbilledDecision: [
    'Offene Rechnungsmenge',
    'Outstanding invoice quantity',
    '尚待开票的数量',
  ],
  invoiceStatus: ['Rechnungsstatus', 'Invoice status', '发票状态'],
  invoiceDueDate: ['Rechnung fällig am', 'Invoice due date', '发票到期日'],
  invoiceComplete: ['Vollständig berechnet', 'Fully billed', '已全部开票'],
  invoiceNoDelivery: [
    'Keine Lieferung belegt',
    'No delivery evidenced',
    '无交货证据',
  ],
  invoiceMissingConfirmation: [
    'Bestätigtes Datum fehlt',
    'Confirmed date missing',
    '缺少确认日期',
  ],
  invoiceSoon: ['Bald fällig', 'Due soon', '即将到期'],
  orderRemainder: [
    'Abrufrest einschließlich ausstehender Lieferung',
    'Unbilled order balance including pending delivery',
    '未开票的订单余量（含待交付）',
  ],
  invoiceOverdue: ['Überfällig', 'Overdue', '已逾期'],
  invoiceDue: ['Fällig', 'Due', '已到期'],
  invoiceOpen: ['Offen', 'Outstanding', '未结'],
  unbilled: ['Ohne Rechnung', 'Unbilled', '未开票'],
  excess: ['Überlieferung', 'Excess delivery', '超额交货'],
  overbilled: ['Zu viel berechnet', 'Overbilled', '超额开票'],
  cancelled: ['Storniert', 'Cancelled', '已取消'],
  notVerified: ['Nicht verifiziert', 'Unverified', '未经验证'],
  appointmentStart: ['Terminbeginn', 'Appointment starts', '预约开始'],
  laterAppointments: [
    'Folgetermine der Tour',
    'Later tour appointments',
    '后续行程预约',
  ],
  tourEndsAt: ['Tourende', 'Tour ends', '行程结束'],
  tourEndLocation: [
    'Ort am Tourende',
    'Location at the end of the tour',
    '行程结束地点',
  ],
  visitTimes: ['Termine im Vergleich', 'Appointment comparison', '日程对比'],
  confirmedVisit: ['Bestätigter Termin', 'Confirmed appointment', '已确认日程'],
  requestedVisit: ['Gewünschter Termin', 'Requested appointment', '申请日程'],
  location: ['Ort', 'Location', '地点'],
  duration: ['Dauer in Minuten', 'Duration in minutes', '时长（分钟）'],
  buffer: ['Puffer in Minuten', 'Buffer in minutes', '缓冲时间（分钟）'],
  earliest: ['Frühester Start', 'Earliest start', '最早开始'],
  latest: ['Spätester Start', 'Latest start', '最晚开始'],
  previousGap: [
    'Fehlende Minuten für die Anfahrt',
    'Minutes short for arrival',
    '到达前缺少的分钟数',
  ],
  nextGap: [
    'Fehlende Minuten für die Weiterfahrt',
    'Minutes short for onward travel',
    '后续行程缺少的分钟数',
  ],
  alternatives: [
    'Belegte alternative Startzeiten',
    'Evidenced alternative start times',
    '有证据支持的备选开始时间',
  ],
  missingTravel: [
    'Fahrzeiten ohne Beleg',
    'Travel legs without evidence',
    '缺少证据的行程',
  ],
  laterConflicts: [
    'Konflikte auf weiteren Etappen',
    'Conflicts on later legs',
    '后续路段的冲突',
  ],
  segmentStart: ['Von', 'From', '起点'],
  segmentEnd: ['Nach', 'To', '终点'],
  tourEnd: ['Tourende', 'Tour end', '行程终点'],
  missingMinutes: ['Fehlende Minuten', 'Minutes short', '缺少的分钟数'],
  article: ['Artikel', 'Article', '商品'],
  batchMissingDecision: [
    'Passender Chargenbeleg fehlt',
    'Matching batch document missing',
    '缺少匹配的批次凭据',
  ],
  batch: ['Charge', 'Batch', '批次'],
  matches: [
    'Gefundene Belegstellen',
    'Matching evidence locations',
    '匹配的证据位置',
  ],
  document: ['Dokument-ID', 'Document ID', '文档编号'],
  version: ['Dokumentfassung', 'Document version', '文档版本'],
  documentReference: ['Dokumentreferenz', 'Document reference', '文档证据编号'],
  rowReference: ['Fundstellenreferenz', 'Row reference', '位置证据编号'],
  offerComparison: [
    'Interne Angebote im Vergleich',
    'Internal offers compared',
    '内部报价比较',
  ],
  offerId: ['Angebotsreferenz', 'Offer reference', '报价编号'],
  offerCutoff: ['Vergleichsstichtag', 'Comparison cutoff', '比较时间点'],
  offerValidFrom: ['Gültig ab', 'Valid from', '有效期起始'],
  offerValidUntil: ['Gültig bis', 'Valid until', '有效期截止'],
  offerNoEnd: ['Enddatum offen', 'No end date recorded', '未记录截止时间'],
  offerState: ['Vergleichsstatus', 'Comparison status', '比较状态'],
  offerChosen: ['Interne Auswahl', 'Internal selection', '内部选项'],
  offerCurrent: ['Am Stichtag gültig', 'Valid at the cutoff', '截至该时点有效'],
  offerNotCurrent: [
    'Am Stichtag ungültig',
    'Outside the validity period',
    '截至该时点无效',
  ],
  offerUnconfirmed: [
    'Bedingungen offen',
    'Terms awaiting confirmation',
    '条款待确认',
  ],
  selectedOffer: [
    'Intern verglichenes Angebot',
    'Internally selected offer',
    '内部比较后选定的报价',
  ],
  price: ['Belegter Preis', 'Evidenced price', '证据中记载的价格'],
  priceQuantity: ['Menge zur Preisbasis', 'Pricing quantity', '计价数量'],
  priceBasis: ['Preisbasis', 'Price basis', '价格口径'],
  unitPrice: ['Exakter Einzelpreis', 'Exact unit price', '精确单价'],
  unitPriceUnavailable: [
    'Ausgangspreis und Menge heranziehen',
    'Use the original price and quantity',
    '请使用原始价格和数量',
  ],
  net: ['Netto', 'Net', '未税'],
  gross: ['Brutto', 'Gross', '含税'],
} satisfies Record<string, Copy>;

type Guidance = readonly [reason: Copy, next: Copy];

const outreachStop: Copy = [
  'Sperre einhalten. Kontakt nicht ansprechen.',
  'Keep the block in place. Do not contact this person.',
  '维持联系禁令，勿联系此人。',
];
const clarifyCustomer: Copy = [
  'Freigegebene Kundenkondition vor dem Entwurf belegen. Einkaufspreise intern halten.',
  'Verify approved customer terms before drafting. Keep purchase prices internal.',
  '起草前核实已批准的客户条款，采购价格仅限内部使用。',
];

const guidance = {
  employerSupported: [
    [
      'Die Rollenbelege folgen zeitlich aufeinander und nennen unterschiedliche Arbeitgeber.',
      'The role evidence is sequential and identifies different employers.',
      '职务证据在时间上相继，且涉及不同的雇主。',
    ],
    [
      'Alte Rolle im Verlauf lassen. Geschäftsadressen beim jeweiligen Arbeitgeber belassen.',
      'Keep the former role in history and each work address with its employer.',
      '保留旧职务记录，工作地址仍归属原雇主。',
    ],
  ],
  employerUnconfirmed: [
    [
      'Aus den vorliegenden Rollenbelegen ergibt sich keine eindeutige zeitliche Folge für einen Arbeitgeberwechsel.',
      'The role evidence does not establish a clear sequence for an employer change.',
      '现有职务证据无法明确证明雇主变更的先后顺序。',
    ],
    [
      'Ende der alten und Beginn der neuen Rolle belegen.',
      'Verify the previous role’s end date and the new role’s start date.',
      '核实旧职务结束日期和新职务开始日期。',
    ],
  ],
  employerStopped: [
    [
      'Für diesen Kontakt und diese Firma wurde ein Widerspruch belegt.',
      'An objection was evidenced for this contact and company.',
      '已有证据表明该联系人对该公司提出异议。',
    ],
    outreachStop,
  ],
  projectMissing: [
    [
      'Zur Firma und Zeichnungsnummer wurde kein passender offener Vorgang gefunden.',
      'No open project matched the company and drawing number.',
      '未找到与公司和图纸编号匹配的未结项目。',
    ],
    [
      'Vorgangsnummer zur Zeichnung erfragen.',
      'Ask for the project number for this drawing.',
      '询问这张图纸对应的项目编号。',
    ],
  ],
  projectSelection: [
    [
      'Mehrere offene Vorgänge passen zu Firma und Zeichnung.',
      'Several open projects match the company and drawing.',
      '多个未结项目与公司和图纸匹配。',
    ],
    [
      'Mit Vorgangsnummer und Datum den richtigen Vorgang klären.',
      'Confirm the correct project by its number and date.',
      '用项目编号和日期确认目标项目。',
    ],
  ],
  projectRevision: [
    [
      'Anfrage und Vorgang führen verschiedene Zeichnungsindizes.',
      'The request and project carry different drawing revisions.',
      '请求和项目中的图纸版本不同。',
    ],
    [
      'Gültigen Zeichnungsindex im Original prüfen.',
      'Check the applicable drawing revision in the original.',
      '在原件中核实适用的图纸版本。',
    ],
  ],
  projectApproval: [
    [
      'Diese Regelfassung benötigt ein belegtes Freigabedatum.',
      'This rule version requires evidence of the approval date.',
      '此规则版本要求有批准日期的证据。',
    ],
    [
      'Beleg mit dem Freigabedatum zum Vorgang ergänzen.',
      'Add evidence of the project’s approval date.',
      '为项目补充批准日期的证据。',
    ],
  ],
  projectQuantity: [
    [
      'Der Zeichnungsindex stimmt überein. Eine belegte offene Menge fehlt.',
      'The drawing revision matches. Evidence of the outstanding quantity is missing.',
      '图纸版本一致。缺少剩余数量的证据。',
    ],
    [
      'Offene Menge beim zugeordneten Vorgang erfragen.',
      'Ask for the outstanding quantity on the matched project.',
      '询问已匹配项目的剩余数量。',
    ],
  ],
  projectMatched: [
    [
      'Firma, Zeichnungsnummer und Index passen zum offenen Vorgang. Die offene Menge stammt aus diesem Vorgang.',
      'The company, drawing number and revision match the open project. The outstanding quantity comes from that project.',
      '公司、图纸编号及版本与未结项目相符。剩余数量来自该项目。',
    ],
    [
      'Zuordnung und Restmenge im Vorgang prüfen.',
      'Check the drawing match and remaining quantity in the project.',
      '在项目中核对图纸匹配和剩余数量。',
    ],
  ],
  followUpStopped: [
    [
      'Ein belegter Widerspruch sperrt die erneute Kontaktaufnahme.',
      'An evidenced objection blocks further contact.',
      '已证实的异议禁止再次联系。',
    ],
    [
      'Sperre einhalten. Keine Wiedervorlage zur Ansprache anlegen.',
      'Keep the block in place. Do not create an outreach follow-up.',
      '维持联系禁令，勿创建用于再次联系的跟进事项。',
    ],
  ],
  followUpReply: [
    [
      'Der letzte persönliche Rücklauf ist nicht eindeutig belegt.',
      'The most recent personal reply could not be uniquely verified.',
      '无法明确核实最近的一条本人回复。',
    ],
    [
      'Letzte persönliche Antwort im Original prüfen.',
      'Check the latest personal reply in the original.',
      '在原件中核实最近的本人回复。',
    ],
  ],
  followUpOwner: [
    [
      'Für diesen Kontakt und diese Firma fehlt ein passender Zuständigkeitsbeleg.',
      'No matching evidence of responsibility was supplied for this contact and company.',
      '缺少该联系人与该公司对应的职责证据。',
    ],
    [
      'Zuständigkeit für Kontakt und Firma belegen.',
      'Verify who owns this contact and company.',
      '核实该联系人和公司的负责人。',
    ],
  ],
  followUpTasks: [
    [
      'Für diesen Kontakt und diese Firma fehlt der Nachweis zum Aufgabenbestand.',
      'Evidence of the existing task list is missing for this contact and company.',
      '缺少该联系人和公司现有任务的证据。',
    ],
    [
      'Offene Wiedervorlagen zu Kontakt und Firma prüfen.',
      'Check for open follow-ups for this contact and company.',
      '核查该联系人和公司的待跟进事项。',
    ],
  ],
  followUpExisting: [
    [
      'Mindestens eine passende offene Wiedervorlage ist belegt.',
      'At least one matching open follow-up is evidenced.',
      '已有证据表明至少存在一项对应的待跟进事项。',
    ],
    [
      'Vorhandene Wiedervorlage nutzen. Keine zweite anlegen.',
      'Use the existing follow-up. Do not create another.',
      '使用现有跟进事项，勿重复创建。',
    ],
  ],
  followUpReview: [
    [
      'Antwort, Zuständigkeit und Aufgabenbestand sind belegt. Es wurde keine passende offene Wiedervorlage gefunden.',
      'The reply, owner and task list are evidenced. No matching open follow-up was found.',
      '回复、负责人和任务清单均有证据。未找到对应的待跟进事项。',
    ],
    [
      'Mit der zuständigen Person den Bedarf klären.',
      'Ask the owner whether a follow-up is needed.',
      '向负责人确认是否需要跟进。',
    ],
  ],
  potentialSupported: [
    [
      'Branche und Bezug zu Verbindungselementen sind für diese Firma belegt.',
      'The company’s industry and use of fasteners are evidenced.',
      '该公司的行业及其对紧固件的需求有证据支持。',
    ],
    [
      'Vor der Ansprache Einkauf, Kontakt und Mailadresse prüfen.',
      'Verify purchasing responsibility, the contact and the email address before outreach.',
      '联系前核实采购负责人、联系人和邮箱地址。',
    ],
  ],
  potentialOpen: [
    [
      'Die konkreten Firmenbelege reichen für ein Potenzial für Verbindungselemente nicht aus.',
      'The company-specific evidence does not establish potential for fasteners.',
      '该公司的证据尚不足以确认紧固件商机。',
    ],
    [
      'Branche und Teileklasse für diese Firma belegen.',
      'Verify this company’s industry and part category.',
      '核实该公司的行业和零件类别。',
    ],
  ],
  potentialDifferent: [
    [
      'Die Firmenbelege weisen eine andere Teileklasse aus.',
      'The company evidence identifies a different part category.',
      '公司证据表明属于其他零件类别。',
    ],
    [
      'Erst mit Firmenbeleg für Verbindungselemente erneut prüfen.',
      'Review again once there is company-specific evidence of fasteners.',
      '取得该公司涉及紧固件的证据后再评估。',
    ],
  ],
  potentialIndustry: [
    [
      'Der Bezug zu Verbindungselementen ist belegt. Für die Branche fehlt ein eindeutiger Firmenbeleg.',
      'The link to fasteners is evidenced. The company’s industry is unverified.',
      '已有与紧固件相关的证据，公司的行业尚待核实。',
    ],
    [
      'Branche für diese Firma belegen.',
      'Verify this company’s industry.',
      '核实该公司的行业。',
    ],
  ],
  potentialParts: [
    [
      'Die Branche ist belegt. Für die Teileklasse fehlt ein eindeutiger Firmenbeleg.',
      'The industry is evidenced. The company’s part category is unverified.',
      '已有行业证据，公司的零件类别尚待核实。',
    ],
    [
      'Teileklasse für diese Firma belegen.',
      'Verify this company’s part category.',
      '核实该公司的零件类别。',
    ],
  ],
  campaignBlocked: [
    [
      'Ein bestätigter Widerspruch oder ein dauerhaft unzustellbarer Rücklauf liegt vor.',
      'A confirmed opt-out or permanent delivery failure was identified.',
      '已确认退订或永久投递失败。',
    ],
    outreachStop,
  ],
  campaignPaused: [
    [
      'Eine bestätigte persönliche Antwort, Anfrage oder Interessenbekundung liegt vor.',
      'A personal reply, inquiry or expression of interest was confirmed.',
      '已确认收到本人回复、询问或意向。',
    ],
    [
      'Bestätigten Rücklauf am Original bearbeiten. Ansprache pausiert lassen.',
      'Handle the confirmed reply on the original. Keep outreach paused.',
      '在原件中处理已确认的回复，维持暂停联系。',
    ],
  ],
  campaignReview: [
    [
      'Der vorliegende Rücklauf reicht für eine eindeutige Einstufung nicht aus.',
      'The reply evidence does not support a definite classification.',
      '现有回复证据不足以明确分类。',
    ],
    [
      'Original prüfen. Rücklauf erst nach Bestätigung einstufen.',
      'Check the original. Classify the reply only after confirmation.',
      '先核查原件，确认后再对回复分类。',
    ],
  ],
  calloffClarify: [
    [
      'Belege oder Einheiten reichen für mindestens eine Position nicht für einen eindeutigen Abgleich aus.',
      'Evidence or units are insufficient to reconcile at least one line item.',
      '至少一个项目的证据或单位不足以完成核对。',
    ],
    [
      'Fehlende Belege oder unklare Einheiten je Position klären.',
      'Resolve missing evidence or unclear units by line item.',
      '逐项核实缺失的凭据或不明确的单位。',
    ],
  ],
  calloffExcess: [
    [
      'Mindestens eine Position weist eine Überlieferung oder eine zu hohe Rechnung aus.',
      'At least one line item shows an excess delivery or overbilling.',
      '至少一个项目存在超额交付或超额开票。',
    ],
    [
      'Lieferung und Rechnung je betroffener Position abgleichen.',
      'Reconcile delivery and invoice quantities for each affected line.',
      '逐项核对受影响的交付和开票数量。',
    ],
  ],
  calloffOpen: [
    [
      'Aus den geprüften Mengen ergibt sich eine Lieferrestmenge.',
      'The reviewed quantities show outstanding deliveries.',
      '已核查的数量表明仍有货物待交付。',
    ],
    [
      'Liefer- und Rechnungsrest je Position anhand der Belege verfolgen.',
      'Track delivery and invoice balances by line against the evidence.',
      '根据凭据逐项跟进待交货和待开票数量。',
    ],
  ],
  calloffUnbilled: [
    [
      'Die Lieferung ist mengenmäßig vollständig. Für mindestens eine Position fehlt eine Rechnung.',
      'Delivery quantities are complete. At least one line item remains unbilled.',
      '交货数量已齐。至少一个项目尚未开票。',
    ],
    [
      'Rechnungsrest anhand der Rechnungsbelege prüfen.',
      'Check the unbilled balance against the invoices.',
      '根据发票核查待开票数量。',
    ],
  ],
  calloffComplete: [
    [
      'Der Abgleich weist keine offenen oder überschüssigen Mengen aus.',
      'The reconciliation shows no outstanding or excess quantities.',
      '核对结果未发现剩余或超额数量。',
    ],
    [
      'Bei neuer Lieferung oder Rechnung erneut abgleichen.',
      'Reconcile again when a new delivery or invoice arrives.',
      '收到新交货或发票时重新核对。',
    ],
  ],
  visitAvailable: [
    [
      'Das belegte Zeitfenster reicht für den gewünschten Termin einschließlich Puffer und Fahrzeit.',
      'The evidenced window accommodates the requested appointment, buffer and travel time.',
      '有证据的时段可容纳申请日程、缓冲和行程时间。',
    ],
    [
      'Wunschtermin abstimmen. Vorerst weder umbuchen noch einladen.',
      'Agree on the requested time. Hold off on rescheduling and invitations.',
      '先商定所需时间，暂不改期或发邀请。',
    ],
  ],
  visitConflict: [
    [
      'Für den Wunschtermin oder eine weitere Etappe fehlt Zeit.',
      'The requested appointment or a later leg has insufficient time.',
      '申请日程或后续路段的时间不足。',
    ],
    [
      'Passendes Zeitfenster abstimmen. Bestätigten Termin beibehalten.',
      'Agree a suitable time. Keep the confirmed appointment until then.',
      '商定合适的时段，此前保留已确认日程。',
    ],
  ],
  visitWindow: [
    [
      'Für den gewünschten Termin ist kein passendes freies Fenster belegt.',
      'No suitable free window was evidenced for the requested appointment.',
      '没有证据表明存在适合申请日程的空闲时段。',
    ],
    [
      'Freies Zeitfenster am gewünschten Ort belegen.',
      'Verify a free slot at the requested location.',
      '核实所需地点的空闲时段。',
    ],
  ],
  visitTravel: [
    [
      'Für mindestens eine erforderliche Strecke liegt keine belegte Fahrzeit vor.',
      'An evidenced travel time is missing for at least one required leg.',
      '至少一段必经路线缺少有证据支持的行程时间。',
    ],
    [
      'Fahrzeiten für die aufgeführten Strecken belegen.',
      'Verify travel times for the listed legs.',
      '核实所列路段的行程时间。',
    ],
  ],
  batchMissing: [
    [
      'Für diese Position, diesen Artikel und diese Charge fehlt eine passende Fundstelle.',
      'No matching reference was found for this line item, article and batch.',
      '未找到与此项目、商品和批次匹配的出处。',
    ],
    [
      'Bestätigte Fassung für Position, Artikel und Charge prüfen.',
      'Check the confirmed version for the line, article and batch.',
      '核查此项目、商品和批次对应的已确认版本。',
    ],
  ],
  batchSelection: [
    [
      'Position, Artikel und Charge passen zu mehreren Dokumentfassungen.',
      'The line item, article and batch match several document versions.',
      '项目、商品和批次匹配多个文档版本。',
    ],
    [
      'Fundstellen vergleichen. Anhand eines bestätigten Belegs die Fassung klären.',
      'Compare the references. Use confirmed evidence to identify the applicable version.',
      '比较各出处，依据已确认的凭据核实适用版本。',
    ],
  ],
  batchMatch: [
    [
      'Position, Artikel und Charge wurden gemeinsam in einer Dokumentfassung gefunden.',
      'The line item, article and batch were found together in one document version.',
      '在同一文档版本中找到相符的项目、商品和批次。',
    ],
    [
      'Fundstelle im Original prüfen. Qualitätsfreigabe separat klären.',
      'Check the location in the original. Handle quality approval separately.',
      '在原件中核查出处，另行办理质量批准。',
    ],
  ],
  offerMissing: [
    [
      'Zum Prüfzeitpunkt lag kein gültiges Angebot für diesen Vorgang vor.',
      'No valid offer was available for this order at the review time.',
      '检查时该订单无有效报价。',
    ],
    [
      'Gültiges Angebot zum Vorgang belegen. Einkaufspreise intern halten.',
      'Supply a valid offer for this order. Keep purchase prices internal.',
      '为该订单提供有效报价，采购价格仅限内部使用。',
    ],
  ],
  offerTerms: [
    [
      'Für den internen Vergleich liegen unbestätigte Angebotskonditionen vor.',
      'The offers include unconfirmed terms for the internal comparison.',
      '内部比较所用报价含有未确认的条款。',
    ],
    [
      'Angebotskonditionen belegen. Kundenfreigabe getrennt klären.',
      'Verify the offer terms. Confirm approved customer terms separately.',
      '核实报价条件，另行确认已批准的客户条款。',
    ],
  ],
  offerIncomparable: [
    [
      'Die gültigen Angebote haben unterschiedliche Vergleichsgrundlagen.',
      'The valid offers use different comparison bases.',
      '有效报价使用不同的比较基准。',
    ],
    [
      'Preisbasis, Einheit und Währung für den Vergleich belegen.',
      'Verify the price basis, unit and currency for comparison.',
      '核实用于比较的计价口径、单位和币种。',
    ],
  ],
  offerTie: [
    [
      'Die verglichenen Angebote ergeben keine eindeutige interne Auswahl.',
      'The compared offers did not yield a unique internal selection.',
      '报价比较未得出唯一的内部选项。',
    ],
    [
      'Internen Gleichstand klären. Einkaufspreise intern halten.',
      'Resolve the internal tie. Keep purchase prices internal.',
      '先核实内部并列结果，采购价格仅限内部使用。',
    ],
  ],
  offerCompared: [
    [
      'Der interne Vergleich ergibt eine eindeutige Auswahl auf belegter Preisbasis.',
      'The internal comparison identifies one offer on an evidenced price basis.',
      '内部比较基于有证据的计价口径选定了一项报价。',
    ],
    clarifyCustomer,
  ],
} satisfies Record<string, Guidance>;

export type OfficeReviewField = keyof typeof fields;
export type OfficeReviewGuidance = keyof typeof guidance;

export function officeReviewOutcomeText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return {
    field: (key: OfficeReviewField) => fields[key][index],
    guidance: (key: OfficeReviewGuidance) =>
      guidance[key].map((text) => text[index]),
  };
}
