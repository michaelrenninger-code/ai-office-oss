const rows = {
  title: ['Wissensquellen', 'Knowledge sources', '知识来源'],
  revision: ['Gespeicherte Fassung', 'Saved revision', '已保存版本'],
  check: ['Quellen prüfen', 'Check sources', '检查来源'],
  checkBinding: [
    'Neue Zuordnung prüfen',
    'Check staged binding',
    '检查待发布绑定',
  ],
  checkedBinding: [
    'Zuordnung für diese Kunden-ID geprüft',
    'Binding checked for this customer ID',
    '已检查此客户 ID 的绑定',
  ],
  stagedUnavailable: [
    'Für diese Fassung ist keine Prüfdatei mit genau einer Zuordnung hinterlegt.',
    'Stage exactly one binding for this saved revision.',
    '请为此已保存版本准备恰好一条绑定。',
  ],
  legacyProfileScope: [
    'Mindestens eine Pflichtquelle liegt noch in der profilweiten Ablage. Stelle sie im Wissensbereich des berechtigten Kunden bereit und prüfe die neue Zuordnung.',
    'A required source is still stored at profile level. Provision it in the authorized customer’s knowledge space and check the new binding.',
    '至少一个必需来源仍存放在整个配置文件的范围内。请将其放入获授权客户的知识空间，再检查新绑定。',
  ],
  checking: ['Quellen werden geprüft …', 'Checking sources…', '正在检查来源…'],
  unavailable: [
    'Die gespeicherte Fassung oder die Wissensfreigabe ist nicht verfügbar.',
    'The saved revision or its knowledge permissions are unavailable.',
    '已保存版本或其知识读取权限不可用。',
  ],
  inactive: [
    'Diese Fassung ist nicht freigegeben.',
    'This revision is inactive.',
    '此版本未启用。',
  ],
  unbound: [
    'Für diese Fassung ist keine geprüfte Quellenbindung hinterlegt.',
    'This revision has no approved source binding.',
    '此版本没有已批准的来源绑定。',
  ],
  sourceUnavailable: [
    'Mindestens eine Pflichtquelle ist gesperrt, geändert oder nicht angeschlossen. Prüfe die Quellen erneut.',
    'A required source is restricted, changed or disconnected. Check the sources again.',
    '至少一个必需来源已受限、变更或未连接。请重新检查来源。',
  ],
  conflict: [
    'Pflichtquellen widersprechen sich. Die Wissensprüfung ist gesperrt.',
    'Required sources disagree. Knowledge review is blocked.',
    '必需来源互相矛盾，知识检查已阻止。',
  ],
  openSource: ['Quelle prüfen', 'Check source', '检查来源'],
  knowledgeVersion: ['Wissensstand', 'Knowledge version', '知识版本'],
  documentVersion: ['Quellenfassung', 'Source revision', '来源版本'],
  sourceDigest: ['Quellprüfsumme', 'Source checksum', '来源校验和'],
  sourceDate: ['Stand der Quelle', 'Source date', '来源日期'],
  location: ['Quell-ID', 'Source ID', '来源 ID'],
  position: ['Belegposition', 'Document line', '单据行'],
  sku: ['Artikelnummer', 'Item number', '货号'],
  quantity: ['Menge', 'Quantity', '数量'],
  cents: ['Preis in Cent', 'Price in cents', '价格（分）'],
  value: ['Pflichtangabe', 'Required fact', '必需事实'],
  order: ['Archiv · Bestellung', 'Archive · purchase order', '归档 · 采购订单'],
  invoice: ['Archiv · Rechnung', 'Archive · invoice', '归档 · 发票'],
  profile: ['Profilwissen', 'Profile knowledge', '个人资料知识'],
  general: ['Mandatsweites Wissen', 'Mandate-wide knowledge', '委托范围知识'],
};
export function knowledgeReviewText(lang: string) {
  const index = lang.startsWith('de') ? 0 : lang.startsWith('zh') ? 2 : 1;
  return (key: keyof typeof rows) => rows[key][index];
}
