import type { RouteNavigationItem } from '../../routing/route-navigation.js';

// These are presentation groups. Authorization remains with the registered routes.
const areas = [
  ['schedules'],
  ['models', 'skills', 'usage', 'agentPreferences'],
  ['mailSettings', 'mailAccounts', 'apiKeysPersonal'],
  ['accountSecurity', 'personalAppearance'],
  ['notificationSettings', 'notificationPreferences'],
  ['settingsUsers', 'settingsRoles'],
  ['crm-settings', 'databaseExplorer'],
  ['settings-approval-flow'],
  ['authenticationSettings', 'apiKeysSystem', 'fileStorage', 'plugins'],
];

export function officeAreas(navigation: readonly RouteNavigationItem[]) {
  const entries = navigation.flatMap((category) => category.children);
  const groups = areas.map((names) =>
    entries.filter((item) => names.includes(item.route.name)),
  );
  // Preserve new plugin routes, including ones installed after this build.
  const known = new Set(areas.flat());
  groups.push(entries.filter((item) => !known.has(item.route.name)));
  return groups;
}
