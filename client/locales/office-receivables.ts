const de = {
  open: 'Offen',
  paid: 'Bezahlt',
  disputed: 'Bestritten',
  unresolved: 'Zu prüfen',
  evidence: 'Belege',
  due: 'Angegebene Fälligkeit',
  minor: 'kleinste Einheit',
  reminder: 'Mahnung',
  incomplete:
    'Nur bestätigte Posten sind in der Summe enthalten. Offene Zuordnungen einzeln prüfen.',
};
const en: typeof de = {
  open: 'Open',
  paid: 'Paid',
  disputed: 'Disputed',
  unresolved: 'Review needed',
  evidence: 'Evidence',
  due: 'Stated due date',
  minor: 'minor units',
  reminder: 'Reminder',
  incomplete:
    'Only confirmed entries are included in the total. Review unresolved items individually.',
};
const zh: typeof de = {
  open: '未结',
  paid: '已付',
  disputed: '有争议',
  unresolved: '待核实',
  evidence: '凭证',
  due: '注明的到期日',
  minor: '最小货币单位',
  reminder: '催款单',
  incomplete: '合计仅包括已确认的项目。请逐项核实其余记录。',
};
export const receivableText = { de, en, zh };
