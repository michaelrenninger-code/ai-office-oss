type Copy = readonly [german: string, english: string, chinese: string];

const labels = {
  title: ['Isolierte Prüfung', 'Isolated review', '隔离检查'],
  branch: ['Prüfzweig', 'Review branch', '检查分支'],
  version: ['Regelversion', 'Rule version', '规则版本'],
  references: ['Belegreferenzen', 'Evidence references', '证据引用'],
  start: ['Isolierte Prüfung starten', 'Start isolated review', '启动隔离检查'],
  history: [
    'Isolierter Prüfverlauf',
    'Isolated review history',
    '隔离检查历史',
  ],
  historyLoading: [
    'Prüfverlauf wird geladen.',
    'Loading review history.',
    '正在加载检查历史。',
  ],
  historyUnavailable: [
    'Der Prüfverlauf konnte nicht geprüft werden.',
    'Could not verify the review history.',
    '无法验证检查历史。',
  ],
  historyEmpty: [
    'Noch keine Prüfungen für diese Fassung.',
    'No reviews for this version yet.',
    '此版本暂无检查记录。',
  ],
  approved: ['Freigegebene Fassung', 'Approved version', '已批准版本'],
  scope: [
    'Die Prüfung verwendet synthetische Belege. Ihr Ergebnis wird im persönlichen Testprotokoll gespeichert.',
    'The review uses synthetic evidence and records the finding in the private test history.',
    '检查使用合成证据，结果会记入个人测试历史。',
  ],
  source: [
    'Synthetischer Beleg (JSON)',
    'Synthetic evidence (JSON)',
    '合成证据（JSON）',
  ],
  sourceHint: [
    'Füge ein JSON-Objekt mit den Belegdaten und den passenden Belegreferenzen ein.',
    'Paste a JSON object with the evidence data and its references.',
    '请粘贴包含证据数据及其引用的 JSON 对象。',
  ],
  sourceInvalid: [
    'Gib ein gültiges, nicht leeres JSON-Objekt ein.',
    'Enter a valid, non-empty JSON object.',
    '请输入有效的非空 JSON 对象。',
  ],
  previewAction: ['Vorschau prüfen', 'Review preview', '查看预览'],
  possibleOutput: ['Mögliche Ausgabe', 'Possible output', '可能的输出'],
  display: [
    'Anzeige im Testprotokoll',
    'Display in the test history',
    '在测试历史中显示',
  ],
  preview: [
    'Vorschau der isolierten Prüfung',
    'Isolated review preview',
    '隔离检查预览',
  ],
  confirm: ['Prüfung bestätigen', 'Confirm review', '确认检查'],
  edit: ['Eingaben ändern', 'Change inputs', '修改输入'],
  back: ['Zurück zur Auswahl', 'Back to selection', '返回选择'],
  pending: [
    'Isolierte Prüfung läuft.',
    'Isolated review in progress.',
    '正在进行隔离检查。',
  ],
  result: [
    'Ergebnis der isolierten Prüfung',
    'Isolated review result',
    '隔离检查结果',
  ],
  finding: ['Fachliches Ergebnis', 'Review finding', '业务检查结果'],
  question: ['Fachliche Rückfrage', 'Follow-up question', '待澄清的业务问题'],
  receiptStatus: ['Prüfbeleg gespeichert', 'Review recorded', '检查已记录'],
  receipt: ['Prüfquittung', 'Review receipt', '检查回执'],
  receiptEffect: [
    'Bestätigt ist der Eintrag im persönlichen Testprotokoll.',
    'The entry in the private test history is confirmed.',
    '已确认写入个人测试历史的记录。',
  ],
  checkReceipt: ['Prüfquittung prüfen', 'Check review receipt', '核查检查回执'],
  retry: [
    'Dieselbe Prüfung erneut anfragen',
    'Request the same review again',
    '重新请求同一检查',
  ],
  rerun: ['Erneut prüfen', 'Run another review', '再次检查'],
  receiptMissing: [
    'Im Testprotokoll liegt noch keine bestätigte Quittung für diese Prüfung vor.',
    'The test history has no verified receipt for this review yet.',
    '测试历史中尚无本次检查的已确认回执。',
  ],
  accessChanged: [
    'Freigabe oder Zugriff haben sich geändert. Öffne den Auftrag erneut.',
    'Approval or access changed. Open the job again.',
    '批准状态或访问权限已发生变化，请重新打开任务。',
  ],
} satisfies Record<string, Copy>;

