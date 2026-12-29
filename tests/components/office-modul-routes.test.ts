import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import { expect, it } from 'vitest';
import appRuntime from '../../client/runtime.js';
import {
  buildSettingsNavigation,
  buildPersonalSettingsNavigation,
  routeKey,
} from '../../client/routing/route-navigation.js';
import { officeAreas } from '../../client/pages/settings/office-areas.js';
import { nativeConnections } from '../../client/pages/settings/office-modul-native.js';
import { matchModules } from '../../client/pages/settings/office-editor-settings.js';
import { permissionWorkspaceSelection } from '../../client/pages/settings/permission-workspace.js';

it('resolves registered personal and system modules, enforces individual page revocation and preserves the other modules', async () => {
  const { routes } = await resolveAppRuntime(appRuntime);
  const build = (denied: Set<string>) =>
    officeAreas([
      ...buildSettingsNavigation(routes, denied),
      ...buildPersonalSettingsNavigation(routes, denied),
    ]);
  const all = build(new Set());

  const expected: Record<number, string[]> = {
    1: ['models', 'skills', 'usage'],
    2: ['mailAccounts', 'mailSettings'],
    3: ['accountSecurity'],
    5: ['settingsUsers', 'settingsRoles'],
    6: ['crm-settings'],
    8: ['authenticationSettings', 'apiKeysSystem'],
  };
  for (const [index, names] of Object.entries(expected)) {
    const group = all[Number(index)];
    for (const name of names) {
      const route = group.find((item) => item.route.name === name)?.route;
      expect(route?.name).toBe(name);
      expect(route!.auth).toBe('required');
      if (['mailAccounts', 'accountSecurity'].includes(name)) {
        expect(route!.path.startsWith('/me/')).toBe(true);
        if (name === 'mailAccounts') {
          expect(route!.authz).toEqual({
            resource: { type: 'page', id: 'mail.workspace' },
            action: 'access',
          });
        } else expect(route!.authz).toBe('skip');
      } else expect(route!.authz).not.toBe('skip');
      expect(typeof (await route!.componentLoader!()).default).toMatch(
        /function|object/,
      );
      const after = build(new Set([routeKey(route!)]));
      expect(after.flat().some((i) => i.route.name === name)).toBe(false);
      expect(
        after
          .flat()
          .some(
            (i) =>
              i.route.name ===
              (name === 'settingsUsers' ? 'settingsRoles' : 'settingsUsers'),
          ),
      ).toBe(true);
    }
  }
  const links = all.map((group) => ({
    links: group.map(({ route }) => ({ path: route.path, label: route.name })),
  }));
  expect(matchModules(links, 'settingsroles')).toEqual([
    { path: '/settings/roles', label: 'settingsRoles' },
  ]);
  expect(nativeConnections(routes, new Set()).map((link) => link.path)).toEqual(
    ['/mail/accounts', '/whatsapp/connection'],
  );
  expect(permissionWorkspaceSelection.business).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'crm.sales',
        actions: expect.arrayContaining(['approve', 'export']),
      }),
    ]),
  );
});
