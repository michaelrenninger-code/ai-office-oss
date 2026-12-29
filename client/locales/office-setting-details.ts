const labels = {
  reminder: [
    'Fällige Aufgaben · gespeicherte Regeln',
    'Due tasks · saved rules',
    '到期任务 · 已保存的规则',
  ],
  notSelected: [
    'Dieses Profil ist für Erinnerungen nicht ausgewählt.',
    'This profile is not selected for reminders.',
    '当前未选择此配置用于提醒。',
  ],
  archived: [
    'Diese Regel ist archiviert.',
    'This rule is archived.',
    '此规则已归档。',
  ],
  otherEvent: [
    'Diese Regel betrifft ein anderes Ereignis.',
    'This rule applies to another event.',
    '此规则适用于其他事件。',
  ],
  invalidRule: [
    'Erinnerung gesperrt. Bitte Profil, Zeitfenster und Zeitzone prüfen.',
    'Reminder blocked. Check the profile, time window and time zone.',
    '提醒已阻止。请检查配置、时段和时区。',
  ],
  channelConflict: [
    'Die Regeln widersprechen sich. In-App-Erinnerungen bleiben gesperrt, bis die Kanäle übereinstimmen.',
    'Channels conflict. In-app reminders are blocked until the rules agree.',
    '渠道规则冲突。解决冲突后才能发送应用内提醒。',
  ],
  channelDenied: [
    'Die Regeln erlauben keine In-App-Erinnerung.',
    'The rules do not allow in-app reminders.',
    '规则不允许应用内提醒。',
  ],
  quiet: [
    'Die Ruhezeit verschiebt die Erinnerung.',
    'Quiet hours defer the reminder.',
    '静默时段内提醒将推迟。',
  ],
  allowed: [
    'Die Regeln erlauben eine In-App-Erinnerung. Die tatsächliche Zustellung wird separat geprüft.',
    'The rules allow an in-app reminder. Delivery is checked separately.',
    '规则允许应用内提醒。实际送达情况另行验证。',
  ],
  pending: [
    'Betroffene offene Vorgänge',
    'Affected open cases',
    '受影响的未结事项',
  ],
  partial: [
    'Die Zuordnung ist unvollständig. Ältere Vorgänge können ebenfalls betroffen sein.',
    'The list may be incomplete. Older cases may also be affected.',
    '关联不完整。较早的事项也可能受到影响。',
  ],
  none: [
    'Keine offenen Vorgänge betroffen.',
    'No open cases affected.',
    '没有受影响的未结事项。',
  ],
  review: ['Auswirkungen prüfen', 'Review changes', '检查影响'],
  consequences: [
    'Diese Vorgänge verwenden die bisherige Einstellung. Nach dem Speichern kann eine erneute Prüfung nötig sein.',
    'These cases use the previous setting. They may need another review after you save.',
    '这些事项使用之前的设置。保存后可能需要重新检查。',
  ],
  cancel: ['Zurück zum Entwurf', 'Back to draft', '返回草稿'],
  apply: ['Änderung speichern', 'Save change', '保存更改'],
  title: ['Einstellungsdetails', 'Setting details', '设置详情'],
  owner: ['Eigentümer', 'Owner', '所有者'],
  personal: ['Persönliche Ansicht', 'Personal view', '个人视图'],
  scope: ['Geltung', 'Scope', '范围'],
  source: ['Quelle', 'Source', '来源'],
  account: [
    'Persönliche Einstellungen',
    'Personal preferences',
    '个人偏好设置',
  ],
  defaults: ['Vorgabe der Ansicht', 'View default', '视图默认值'],
  stored: ['Gespeichert', 'Saved', '已保存'],
  draft: ['Im Entwurf', 'Draft', '草稿'],
  shown: ['In der Ansicht', 'In this view', '当前视图'],
  live: ['Wirksam', 'In effect', '实际生效'],
  unknown: ['Nicht nachgewiesen', 'Unverified', '未验证'],
  edited: [
    'Eintrag zuletzt geändert',
    'Entry last changed',
    '记录最后修改时间',
  ],
  used: [
    'Zuletzt erfolgreich verwendet',
    'Last successfully used',
    '上次成功使用',
  ],
  empty: ['Leer', 'Empty', '空'],
  missing: ['Nicht gespeichert', 'Not saved', '未保存'],
  protected: ['Geschützter Wert', 'Protected value', '受保护的值'],
  loading: ['Wird geladen …', 'Loading…', '正在加载…'],
  failed: [
    'Zeitangaben nicht verfügbar',
    'Timestamps unavailable',
    '时间信息不可用',
  ],
  note: [
    'Diese Angaben gelten für dein Konto. Organisationsregeln und Zugriffsrechte können die Wirkung einschränken.',
    'These settings belong to your account. Organization rules and permissions may limit their effect.',
    '这些设置属于你的账户。组织规则和权限可能限制实际效果。',
  ],
  close: ['Schließen', 'Close', '关闭'],
  edit: ['Zum Feld', 'Go to field', '前往字段'],
};
export function settingLabel(language: string) {
  const i = language.startsWith('de') ? 0 : language.startsWith('zh') ? 2 : 1;
  return (k: keyof typeof labels) => labels[k][i];
}