const branches = new Map<string, Copy>([
  [
    'available',
    [
      'Freies Zeitfenster belegt',
      'Free time window evidenced',
      '已有空闲时段的证据',
    ],
  ],
  ['conflict', ['Terminkonflikt', 'Scheduling conflict', '日程冲突']],
  [
    'clarification',
    ['Klärung erforderlich', 'Clarification required', '需要澄清'],
  ],
  ['match', ['Beleg gefunden', 'Evidence found', '已找到证据']],
  ['blocked', ['Ansprache gesperrt', 'Outreach blocked', '已禁止联系']],
  ['paused', ['Ansprache pausiert', 'Outreach paused', '联系已暂停']],
  ['review', ['Antwort prüfen', 'Review reply', '核查回复']],
  ['excess', ['Mengenabweichung', 'Quantity variance', '数量差异']],
  ['open', ['Offene Menge', 'Outstanding quantity', '剩余数量']],
  ['complete', ['Vollständig abgeglichen', 'Fully reconciled', '已完成核对']],
  ['no-offer', ['Kein Angebot vorhanden', 'No offer found', '未找到报价']],
  [
    'conditions-unconfirmed',
    ['Konditionen unbestätigt', 'Terms unconfirmed', '条款尚未确认'],
  ],
  [
    'incomparable',
    [
      'Angebote nicht vergleichbar',
      'Offers cannot be compared',
      '报价无法直接比较',
    ],
  ],
  ['tie', ['Gleichwertige Angebote', 'Equivalent offers', '报价相当']],
  ['compared', ['Angebote verglichen', 'Offers compared', '已比较报价']],
  [
    'employer-change-supported',
    [
      'Arbeitgeberwechsel belegt',
      'Employer change evidenced',
      '已有雇主变更的证据',
    ],
  ],
  [
    'employer-change-unconfirmed',
    [
      'Arbeitgeberwechsel ungeklärt',
      'Employer change unresolved',
      '雇主变更尚待确认',
    ],
  ],
  [
    'follow-up-stopped',
    ['Wiedervorlage gesperrt', 'Follow-up blocked', '已禁止跟进'],
  ],
  [
    'follow-up-reply-question',
    ['Letzte Antwort klären', 'Clarify latest reply', '核实最近的回复'],
  ],
  [
    'follow-up-owner-question',
    ['Zuständigkeit klären', 'Clarify responsibility', '确认负责人员'],
  ],
  [
    'follow-up-tasks-question',
    [
      'Offene Wiedervorlagen klären',
      'Check outstanding follow-ups',
      '确认待处理的跟进事项',
    ],
  ],
  [
    'follow-up-existing-task',
    ['Wiedervorlage vorhanden', 'Follow-up already exists', '已有跟进事项'],
  ],
  [
    'follow-up-review',
    ['Wiedervorlage prüfen', 'Review follow-up', '核查跟进事项'],
  ],
  [
    'project-question',
    ['Projektzuordnung klären', 'Clarify project assignment', '确认项目归属'],
  ],
  [
    'project-selection',
    [
      'Projektauswahl erforderlich',
      'Project selection required',
      '需要选择项目',
    ],
  ],
  [
    'project-revision-question',
    ['Zeichnungsstand klären', 'Clarify drawing revision', '核实图纸版本'],
  ],
  [
    'project-approval-date-missing',
    ['Freigabedatum fehlt', 'Approval date missing', '缺少批准日期'],
  ],
  [
    'project-quantity-question',
    ['Projektmenge klären', 'Clarify project quantity', '核实项目数量'],
  ],
  ['project-matched', ['Projekt zugeordnet', 'Project matched', '已匹配项目']],
  [
    'potential-supported',
    ['Potenzial belegt', 'Potential evidenced', '已有商机证据'],
  ],
  [
    'potential-open',
    ['Potenzial ungeklärt', 'Potential unresolved', '商机尚待核实'],
  ],
]);

const questionBranches = new Set([
  'clarification',
  'review',
  'conditions-unconfirmed',
  'project-question',
  'project-selection',
  'project-revision-question',
  'project-approval-date-missing',
  'project-quantity-question',
  'follow-up-reply-question',
  'follow-up-owner-question',
  'follow-up-tasks-question',
]);

export function businessReviewText(language: string) {
  const locale = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return {
    label: (key: keyof typeof labels) => labels[key][locale],
    branch: (code: string) => branches.get(code)?.[locale] ?? code,
    isQuestion: ({
      binding,
      branch,
    }: {
      binding: { id: string };
      branch: string;
    }) => binding.id === 'np-antwort' || questionBranches.has(branch),
  };
}
