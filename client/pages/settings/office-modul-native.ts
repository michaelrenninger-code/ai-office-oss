import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { matchRouteTree, routeKey } from '../../routing/route-navigation.js';

const connections = [
  {
    path: '/mail/accounts',
    name: 'crm-mail-accounts',
    label: 'crm.navigation.mailbox',
  },
  {
    path: '/whatsapp/connection',
    name: 'crm-whatsapp-connection',
    label: 'crm.whatsappSettings.title',
  },
];

export function nativeConnections(
  routes: readonly AppClientRegisteredRoute[],
  denied: ReadonlySet<string>,
) {
  return connections.filter(({ path, name }) => {
    const trail = matchRouteTree(routes, path);
    const route = trail?.at(-1)?.route;
    return (
      route?.name === name &&
      route.auth === 'required' &&
      Boolean(route.componentLoader) &&
      trail?.every((entry) => !denied.has(routeKey(entry.route)))
    );
  });
}
