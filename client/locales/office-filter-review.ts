const rows = {
  included: ['Enthalten', 'Included', '已包含'],
  modelPreview: ['Modellkosten prüfen', 'Review model costs', '核对模型费用'],
  open: ['Quellfilter eingrenzen', 'Narrow source filter', '缩小来源筛选范围'],
  openCountries: [
    'Firmenländer begrenzen',
    'Limit company countries',
    '限制公司所在国家',
  ],
  openDeveloper: [
    'Entwickleragent anfragen',
    'Ask the developer agent',
    '询问开发代理',
  ],
  reviewCountries: [
    'Länderauswahl prüfen',
    'Review country selection',
    '核对国家选择',
  ],
  developerHelp: [
    'Gib zum Beispiel „nur Japan und Frankreich“ oder „nur JP, FR“ ein. Prüfe die Auswahl vor der Anfrage. Alternativ kannst du die Länder einzeln auswählen.',
    'Enter “Japan and France only” or “JP, FR only”, then review your selection before requesting a proposal. You can also pick countries individually.',
    '例如，输入“仅限日本和法国”或“仅限JP、FR”。提交建议请求前请核对选择，也可以逐个选择国家。',
  ],
  developerRequest: ['Änderungswunsch', 'Requested change', '修改请求'],
  developerPhrase: [
    'nur Deutschland und Österreich',
    'Germany and Austria only',
    '仅限德国和奥地利',
  ],
  requestSuggestion: ['Vorschlag anfragen', 'Request proposal', '请求建议'],
  noCountryLimit: ['Keine Länderbegrenzung', 'No country limit', '无国家限制'],
  simulation: [
    'Vorschlag aus Testsimulation',
    'Proposal from test simulation',
    '来自测试模拟的建议',
  ],
  configured: [
    'Vorschlag des konfigurierten Modells',
    'Proposal from the configured model',
    '来自已配置模型的建议',
  ],
  unavailable: [
    'Für diese Anfrage ist kein Modelladapter verfügbar.',
    'No model adapter is available for this request.',
    '此请求没有可用的模型适配器。',
  ],
  blocked: [
    'Die Modellanfrage wurde nicht freigegeben.',
    'The model request was blocked.',
    '模型请求已被阻止。',
  ],
  invalid: [
    'Der Modellvorschlag passt nicht zur erlaubten Länderbegrenzung.',
    'The model proposal does not match the permitted country limit.',
    '模型建议不符合允许的国家限制。',
  ],
  pending: [
    'Die Antwort ist unklar. Der Modellaufruf wird nicht wiederholt.',
    'The outcome is uncertain. The model call will not be repeated.',
    '结果不明确，模型调用不会重复。',
  ],
  replay: [
    'Für diese Anfrage liegt kein geprüfter Vorschlag vor.',
    'No reviewed proposal is available for this request.',
    '此请求没有已审核的建议。',
  ],
  budget: [
    'Für diese Anfrage reicht das Modellbudget nicht.',
    'The model budget is too low for this request.',
    '此请求的模型预算不足。',
  ],
  selectCountries: [
    'Firmenländer auswählen',
    'Select company countries',
    '选择公司所在国家',
  ],
  selectionHelp: [
    'Deine Auswahl gilt verbindlich. Bei einer bestehenden Liste kannst du nur Länder entfernen.',
    'Your selection is binding. You can only remove countries from an existing list.',
    '你的选择具有约束力。对于现有名单，只能移除国家。',
  ],
  addCountry: ['Land hinzufügen', 'Add country', '添加国家'],
  removeCountry: ['Entfernen', 'Remove', '移除'],
  noSelection: [
    'Noch kein Land ausgewählt',
    'No country selected yet',
    '尚未选择国家',
  ],
  modelMaximum: [
    'Kostenobergrenze in Tarifeinheiten',
    'Maximum charge in tariff units',
    '费用上限（计价单位）',
  ],
  modelCharged: ['Abgerechnet', 'Charged', '已计费'],
  countryRule: [
    'CRM-Feld „Land“ der Firma',
    'Company country field in CRM',
    'CRM 公司国家字段',
  ],
  countryList: [
    'Deutschland und Österreich',
    'Germany and Austria',
    '德国和奥地利',
  ],
  countryHelp: [
    'Nur Firmen mit dem CRM-Ländercode DE oder AT werden erfasst. Andere und fehlende Ländercodes werden ausgeschlossen.',
    'Only companies with CRM country code DE or AT pass. Other and missing codes are excluded.',
    '仅纳入 CRM 国家代码为 DE 或 AT 的公司。其他国家代码或缺失值均被排除。',
  ],
  countryReach: [
    'Prüfbeispiele für das CRM-Länderfeld',
    'Test examples for the CRM country field',
    'CRM 国家字段测试示例',
  ],
  DE: ['Deutschland', 'Germany', '德国'],
  AT: ['Österreich', 'Austria', '奥地利'],
  CH: ['Schweiz', 'Switzerland', '瑞士'],
  missing: ['Keine Länderangabe', 'Country missing', '缺少国家信息'],
  openExclusion: [
    'Quellausschluss hinzufügen',
    'Add a source exclusion',
    '添加来源排除条件',
  ],
  exclusionHelp: [
    'Quelltexte mit diesem Wortlaut werden ausgeschlossen. Groß- und Kleinschreibung spielt keine Rolle.',
    'Source text containing this phrase will be excluded. Matching ignores case.',
    '包含此文字的来源将被排除，匹配时不区分大小写。',
  ],
  exclusionText: [
    'Auszuschließender Wortlaut',
    'Text to exclude',
    '要排除的文字',
  ],
  reach: [
    'Reichweite anhand von Prüfbeispielen',
    'Source matching on test examples',
    '用测试示例检查匹配范围',
  ],
  withChange: ['Mit Änderung', 'With change', '修改后'],
  passes: ['Vom Quellfilter erfasst', 'Passes source filter', '通过来源筛选'],
  excluded: ['Ausgeschlossen', 'Excluded', '已排除'],
  help: [
    'Der bisherige Suchtext muss vollständig erhalten bleiben. Es entsteht eine neue Version ohne Aktivierung.',
    'Keep the previous search text intact. The new version will remain inactive.',
    '请保留完整的原搜索文字，新版本不会自动启用。',
  ],
  before: ['Bisher', 'Previous', '原值'],
  after: ['Neuer Suchtext', 'New search text', '新搜索文字'],
  check: ['Änderung prüfen', 'Check change', '检查修改'],
  checked: ['Prüfung bestanden', 'Checks passed', '检查通过'],
  confirm: ['Änderung bestätigen', 'Confirm change', '确认修改'],
  confirmed: [
    'Bestätigt. Noch nicht gespeichert.',
    'Confirmed. Not saved yet.',
    '已确认，尚未保存。',
  ],
  execute: [
    'Als neue Version speichern',
    'Save as new version',
    '另存为新版本',
  ],
  rejected: [
    'Prüfung fehlgeschlagen. Prüfe Quellen, Rechte und Abhängigkeiten im Auditor.',
    'Checks failed. Review sources, access and dependencies in the auditor.',
    '检查失败。请在审核器中检查来源、权限和依赖项。',
  ],
  completed: [
    'Gespeichert ohne Aktivierung',
    'Saved without activation',
    '已保存，未启用',
  ],
  cancel: ['Verwerfen', 'Discard', '放弃'],
  cancelled: ['Änderung verworfen.', 'Change discarded.', '已放弃修改。'],
  failed: [
    'Keine Bestätigung erhalten. Prüfe die aktuelle Version und deine Rechte.',
    'No confirmation received. Check the current version and your permissions.',
    '未收到确认，请检查当前版本和权限。',
  ],
  retry: [
    'Denselben Schritt wiederholen',
    'Retry the same step',
    '重试当前步骤',
  ],
};
export function filterText(lang: string) {
  const i = lang.startsWith('de') ? 0 : lang.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof rows) => rows[key][i];
}
