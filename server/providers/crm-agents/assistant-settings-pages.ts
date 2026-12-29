import type { AuthorizationRequirement } from '@nocobase/app-plugin-authorization/client';

// A source is written by the native conversation service after admission. Each
// source stands for a fixed settings permission, never one named by the browser.
export interface SettingsAssistantPage {
  readonly source: string;
  readonly paths: readonly string[];
  readonly checks: readonly AuthorizationRequirement[];
}

const settings = (id: string, action = 'read'): AuthorizationRequirement => ({
  resource: { type: 'settings', id },
  action,
});
const user = (action: string): AuthorizationRequirement => ({
  resource: { type: 'user', id: '*' },
  action,
});
const page = (id: string): AuthorizationRequirement => ({
  resource: { type: 'page', id },
  action: 'access',
});
const entry = (
  key: string,
  paths: readonly string[],
  ...checks: AuthorizationRequirement[]
): SettingsAssistantPage => ({ source: `crm-settings-${key}`, paths, checks });

export const SETTINGS_ASSISTANT_PAGES: readonly SettingsAssistantPage[] = [
  entry(
    'general',
    ['/settings/general', '/settings/crm', '/settings/approval-flow'],
    settings('crm', 'manage'),
    { resource: { type: 'crm', id: 'settings' }, action: 'manage' },
  ),
  entry(
    'users',
    [
      '/settings/users',
      '/settings/users/:userId',
      '/settings/users/:userId/edit',
    ],
    user('read'),
  ),
  entry(
    'user-create',
    ['/settings/users/create'],
    user('read'),
    user('create'),
  ),
  entry(
    'roles',
    ['/settings/roles', '/settings/roles/:key/edit'],
    settings('authorization.permission-sets'),
  ),
  entry(
    'role-create',
    ['/settings/roles/create'],
    settings('authorization.permission-sets'),
    settings('authorization.permission-sets', 'create'),
  ),
  entry(
    'default-access',
    ['/settings/default-access', '/settings/default-access/:key/edit'],
    settings('authorization.default-access'),
  ),
  entry(
    'access-create',
    ['/settings/default-access/create'],
    settings('authorization.default-access'),
    settings('authorization.default-access', 'create'),
  ),
  entry(
    'sharing',
    ['/settings/sharing-rules'],
    settings('authorization.sharing-rules'),
  ),
  entry(
    'restrictions',
    ['/settings/restriction-rules'],
    settings('authorization.restriction-rules'),
  ),
  entry('permission-check', ['/settings/permission-check'], 'unrestricted'),
  entry(
    'authentication',
    [
      '/settings/authentication',
      '/settings/authentication/sso',
      '/settings/authentication/two-factor',
      '/settings/authentication/passkey',
    ],
    settings('authentication.settings'),
  ),
  entry(
    'api-keys',
    [
      '/settings/api-keys',
      '/settings/api-keys/:identityId',
      '/settings/api-keys/members',
      '/settings/api-keys/rules',
    ],
    settings('apiKeys'),
  ),
  entry(
    'api-key-create',
    ['/settings/api-keys/create'],
    settings('apiKeys'),
    settings('apiKeys', 'manage'),
  ),
  entry(
    'skills',
    ['/settings/skills', '/settings/skills/new', '/settings/skills/:skillId'],
    settings('agents.skills'),
  ),
  entry('models', ['/settings/models'], settings('agents.services')),
  entry('usage', ['/settings/usage'], settings('agents.prices')),
  entry(
    'schedules',
    ['/settings/automation/schedules'],
    settings('scheduler.schedules'),
  ),
  entry('storage', ['/settings/file-storage'], page('file-storage')),
  entry('database', ['/settings/database-explorer'], page('database-explorer')),
  entry('notifications', ['/settings/notifications'], settings('notification')),
  entry('mail', ['/settings/mail'], settings('mail.admin')),
  entry('plugins', ['/settings/plugins'], settings('foundation.plugins')),
  entry(
    'demo-data',
    ['/settings/demo-data'],
    settings('demoMode.data', 'read'),
  ),
  entry('personal-mail', ['/me/mail'], page('mail.workspace')),
  entry('personal', [
    '/me/preferences',
    '/me/agent',
    '/me/security',
    '/me/notifications',
    '/me/api-keys',
    '/me/api-keys/create',
    '/me/api-keys/:keyId',
  ]),
];

export function settingsAssistantPage(path: string) {
  return SETTINGS_ASSISTANT_PAGES.find(({ paths }) => paths.includes(path));
}

export function settingsAssistantSource(source: unknown) {
  return typeof source === 'string'
    ? SETTINGS_ASSISTANT_PAGES.find((scope) => scope.source === source)
    : undefined;
}
