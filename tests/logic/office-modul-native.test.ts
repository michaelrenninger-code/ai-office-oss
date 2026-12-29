import { expect, it } from 'vitest';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { routeKey } from '../../client/routing/route-navigation.js';
import { nativeConnections } from '../../client/pages/settings/office-modul-native.js';

it('offers only registered, independently allowed native connection pages', () => {
  const routes: AppClientRegisteredRoute[] = [
    {
      path: '/mail/accounts',
      name: 'crm-mail-accounts',
      id: 'mail',
      packageName: 'crm',
      auth: 'required',
      source: 'application',
      authz: 'unrestricted',
      componentLoader: async () => ({ default: () => null }),
    },
    {
      path: '/whatsapp/connection',
      name: 'crm-whatsapp-connection',
      id: 'whatsapp',
      packageName: 'crm',
      auth: 'required',
      source: 'application',
      authz: 'unrestricted',
      componentLoader: async () => ({ default: () => null }),
    },
  ];
  expect(nativeConnections(routes, new Set()).map((link) => link.path)).toEqual(
    ['/mail/accounts', '/whatsapp/connection'],
  );
  expect(
    nativeConnections(routes, new Set([routeKey(routes[1])])).map(
      (link) => link.path,
    ),
  ).toEqual(['/mail/accounts']);
  expect(
    nativeConnections([routes[1]], new Set([routeKey(routes[1])])),
  ).toEqual([]);
  expect(
    nativeConnections([{ ...routes[0], name: 'unrelated' }], new Set()),
  ).toEqual([]);
});
