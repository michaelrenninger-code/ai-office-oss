import type { AppClientRouteComponentLoader } from '@nocobase/app-client/plugins';

// Resolve the plugin's own lazy page without importing a private package path.
export const loadRoleEditor: AppClientRouteComponentLoader = async () => {
  const [{ default: authorization }, { withMemberFocus }] = await Promise.all([
    import('@nocobase/app-plugin-authorization/client/plugin'),
    import('./components/crm/role-member-focus.js'),
  ]);
  const loader = authorization()
    .routes.flatMap((group) => group.routes)
    .flatMap((root) => root.children ?? [])
    .flatMap((section) => section.children ?? [])
    .find((page) => page.name === 'settingsRoleEdit')?.componentLoader;
  if (!loader) throw new Error('Missing settingsRoleEdit loader');
  return { default: withMemberFocus((await loader()).default) };
};
