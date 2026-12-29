import type { RouteNavigationItem } from '../../routing/route-navigation.js';

const sections = [
  ['today', 'home', 'assignment-preview', 'inbox'],
  ['communication', 'crm-mail', 'crm-whatsapp'],
  [
    'sales',
    'crm-sales-round',
    'crm-companies',
    'crm-contacts',
    'crm-leads',
    'crm-opportunities',
  ],
  ['organization', 'crm-tasks', 'crm-approvals'],
  ['reports', 'crm-reports'],
  ['help', 'crm-agents'],
] as const;
const containers = new Set([
  'crm-records',
  'crm-communication',
  'crm-agent-group',
]);

// Only rearrange entries already authorized by the router. Plugin groups retain
// their children and disclosure semantics, including newly installed entries.
export function officeSections(
  items: readonly RouteNavigationItem[],
  pins: string[],
) {
  const remaining = items.flatMap((item) =>
    containers.has(item.route.name) && !item.route.componentLoader
      ? item.children
      : [item],
  );
  const take = (names: readonly string[]) =>
    names.flatMap((name) => {
      const index = remaining.findIndex((item) => item.route.name === name);
      return index < 0 ? [] : remaining.splice(index, 1);
    });
  // The granted destinations remain routes, now reached via settings.
  // A pin from the old studio must not put them back into the work menu.
  take(['profile-preview', 'office-flows']);
  const pinned = take(pins);
  const groups = sections.map(([key, ...names]) => ({
    key,
    items: take(names),
  }));
  return [
    { key: 'pinned' as const, items: pinned },
    ...groups,
    { key: 'other' as const, items: remaining },
  ].filter((group) => group.items.length);
}
