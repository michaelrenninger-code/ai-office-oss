const labels = {
  numberHelp: [
    'Für Belege als Schlüssel das genaue Einheitenzeichen, den Währungscode oder * für alle Zahlen eintragen. Das Format ändert nur die Darstellung.',
    'For document review, enter the exact unit, currency code or * for all numbers. This changes presentation only.',
    '单据中使用准确单位、货币代码或 *（所有数字）作为键。仅改变显示格式。',
  ],
  trial: [
    'Vorgaben für die manuelle Probe auswählen. Ohne bestätigten Kunden gelten keine Kundenvorgaben. Der Server prüft die Auswahl beim Speichern und Starten.',
    'Select guidance for the manual trial. Customer rules require a verified customer. Access is checked on save and start.',
    '选择手动测试的规则。客户规则需要已验证的客户。保存及启动时检查权限。',
  ],
  missingRule: [
    'Vorgabe nicht mehr verfügbar. Auswahl entfernen oder ersetzen.',
    'Rule unavailable. Remove or replace this selection.',
    '规则不可用，请移除或替换。',
  ],
  title: ['Fachbegriffe und Regeln', 'Terminology and rules', '术语和规则'],
  revision: ['Version', 'Version', '版本'],
  add: ['Regel hinzufügen', 'Add rule', '添加规则'],
  remove: ['Entfernen', 'Remove', '移除'],
  save: ['Regeln speichern', 'Save rules', '保存规则'],
  reset: ['Entwurf verwerfen', 'Discard draft', '放弃草稿'],
  saved: ['Regeln gespeichert', 'Rules saved', '规则已保存'],
  conflict: [
    'Version geändert. Bitte Entwurf prüfen und vor dem Weiterarbeiten verwerfen.',
    'Version changed. Review and discard the draft before continuing.',
    '版本已更改。请检查并放弃草稿后再继续。',
  ],
  help: [
    'Nur für dieses eigene Profil. Bei gleichem Typ und Schlüssel gilt zuerst die Kundenvorgabe, dann die persönliche, die Firmen- und zuletzt die allgemeine Regel. Im selben Bereich gewinnt die höhere Zahl. Keine Umrechnung oder Rechtevergabe.',
    'Private to this profile. For the same type and key, customer overrides personal, then organization, then general. Higher priority wins within a scope. No conversions or permission changes.',
    '仅限本人的此配置。类型和键相同时，优先顺序为客户、个人、组织、通用。同一范围内数值较高者优先。不会换算或授予权限。',
  ],
  kind: ['Typ', 'Type', '类型'],
  term: ['Begriff und Schreibweise', 'Term and spelling', '术语和拼写'],
  language: ['Sprache', 'Language', '语言'],
  salutation: ['Anrede', 'Salutation', '称呼'],
  unit: ['Maßeinheit', 'Unit', '计量单位'],
  currency: ['Währung', 'Currency', '货币'],
  number: ['Zahlenformat', 'Number format', '数字格式'],
  knowledge: ['Wissen', 'Knowledge', '知识'],
  key: [
    'Schlüssel oder Ausgangsbegriff',
    'Key or original term',
    '键或原始术语',
  ],
  value: ['Vorgabe', 'Preferred value', '首选值'],
  source: ['Quelle', 'Source', '来源'],
  scope: ['Geltungsbereich', 'Scope', '适用范围'],
  personal: ['Persönlich', 'Personal', '个人'],
  general: ['Allgemein', 'General', '通用'],
  organization: ['Firma', 'Organization', '组织'],
  customer: ['Kunde', 'Customer', '客户'],
  customerId: ['Stabile Kunden-ID', 'Stable customer ID', '客户唯一编号'],
  priority: ['Vorrang (0–99)', 'Priority (0–99)', '优先级 (0–99)'],
  until: [
    'Gültig bis einschließlich (UTC, optional)',
    'Valid through (UTC, optional)',
    '有效期至（UTC，可选）',
  ],
  approved: [
    'Für dieses Profil freigegeben',
    'Approved for this profile',
    '已批准用于此配置',
  ],
  preview: [
    'Vorschau vor der Rechteprüfung',
    'Preview before access checks',
    '权限检查前预览',
  ],
  unknown: ['Ohne Kundenzuordnung', 'No customer assigned', '未关联客户'],
  empty: [
    'Keine passende freigegebene Regel',
    'No applicable approved rule',
    '没有适用的已批准规则',
  ],
  invalid: [
    'Markierte Angaben prüfen. Pflichtfelder ausfüllen und je Schlüssel und Bereich einen eindeutigen Vorrang wählen.',
    'Check highlighted fields. Fill in required values and use a unique priority per key and scope.',
    '请检查标记字段，填写必填项。同一键和范围内优先级必须唯一。',
  ],
  languageHint: [
    'Sprachcode, z. B. fr-CA',
    'Language tag, e.g. fr-CA',
    '语言代码，例如 fr-CA',
  ],
  currencyHint: [
    'Währungscode, z. B. CHF',
    'Currency code, e.g. CHF',
    '货币代码，例如 CHF',
  ],
};
export function ruleText(language: string) {
  const index = language?.startsWith('de')
    ? 0
    : language?.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof labels) => labels[key][index];
}
