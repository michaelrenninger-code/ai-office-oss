const words = {
  title: ['Speicherprüfung', 'Storage check', '存储检查'],
  available: [
    'Kleinster verfügbarer Spielraum',
    'Smallest available headroom',
    '最小可用余量',
  ],
  required: [
    'Erforderlicher Spitzenbedarf',
    'Required peak capacity',
    '所需峰值容量',
  ],
  measuredAt: ['Messzeit', 'Measured at', '测量时间'],
  notKnown: ['Unbekannt', 'Unknown', '未知'],
  ready: [
    'Die Speicherprüfung ist bestanden.',
    'The storage check passed.',
    '存储检查已通过。',
  ],
  unknown: [
    'Der verfügbare Spielraum konnte nicht vollständig ermittelt werden.',
    'Available headroom could not be fully measured.',
    '无法完整测量可用余量。',
  ],
  insufficient: [
    'Der verfügbare Spielraum reicht für diese Auswahl nicht aus.',
    'Available headroom is insufficient for this selection.',
    '可用余量不足以处理当前选择。',
  ],
  unverified: [
    'Für diese Auswahl fehlen bestätigte Voraussetzungen.',
    'Some prerequisites for this selection are unverified.',
    '此选择的部分前提条件尚未验证。',
  ],
  reasons: ['Sperrgründe', 'Reasons for the block', '阻止原因'],
  storage: ['Speicherplatz', 'Storage space', '存储空间'],
  quota: ['Kontingent', 'Quota', '配额'],
  recovery: ['Wiederherstellung', 'Recovery', '恢复能力'],
  retry: ['Erneut prüfen', 'Check again', '重新检查'],
  keep: ['Entwurf behalten', 'Keep draft', '保留草稿'],
  smaller: [
    'Kleineren Teil wählen',
    'Choose a smaller batch',
    '选择较小的批次',
  ],
  smallerHint: [
    'Wähle die Zeilen für eine neue Prüfung. Von hier kannst du zum vollständigen Listenentwurf zurückkehren.',
    'Choose the rows to check. You can return to the full list draft from here.',
    '选择要检查的行。你可以从此处返回完整的名单草稿。',
  ],
  checkSubset: [
    'Ausgewählte Zeilen prüfen',
    'Check selected rows',
    '检查所选行',
  ],
  cancel: ['Zurück', 'Back', '返回'],
} as const;

export function privateContactStorageText(locale: string) {
  const index = locale.startsWith('de') ? 0 : locale.startsWith('zh') ? 2 : 1;
  const number = new Intl.NumberFormat(locale);
  return {
    label: (key: keyof typeof words) => words[key][index],
    count: (selected: number, total: number) =>
      [
        `${number.format(selected)} von ${number.format(total)} Zeilen ausgewählt`,
        `${number.format(selected)} of ${number.format(total)} rows selected`,
        `已选择 ${number.format(total)} 行中的 ${number.format(selected)} 行`,
      ][index],
  };
}
