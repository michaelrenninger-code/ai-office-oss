import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import type { RouteAccess } from '../../routing/route-context.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { matchRouteTree } from '../../routing/route-navigation.js';
import { RECORD_ENTITIES } from './record-route.js';
import {
  linkedDrawerSelection,
  drawerPath,
  drawerTrail,
} from './mail-record-trail.js';
import { z } from 'zod';

// Match registered hosts, not arbitrary routes that happen to carry an open parameter.
const drawerHosts = new Set([
  '/',
  '/inbox',
  '/mail',
  '/agent-chat',
  '/agent-chat/:conversationId',
  '/whatsapp',
  '/whatsapp/:conversationId',
  ...RECORD_ENTITIES.flatMap((entity) => [
    '/' + entity,
    '/' + entity + '/:id',
    '/' + entity + '/:id/:tab',
  ]),
]);
export const businessAnchor = z.object({
  target: z.string().max(220),
  profileId: z.uuid(),
  tableId: z.uuid(),
  recordId: z.uuid(),
});
const locationState = z.object({
  businessRecordOrigin: z.object({
    pathname: z.string(),
    search: z.string(),
    hash: z.string(),
    anchor: z.unknown().optional(),
  }),
  mailRecordTrail: z.unknown().optional(),
});
export function businessRecordReturn(
  original: { entity: string; id: string },
  state: unknown,
  routes: readonly AppClientRegisteredRoute[],
  access: RouteAccess,
) {
  const target = original.entity + '/' + original.id;
  const fallback =
    '/' + original.entity + '/' + encodeURIComponent(original.id);
  const base = navigationDestination(fallback, routes, access);
  if (!base) return;
  const direct = { to: base, state: undefined };
  const source = locationState.safeParse(state).data;
  if (!source) return direct;
  const origin = source.businessRecordOrigin;
  const anchor = businessAnchor.safeParse(origin.anchor).data;
  const restore =
    anchor?.target === target ? { businessAnchor: anchor } : undefined;
  const destination = navigationDestination(
    { pathname: origin.pathname, search: origin.search, hash: origin.hash },
    routes,
    access,
  );
  if (!destination) return direct;
  const query = new URLSearchParams(origin.search);
  const opened = query.getAll('open');
  if (!opened.length) {
    return origin.pathname === fallback ||
      origin.pathname.startsWith(fallback + '/')
      ? { to: destination, state: restore }
      : direct;
  }
  if (opened.length !== 1 || opened[0] !== target) return direct;
  const host = matchRouteTree(routes, origin.pathname)?.at(-1)?.route.path;
  if (!host || !drawerHosts.has(host)) return direct;
  if (host !== '/mail') return { to: destination, state: restore };
  const entry = linkedDrawerSelection(query, target);
  if (!entry || !navigationDestination(drawerPath(entry), routes, access))
    return direct;
  const trail = drawerTrail.safeParse(source.mailRecordTrail).data;
  return {
    to: destination,
    state:
      trail?.target === target
        ? { ...restore, mailRecordTrail: trail }
        : restore,
  };
}
