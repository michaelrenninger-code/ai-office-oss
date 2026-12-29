const entries = {
  device: ['Browserkennung', 'Browser ID', '浏览器标识'],
  verify: [
    'Lass diese Kennung einmalig am Desktop überprüfen. Sie allein gibt keinen Zugriff.',
    'Have this ID verified once on your desktop. It grants no access on its own.',
    '请在桌面设备上验证此标识。标识本身不授予访问权限。',
  ],
  continue: ['Weiter zur Anmeldung', 'Continue to sign in', '继续登录'],
  login: ['Anmelden', 'Sign in', '登录'],
  account: [
    'E-Mail oder Benutzername',
    'Email or username',
    '电子邮件或用户名',
  ],
  password: ['Passwort', 'Password', '密码'],
  denied: [
    'Anmeldung nicht möglich. Bitte prüfe deine Angaben.',
    'Unable to sign in. Check your details.',
    '无法登录，请检查登录信息。',
  ],
  retry: ['Erneut versuchen', 'Retry', '重试'],
  logout: ['Abmeldung erneut versuchen', 'Retry sign out', '重试退出'],
  offline: [
    'Verbindung nicht verfügbar.',
    'Connection unavailable.',
    '无法连接。',
  ],
} as const;
export function entryText(language: string) {
  return (key: keyof typeof entries) =>
    entries[key][
      language.startsWith('zh') ? 2 : language.startsWith('en') ? 1 : 0
    ];
}
