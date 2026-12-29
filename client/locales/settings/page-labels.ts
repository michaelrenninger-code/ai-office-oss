// Use the same German page names for plugin navigation and the route trail.
// Only exact, static paths qualify. A record's own title must always win.
const labels = new Map([
  ['/me/security', 'Konto und Sicherheit'],
  ['/me/notifications', 'Persönliche Mitteilungen'],
  ['/settings/notifications', 'Benachrichtigungskanäle'],
  ['/settings/roles', 'Rollen und Berechtigungen'],
  ['/settings/authentication', 'Authentifizierung'],
  ['/settings/api-keys', 'API-Schlüssel'],
  ['/me/api-keys', 'API-Schlüssel'],
]);

export function settingsPageLabel(language: string | undefined, path: string) {
  return language && /^de(?:-|$)/i.test(language)
    ? labels.get(path)
    : undefined;
}

export const SETTINGS_CATEGORY_DE: Readonly<Record<string, string>> = {
  settingsBusiness: 'Geschäftskonfiguration',
  'systemSettings.settingsBusiness': 'Geschäftskonfiguration',
  'systemSettings.account': 'Konten & Berechtigungen',
  'systemSettings.automation': 'Workflows & Automatisierung',
  'systemSettings.messages': 'Kommunikation',
  'systemSettings.communication': 'Kommunikation',
  'systemSettings.communications': 'Kommunikation',
  'systemSettings.ai': 'KI',
  'systemSettings.data': 'Daten',
  'systemSettings.system': 'System',
  'systemSettings.other': 'Weitere Einstellungen',
  'personalSettings.account': 'Persönliches Konto',
  'personalSettings.integrations': 'Integrationen',
};

export function moduleNavigationLabels(language: string) {
  if (/^de(?:-|$)/i.test(language))
    return {
      home: 'Zur Anwendung',
      settings: 'Einstellungen',
      related: 'Verwandte Einstellungen',
    };
  if (/^zh(?:-|$)/i.test(language))
    return { home: '返回应用', settings: '设置', related: '相关设置' };
  return {
    home: 'Back to application',
    settings: 'Settings',
    related: 'Related settings',
  };
}
