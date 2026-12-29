type Copy = readonly [german: string, english: string, chinese: string];

const labels = {
  title: ['Kapazität im Datenbereich', 'Data area capacity', '数据区域容量'],
  tables: ['Eigene Tabellen', 'Custom tables', '自定义表'],
  measured: ['Gemessen am', 'Measured', '测量时间'],
  warning: [
    'Mindestens 80 Prozent der Plätze sind belegt oder reserviert.',
    'At least 80% of slots are occupied or reserved.',
    '至少 80% 的位置已占用或已预留。',
  ],
  critical: [
    'Mindestens 95 Prozent der Plätze sind belegt oder reserviert.',
    'At least 95% of slots are occupied or reserved.',
    '至少 95% 的位置已占用或已预留。',
  ],
  extension: [
    'Kapazität beim Erweitern',
    'Capacity for this extension',
    '当前扩展容量',
  ],
  existing: ['Vorhandenes Feld', 'Existing field', '现有字段'],
  select: ['Feld wählen', 'Choose field', '选择字段'],
  open: ['Vorhandenes Feld öffnen', 'Open existing field', '打开现有字段'],
  retained: [
    'Dein Entwurf bleibt erhalten, während du das vorhandene Feld prüfst.',
    'Your draft is retained while you review the existing field.',
    '查看现有字段时，你的草稿会保留。',
  ],
} satisfies Record<string, Copy>;

export function capacityText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  const number = new Intl.NumberFormat(language);
  return {
    label: (key: keyof typeof labels) => labels[key][index],
    summary: (
      kind: 'tables' | 'fields',
      used: number,
      limit: number,
      free: number,
    ) => {
      const current = number.format(used);
      const maximum = number.format(limit);
      const available = number.format(free);
      return [
        `${current} von ${maximum} ${kind === 'tables' ? 'Tabellen' : 'Feldern'} · noch ${available} frei`,
        `${current} of ${maximum} ${kind === 'tables' ? 'tables' : 'fields'} · ${available} free`,
        `${kind === 'tables' ? '表' : '字段'}已使用 ${current} / ${maximum} · 剩余 ${available}`,
      ][index];
    },
    details: (occupied: number, reserved: number) =>
      [
        `${number.format(occupied)} belegt · ${number.format(reserved)} reserviert`,
        `${number.format(occupied)} occupied · ${number.format(reserved)} reserved`,
        `${number.format(occupied)} 已占用 · ${number.format(reserved)} 已预留`,
      ][index],
  };
}
