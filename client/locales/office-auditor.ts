const labels = {
  source:['Quellfeld','Source field','源字段'],target:['Zielfeld','Target field','目标字段'],readTable:['Tabelle','Table','数据表'],
  upstream:['Vorgelagerter Ablauf','Upstream flow','上游流程'],
  typeChanged:['Datentyp geändert. Zuordnung prüfen.','Type changed. Check mapping.','类型已变更，请检查映射。'],
  unavailableReference:['Nicht mehr verfügbar. Bitte neu auswählen.','Unavailable. Select again.','不可用，请重新选择。'],
  retryActivation: [
    'Die letzte Bestätigung ist offen. Erneutes Bestätigen verwendet denselben Prüfbeleg und dieselbe Vorgangsnummer.',
    'Your last confirmation is unresolved. Confirming again uses the same review and operation ID.',
    '上次确认结果尚未明确。再次确认时将使用原审核凭证和操作编号。',
  ],
  personalProfile: [
    'Prüfbereich · Persönliches Profil',
    'Scope · Personal profile',
    '检查范围 · 个人配置',
  ],
  mandate: ['Prüfbereich · Mandat', 'Scope · Mandate', '检查范围 · 委托'],
  nativeBinding: [
    'Zuordnung zum eingerichteten Modelldienst geprüft. Kein Live-Aufruf.',
    'Configured model service binding verified. No live call.',
    '已验证已配置的模型服务绑定。未调用实际模型。',
  ],
  simulationBinding: [
    'Modellzuordnung für die Simulation geprüft. Kein Live-Aufruf.',
    'Model binding checked for simulation. No live call.',
    '已检查模拟模型绑定。未调用实际模型。',
  ],
  notConfigured: [
    'Kein Modell eingerichtet. Die Prüfung umfasst nur die gespeicherten Regeln.',
    'No model configured. Only saved rules were checked.',
    '未配置模型。仅检查已保存的规则。',
  ],
  bindingUnavailable: [
    'Modellzuordnung nicht verfügbar. Kein Live-Aufruf.',
    'Model binding unavailable. No live call.',
    '模型绑定不可用。未调用实际模型。',
  ],
  notRequired: [
    'Für diese Prüfung ist kein Modell erforderlich.',
    'No model is required for these checks.',
    '此检查无需模型。',
  ],
  check: [
    'Gespeicherte Fassung prüfen',
    'Check saved revision',
    '检查已保存版本',
  ],
  passed: ['Prüfung bestanden', 'Checks passed', '检查通过'],
  failed: [
    'Bitte vor der Freigabe korrigieren',
    'Correct before approval',
    '请在批准前更正',
  ],
  savedPreview: ['Eingaben und Ziele', 'Inputs and destinations', '输入和目标'],
  knowledge: ['Wissensstand', 'Knowledge revision', '知识版本'],
  foreignProfile: ['Profiltrennung', 'Profile isolation', '配置隔离'],
  unexpectedTrigger: ['Auslöser', 'Trigger', '触发器'],
  excludedSource: ['Quellenausschluss', 'Excluded sources', '排除的来源'],
  missingReply: ['Fehlende Antwort', 'Missing reply', '缺少回复'],
  unconditionalBranch: ['Bedingungen', 'Conditions', '条件'],
  promptHistory: ['Anweisungen', 'Instructions', '指令'],
};
export function auditorText(language = 'de') {
  const i = language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof labels) => labels[key][i];
}
