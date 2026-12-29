const words = {
  path: ['Privat / Kontakte', 'Private / Contacts', '私人 / 联系人'],
  open: ['Ziel offen', 'Goal undecided', '目标待定'],
  question: [
    'Willst du Personen hinzufügen oder eine Kontaktart anlegen?',
    'Do you want to add people or create a contact type?',
    '你想添加人员，还是创建联系人类型？',
  ],
  people: ['Personen hinzufügen', 'Add people', '添加人员'],
  type: ['Kontaktart anlegen', 'Create contact type', '创建联系人类型'],
  other: ['Anders …', 'Something else …', '其他 …'],
  describe: [
    'Was möchtest du für deine Kontakte tun?',
    'What would you like to do with your contacts?',
    '你想如何处理联系人？',
  ],
  clarify: [
    'Beschreibe dein Ziel, damit du den passenden Schritt wählen kannst.',
    'Describe your goal so you can choose the right step.',
    '请描述你的目标，以便选择合适的步骤。',
  ],
  unknown: [
    'Das Ziel ist noch offen. Wähle eine Möglichkeit oder beschreibe dein Vorhaben genauer.',
    'The goal is still undecided. Choose an option or describe what you want to do more precisely.',
    '目标仍待定。请选择一项，或更具体地描述你的意图。',
  ],
  check: ['Eingabe prüfen', 'Review input', '审核输入'],
  name: ['Name der Kontaktart', 'Contact type name', '联系人类型名称'],
  rename: ['Vorschlag ändern', 'Change suggestion', '修改建议'],
  preview: [
    'Neue Kontaktart ›{name}‹',
    'New contact type “{name}”',
    '新联系人类型“{name}”',
  ],
  optional: ['Keine Pflichtfirma', 'Company optional', '公司为选填项'],
  unsaved: ['Noch nicht gespeichert', 'Not saved yet', '尚未保存'],
  unchanged: [
    'Bestehende Kontakte bleiben unverändert.',
    'Existing contacts stay as they are.',
    '现有联系人保持不变。',
  ],
  adopt: ['In Entwurf übernehmen', 'Add to draft', '加入草稿'],
  matched: [
    'Kontaktart ›{name}‹ ist bereits vorhanden.',
    'Contact type “{name}” already exists.',
    '联系人类型“{name}”已存在。',
  ],
  unavailable: [
    'Der Name ist bereits vergeben. Wähle einen anderen Namen.',
    'This name is already in use. Choose another name.',
    '该名称已被使用。请选择其他名称。',
  ],
  useExisting: ['Vorhandene Art nutzen', 'Use existing type', '使用现有类型'],
  peopleQuestion: [
    'Wie möchtest du Personen hinzufügen?',
    'How do you want to add people?',
    '你想如何添加人员？',
  ],
  single: ['Einzelanlage', 'Add one person', '添加一人'],
  list: ['Listenprüfung', 'Review a list', '审核名单'],
  back: ['Zur Zielauswahl', 'Back to goal selection', '返回目标选择'],
  invalidName: [
    'Gib einen Namen mit höchstens 140 Zeichen ein.',
    'Enter a name of up to 140 characters.',
    '请输入不超过 140 个字符的名称。',
  ],
} as const;

export function contactIntentText(language: string) {
  const column = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words, name = '') =>
    words[key][column].replace('{name}', () => name);
}
