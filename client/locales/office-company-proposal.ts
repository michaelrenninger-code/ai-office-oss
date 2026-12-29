const rows = {
  optInKnowledge: [
    'Gebundene Wissensquellen für diese Firma prüfen',
    'Review bound knowledge sources for this company',
    '审核此企业绑定的知识来源',
  ],
  checkedFacts: [
    'Belegte Angaben mit Fundstellen',
    'Verified facts and citations',
    '已核实的信息和出处',
  ],
  citationLimit: [
    'Die Antwort zeigt nur Angaben aus den ausgewählten Quellen. Unbelegte Fragen bleiben offen.',
    'The answer includes only information from the selected sources. Unsupported questions remain open.',
    '回答仅包含所选来源中的信息。缺少依据的问题将保留待核实。',
  ],
  knowledgeSources: [
    'Freigegebene Quellen für diesen Vorschlag',
    'Approved sources for this proposal',
    '此建议获准使用的来源',
  ],
  knowledgeVersion: ['Wissensfassung', 'Knowledge revision', '知识版本'],
  knowledgeArticle: ['Wissensartikel', 'Knowledge article', '知识文章'],
  knowledgeConfirm: [
    'Einmalig Text mit diesen Quellen anfordern',
    'Request text once with these sources',
    '使用这些来源请求一次文本',
  ],
  knowledgeUnavailable: [
    'Die Wissensbindung für diese Firma und Fassung ist nicht bestätigt. Bitte erneut prüfen.',
    'The knowledge binding for this company and revision could not be verified. Review it again.',
    '无法确认此企业和版本的知识绑定，请重新审核。',
  ],
  checkingKnowledge: [
    'Wissensfreigabe wird erneut geprüft.',
    'Checking knowledge access again.',
    '正在重新检查知识访问权限。',
  ],
  localRulesWithKnowledge: [
    'Diese Profilregeln gelten für die lokale Prüfung. Das Modell erhält die angezeigten Auftragsdaten, die gespeicherte Anweisung und die freigegebenen Quellen.',
    'These profile rules apply to the local review. The model receives the displayed request data, the saved instruction and the approved sources.',
    '这些配置规则用于本地审核。模型接收显示的任务数据、已保存的指令和获准来源。',
  ],

  localRules: [
    'Diese Profilregeln gelten für die lokale Prüfung. Das Modell erhält nur die oben angezeigten Auftragsdaten und die gespeicherte Anweisung.',
    'These profile rules apply to the local review. The model receives only the request data shown above and the saved instruction.',
    '这些配置规则用于本地审核。模型仅接收上方显示的任务数据和已保存的指令。',
  ],
  recover: [
    'Offenen Vorgang prüfen',
    'Check pending request',
    '检查未完成的请求',
  ],
  reenter: [
    'Wähle die ursprüngliche Fassung und gib denselben Auftrag mit derselben Ortsauswahl ein. Der Text wurde nicht gespeichert. Es wird kein Modell aufgerufen.',
    'Choose the original version and re-enter the same task and city selection. The text was not stored. No model will be called.',
    '请选择原版本，重新输入相同的任务并保持原城市选项。未保存任务文本，不会调用模型。',
  ],
  restoreFailed: [
    'Abgleich nicht möglich. Prüfe ursprüngliche Eingabe, Version und Zugriff. Es wurde kein neuer Modellauftrag gestartet.',
    'Unable to reconcile. Check the original input, version and access. No new model request was started.',
    '无法核对，请检查原输入、版本和权限。未发起新的模型请求。',
  ],
  chatStart: ['Unternehmensauftrag', 'Company request', '企业请求'],
  chatBoundary: [
    'Nur der hier eingegebene Auftrag und die geprüften Unternehmensdaten werden verwendet. Chatverlauf und Anhänge bleiben außen vor.',
    'Only the task entered here and the reviewed company details are used. Chat history and attachments are excluded.',
    '仅使用此处输入的任务和审核后的企业数据，不包含对话记录和附件。',
  ],
  retryHint: [
    'Bestätigung fehlt. Wiederhole denselben Schritt, bevor du den Auftrag änderst.',
    'Confirmation missing. Retry the same step before editing the request.',
    '尚未收到确认，请重试原步骤再修改请求。',
  ],
  priorPending: [
    'Der Status eines früheren Auftrags ist offen. Bitte prüfe ihn vor einem neuen Auftrag.',
    'An earlier request is unresolved. Check its status before continuing.',
    '之前的请求尚未确认，请先核对状态。',
  ],
  retryOpen: ['Start erneut prüfen', 'Retry start', '重试启动'],
  retryCancel: ['Abbruch erneut prüfen', 'Retry cancellation', '重试取消'],
  modelGrant: [
    'Für dieses Profil fehlt eine gültige persönliche Modell- und Preisfreigabe. Bitte die Freigabe für dein Konto und Mandat prüfen lassen.',
    'No valid personal model and rate approval for this profile. Check the approval for your account and mandate.',
    '此配置没有有效的个人模型和费率授权，请核对账户和业务范围。',
  ],
  destinationPolicy: [
    'Bitte die Modellfreigabe für den Editor prüfen. Anbieter und Region müssen für manuelle Aufträge mit Text und CRM-Daten eindeutig festgelegt sein.',
    'Check editor model access. Manual requests with text and CRM data require a unique provider and region.',
    '请检查编辑器的模型授权。使用文本和客户数据的手动请求需要明确的服务商和地区。',
  ],
  inputSize: [
    'Die Eingabe überschreitet das freigegebene Limit. Kürze den Auftrag oder prüfe die hinterlegte Anweisung.',
    'Input exceeds the approved limit. Shorten the request or review the saved instruction.',
    '输入超出允许的限制，请缩短请求或检查已保存的指令。',
  ],
  budgetCheck: [
    'Keine neue Kostenfreigabe möglich. Bitte Tarif, verfügbare Budgeteinheiten und frühere Reservierungen prüfen.',
    'Cannot approve a new charge. Check the rate, available budget and existing holds.',
    '无法批准新费用。请检查费率、可用预算和预留费用。',
  ],
  checkCharge: ['Abrechnung prüfen', 'Check usage', '查看计费'],
  charged: [
    'Verbuchte Budgeteinheiten',
    'Budget units charged',
    '已计费预算单位',
  ],
  held: ['Reservierte Budgeteinheiten', 'Budget units held', '已预留预算单位'],
  noReceipt: [
    'Keine bestätigte Abrechnung verfügbar. Es wurde keine neue Anfrage gesendet.',
    'No confirmed receipt available. No new request was sent.',
    '暂无已确认的计费记录，未发送新请求。',
  ],
  destination: [
    'Anbieter und freigegebene Region',
    'Provider and approved region',
    '服务商和获准区域',
  ],
  preset: [
    'Nur das ausgewählte Unternehmen verwenden',
    'Use only the selected company',
    '只使用所选企业',
  ],
  presetHint: [
    'Setzt den Startort auf Unternehmen und die Quelle auf die aktuelle Auswahl. E-Mails, Anhänge und ergänzende Daten bleiben ausgeschlossen.',
    'Sets the launch location to Companies and uses the selected record. Excludes email, attachments and related data.',
    '将启动位置设为企业，只使用所选记录。排除邮件、附件和关联数据。',
  ],
  formulaFields: [
    'Formelfelder für den Textvorschlag',
    'Formula fields for the text suggestion',
    '用于文本建议的公式字段',
  ],
  formulaLimit: [
    'Wähle bis zu 16 Felder. Die genauen Werte werden vor der Freigabe angezeigt.',
    'Select up to 16 fields. Review their exact values before approving.',
    '最多选择 16 个字段。批准前会显示精确数值。',
  ],
  formulaRecord: ['Datensatz', 'Record', '记录'],
  formulaTrialFields: [
    'Formelfelder für den Testlauf',
    'Formula fields for the trial run',
    '试运行的公式字段',
  ],
  formulaTrialLimit: [
    'Wähle bis zu 16 Felder und ordne jedem einen Datensatz für den Testlauf zu.',
    'Choose up to 16 fields and assign a record to each for the trial run.',
    '最多选择 16 个字段，并为每个字段指定一条用于试运行的记录。',
  ],
  formulaRecordSearch: ['Datensatz suchen', 'Search records', '搜索记录'],
  formulaRecordLoading: [
    'Datensätze werden geprüft …',
    'Checking records…',
    '正在核对记录…',
  ],
  formulaRecordEmpty: [
    'Keine passenden Datensätze.',
    'No matching records.',
    '没有匹配的记录。',
  ],
  formulaRecordUnavailable: [
    'Der gespeicherte Datensatz ist nicht verfügbar. Wähle einen lesbaren Datensatz oder entferne das Formelfeld.',
    'The saved record is unavailable. Choose a readable record or remove the formula field.',
    '已保存的记录不可用。请选择可读取的记录或移除公式字段。',
  ],
  formulaRecordsUnavailable: [
    'Die Datensätze konnten nicht gelesen werden.',
    'The records could not be read.',
    '无法读取记录。',
  ],
  formulaRecordLegacy: [
    'Bisherige Formelquelle. Du kannst einen konkreten Datensatz zuordnen.',
    'Existing formula source. You can assign a specific record.',
    '现有公式来源。你可以指定一条记录。',
  ],
  removeUnavailableFormulas: [
    'Nicht verfügbare Formelfelder abwählen',
    'Deselect unavailable formula fields',
    '取消选择不可用的公式字段',
  ],
  reviewedFormulas: [
    'Genaue Formelwerte für diesen Auftrag',
    'Exact formula values for this request',
    '此请求使用的精确公式数值',
  ],

  title: [
    'Textvorschlag für dieses Unternehmen',
    'Suggest text for this company',
    '为该企业生成文本建议',
  ],
  load: [
    'Verfügbare Abläufe laden',
    'Load available workflows',
    '加载可用流程',
  ],
  empty: [
    'Kein freigegebener Textablauf für diese Unternehmensauswahl.',
    'No approved text workflow for this company selection.',
    '该企业选择没有已批准的文本流程。',
  ],
  task: ['Auftrag', 'Request', '请求'],
  choose: ['Ablauf auswählen', 'Choose a workflow', '选择流程'],
  city: ['Ort einbeziehen', 'Include city', '包含城市'],
  prepare: [
    'Daten und Kosten prüfen',
    'Review data and costs',
    '核对数据和费用',
  ],
  hint: [
    'Die Prüfung erfolgt ohne Modellaufruf. Erst deine Bestätigung sendet die angezeigten Daten an das Modell.',
    'Review does not call a model. Only confirmation sends the data shown to the model.',
    '核对不会调用模型。仅在确认后才将所示数据发送给模型。',
  ],
  record: ['Unternehmen', 'Company', '企业'],
  instruction: ['Gespeicherte Anweisung', 'Saved instruction', '已保存指令'],
  model: ['Modell und Tarif', 'Model and rate', '模型与费率'],
  ceiling: ['Maximale Budgeteinheiten', 'Maximum budget units', '预算单位上限'],
  ask: ['Einmalig Text anfordern', 'Request text once', '请求一次文本'],
  cancel: ['Auftrag abbrechen', 'Cancel request', '取消请求'],
  close: ['Schließen', 'Close', '关闭'],
  waiting: ['Wird geprüft …', 'Checking…', '核对中…'],
  running: ['Text wird angefordert …', 'Requesting text…', '正在请求文本…'],
  result: ['Textvorschlag', 'Suggested text', '文本建议'],
  blocked: [
    'Keine gültige Freigabe für diese Kombination aus Daten, Modell und Budget. Bitte die Einstellungen prüfen.',
    'No current approval covers this data, model and budget. Check settings.',
    '此数据、模型和预算组合尚未获有效批准。请检查设置。',
  ],
  failure: [
    'Prüfung nicht möglich. Bitte Zugriff und Fassung prüfen.',
    'Could not verify access and revision.',
    '无法核对，请检查权限和版本。',
  ],
  reconciled: [
    'Abrechnung bestätigt. Die Antwort konnte nicht angezeigt werden.',
    'Usage confirmed. The reply could not be displayed.',
    '已确认计费，无法显示回复。',
  ],
  uncertain: [
    'Ergebnis ungeklärt. Vor einem neuen Auftrag die Abrechnung prüfen.',
    'Outcome uncertain. Check billing before starting another request.',
    '结果不明确。请核对账单后再发起新请求。',
  ],
  replay: [
    'Dieser Auftrag wurde bereits verarbeitet. Es wurde keine weitere Anfrage ausgelöst.',
    'Already processed. No new request was made.',
    '此请求已处理，未再次发送。',
  ],
  cancelled: ['Auftrag abgebrochen.', 'Request cancelled.', '已取消请求。'],
};
export function companyProposalText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof rows) => rows[key][index];
}
