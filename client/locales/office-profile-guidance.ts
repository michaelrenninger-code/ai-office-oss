import type { Decision } from '../pages/profile-preview/profile-decisions.js';

const reasons = {
  name: [
    'Der Name erscheint in der Profilauswahl. Wähle eine eindeutige Bezeichnung.',
    'Choose a distinct name to identify this profile in the selector.',
    '请选择一个易于在列表中识别的名称。',
  ],
  subtitle: [
    'Beschreibe kurz, welche Arbeit zu diesem Profil gehört.',
    'Briefly describe which work belongs to this profile.',
    '请简述此档案涉及的工作。',
  ],
  scope: [
    'Das Mandat begrenzt die Auswahl. Ein Wechsel entfernt die bisherige Zuordnung von Konten, Aufgaben, Firmen, Kontakten und Adressregeln aus dem Entwurf.',
    'The mandate limits your choices. Switching clears account, task, company, contact and address rules in this draft.',
    '授权范围决定可选项。切换将清除此草稿的账户、任务、公司、联系人和地址规则。',
  ],
  locked: [
    'Das Mandat dieser Fassung ist festgelegt. Für ein anderes Mandat kannst du eine Kopie anlegen.',
    'The mandate is fixed for this version. Create a copy to use another mandate.',
    '此版本的授权范围已固定。可创建副本以使用其他范围。',
  ],
  design: [
    'Das Motiv hilft beim Wiedererkennen und ändert keine Berechtigungen.',
    'The illustration helps identify this profile and does not change permissions.',
    '图案用于识别档案，不会更改权限。',
  ],
  kinds: [
    'Die Bezeichnung erscheint im Profil. Beim Umbenennen bleiben bestehende Beziehungen erhalten.',
    'This label appears in the profile. Renaming preserves its relationships.',
    '此名称显示在档案中。重命名保留现有关系。',
  ],
  related: [
    'Du kannst aktive Bezeichnungen verschiedener Arten miteinander verbinden.',
    'You can link active labels of different kinds.',
    '可关联不同类型的有效标签。',
  ],
  accounts: [
    'Ordne nur tatsächlich benötigte Postfächer zu. Die Auswahl erteilt keine Versandfreigabe.',
    'Include only required mailboxes. Selecting one does not authorize sending.',
    '仅选择必要的邮箱。选择邮箱不会授权发送。',
  ],
  tasks: [
    'Zur Auswahl stehen Aufgaben ohne Firma oder mit einer im Profil gewählten Firma.',
    'Choose tasks without a company or with a company selected in this profile.',
    '可选择无关联公司或与当前档案所选公司关联的任务。',
  ],
  companies: [
    'Die Auswahl verweist auf Firmen dieses Mandats. Sie legt keine Kopien an.',
    'Select references to companies in this mandate. No copies are created.',
    '选择此授权范围内的公司引用，不会创建副本。',
  ],
  contacts: [
    'Nur Kontakte des gewählten Mandats stehen zur Auswahl.',
    'Only contacts in the selected mandate are available.',
    '仅可选择当前授权范围内的联系人。',
  ],
  domains: [
    'Die Domain wird als Zuordnungshinweis im Entwurf ergänzt.',
    'The domain is added to the draft as an assignment hint.',
    '域名将作为分配提示添加到草稿中。',
  ],
  excluded: [
    'Diese Adresse wird in die Ausschlussliste des Entwurfs aufgenommen.',
    'The address will be added to the exclusion list in this draft.',
    '该地址将加入草稿的排除列表。',
  ],
  review: [
    'Prüfe die Auswirkungen vor dem Speichern. Du kannst jede Antwort erneut öffnen.',
    'Review the effects before saving. You can reopen any answer.',
    '保存前请检查影响。可以重新打开任何回答。',
  ],
  later: ['Später entscheiden', 'Decide later', '稍后决定'],
} satisfies Record<Decision | 'review' | 'locked' | 'later', string[]>;

export function profileGuidance(language = 'de-DE') {
  const index = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof reasons) => reasons[key][index];
}
