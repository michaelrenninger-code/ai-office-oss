import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';

// Route metadata supports one check. These pages also consume CRM APIs
// guarded by a separate business capability. Keep both grants mandatory.
const general = new Set([
  'crm-settings',
  'crm-settings-moved',
  'settings-approval-flow',
]);
const manage = {
  resource: { type: 'crm', id: 'settings' },
  action: 'manage',
} as const;

export function settingsCapability(route: AppClientRegisteredRoute) {
  return route.name === 'office-flows' ||
    (route.surface === 'systemSettings' && general.has(route.name))
    ? manage
    : undefined;
}
