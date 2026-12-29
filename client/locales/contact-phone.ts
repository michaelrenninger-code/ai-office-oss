const words = {
  title: [
    'Telefon der zugeordneten Person ändern',
    'Change the assigned person’s phone number',
    '更改已分配联系人的电话号码',
  ],
  directTitle: ['Telefonnummer ändern', 'Change phone number', '更改电话号码'],
  hint: [
    'Wähle die Person. Die Änderung betrifft ihr Feld „Telefon“.',
    'Choose the person whose Phone field you want to change.',
    '请选择要更改“电话”字段的联系人。',
  ],
  nameSearch: ['Nach Namen suchen', 'Search by name', '按姓名搜索'],
  search: ['Suchen', 'Search', '搜索'],
  results: ['Zugeordnete Personen', 'Assigned people', '已分配的联系人'],
  emptySearch: [
    'Keine passende zugeordnete Person gefunden.',
    'No matching assigned person found.',
    '未找到匹配的已分配联系人。',
  ],
  previous: ['Vorherige Seite', 'Previous page', '上一页'],
  nextPage: ['Nächste Seite', 'Next page', '下一页'],
  reference: ['Kennung', 'Reference', '标识'],
  noCompany: ['Ohne Firma', 'No company', '无关联公司'],
  target: ['Zielperson', 'Target person', '目标联系人'],
  field: ['Feld', 'Field', '字段'],
  phone: ['Telefon', 'Phone', '电话'],
  company: ['Firma', 'Company', '公司'],
  current: ['Bisherige Telefonnummer', 'Current phone number', '当前电话号码'],
  compareCurrent: [
    'Prüfe die bisherige Nummer, um die richtige Person zu erkennen.',
    'Check the current number to verify the person.',
    '请核对当前号码以确认联系人。',
  ],
  noPhone: [
    'Keine Telefonnummer vorhanden',
    'No phone number on record',
    '尚无电话号码',
  ],
  newNumber: ['Neue Telefonnummer', 'New phone number', '新电话号码'],
  format: [
    '5 bis 15 Ziffern in 5 bis 40 Zeichen. Ein führendes Plus und übliche Trennzeichen sind möglich.',
    'Use 5 to 15 digits in 5 to 40 characters. A leading plus and standard separators are allowed.',
    '使用 5 至 40 个字符，其中包含 5 至 15 位数字。允许使用开头的加号和常用分隔符。',
  ],
  preview: ['Änderung prüfen', 'Review change', '检查更改'],
  reviewTitle: [
    'Vorschau der Telefonänderung',
    'Phone change preview',
    '电话号码更改预览',
  ],
  confirmTitle: [
    'Telefonänderung bestätigen',
    'Confirm phone change',
    '确认电话号码更改',
  ],
  confirmHint: [
    'Prüfe Zielperson, Firma und Nummern vor dem Speichern.',
    'Check the person, company, and numbers before saving.',
    '保存前请核对联系人、公司和电话号码。',
  ],
  confirm: [
    'Telefonänderung speichern',
    'Save phone change',
    '保存电话号码更改',
  ],
  cancel: ['Zurück', 'Back', '返回'],
  edit: ['Eingabe ändern', 'Edit input', '修改输入'],
  loading: ['Wird geprüft …', 'Checking…', '正在检查…'],
  saving: ['Änderung wird gespeichert …', 'Saving change…', '正在保存更改…'],
  saved: [
    'Telefonänderung gespeichert',
    'Phone change saved',
    '电话号码更改已保存',
  ],
  receipt: ['Beleg', 'Receipt', '凭证'],
  reload: [
    'Aktuellen Stand erneut prüfen',
    'Check the current record again',
    '重新检查当前记录',
  ],
  conflict: [
    'Der Stand hat sich geändert. Prüfe Zielperson und Telefonnummer erneut.',
    'The record has changed. Check the person and phone number again.',
    '记录已更改。请重新检查联系人和电话号码。',
  ],
  denied: [
    'Für diese Telefonänderung fehlt die Berechtigung.',
    'This phone change is not permitted.',
    '无权更改此电话号码。',
  ],
  unchanged: [
    'Die Telefonnummer ist bereits so gespeichert.',
    'This phone number is already on record.',
    '此电话号码已保存。',
  ],
  failed: [
    'Die Abfrage oder Speicherung konnte nicht abgeschlossen werden. Bitte versuche es erneut.',
    'The request could not be completed. Please try again.',
    '无法完成请求，请重试。',
  ],
} as const;

export function contactPhoneText(locale: string) {
  const index = locale.startsWith('de') ? 0 : locale.startsWith('zh') ? 2 : 1;
  const number = new Intl.NumberFormat(locale);
  return {
    label: (key: keyof typeof words) => words[key][index],
    page: (page: number, pages: number, total: number) =>
      [
        `Seite ${number.format(page)} von ${number.format(pages)} · ${number.format(total)} Treffer`,
        `Page ${number.format(page)} of ${number.format(pages)} · ${number.format(total)} results`,
        `第 ${number.format(page)} 页，共 ${number.format(pages)} 页 · ${number.format(total)} 个结果`,
      ][index],
  };
}
