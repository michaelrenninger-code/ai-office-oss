const rows = {
  retrieve: [
    'Gespeicherten Vorschlag abrufen',
    'Retrieve saved proposal',
    '读取已保存的建议',
  ],
  mandate: ['Mandat', 'Mandate', '授权范围'],
  choose: ['Mandat auswählen', 'Select a mandate', '选择授权范围'],
  countries: ['Gewählte Länder', 'Selected countries', '所选国家'],
  loading: [
    'Mandate werden geladen.',
    'Loading mandates.',
    '正在加载授权范围。',
  ],
  none: [
    'Keine freigegebenen Mandate verfügbar.',
    'No approved mandates are available.',
    '没有已批准的授权范围。',
  ],
  preview: ['Kosten prüfen', 'Preview cost', '预览费用'],
  confirm: [
    'Kostenobergrenze bestätigen und Vorschlag anfragen',
    'Confirm the cost ceiling and request a proposal',
    '确认费用上限并请求建议',
  ],
  cancel: ['Abbrechen', 'Cancel', '取消'],
  ceiling: [
    'Kostenobergrenze in Budgeteinheiten',
    'Cost ceiling in budget units',
    '费用上限（预算单位）',
  ],
  model: ['Modell', 'Model', '模型'],
  priceVersion: ['Preisversion', 'Price version', '价格版本'],
  expires: ['Gültig bis', 'Valid until', '有效期至'],
  expired: [
    'Die Kostenvorschau ist abgelaufen.',
    'The cost preview has expired.',
    '费用预览已过期。',
  ],
  withdrawn: [
    'Der Zugriff auf den Auftrag ist nicht mehr bestätigt.',
    'Access to this request can no longer be verified.',
    '无法继续验证对此请求的访问权限。',
  ],
  unavailable: [
    'Für diese Anfrage ist kein Modell verfügbar.',
    'No model is available for this request.',
    '此请求没有可用模型。',
  ],
  blocked: [
    'Die Anfrage wurde nicht freigegeben.',
    'The request was not approved.',
    '此请求未获批准。',
  ],
  budget: [
    'Das Modellbudget reicht für diese Anfrage nicht aus.',
    'The model budget is too low for this request.',
    '此请求的模型预算不足。',
  ],
  invalid: [
    'Der Modellvorschlag passt nicht zur gewählten Länderbegrenzung.',
    'The model proposal does not match the selected country limit.',
    '模型建议与所选国家限制不符。',
  ],
  replay: [
    'Für diesen Auftrag ist kein geprüfter Vorschlag verfügbar.',
    'No reviewed proposal is available for this request.',
    '此请求没有已审核的建议。',
  ],
  uncertain: [
    'Das Ergebnis ist unklar. Prüfe den ursprünglichen Auftrag, bevor du einen neuen startest.',
    'The outcome is uncertain. Check the original request before starting another.',
    '结果不明确。开始新请求前请核对原请求。',
  ],
  done: [
    'Der Vorschlag wurde zur Prüfung weitergegeben.',
    'The proposal was passed on for review.',
    '建议已提交审核。',
  ],
} satisfies Record<string, readonly [string, string, string]>;

export function countryCostText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof rows) => rows[key][index];
}
