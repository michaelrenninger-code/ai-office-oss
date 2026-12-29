import { withSettingsShell } from '../../client/routing/settings-shell.js';
import { readFileSync } from 'node:fs';
import { resolveAppRuntime } from '@nocobase/app-client/runtime';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { it, expect } from 'vitest';
import { matchRouteTree } from '../../client/routing/route-navigation.js';
import { businessRecordReturn } from '../../client/components/crm/business-record-return.js';
import { RECORD_ENTITIES } from '../../client/components/crm/record-route.js';
import appRuntime from '../../client/runtime.js';
const document = (name: string) =>
  readFileSync('docs/ai-office/' + name, 'utf8');
function pages(
  routes: readonly AppClientRegisteredRoute[],
): AppClientRegisteredRoute[] {
  return routes.flatMap((route) => [
    ...(route.componentLoader ? [route] : []),
    ...pages(route.children ?? []),
  ]);
}
it('maps the actual application and plugin loaders to K12 evidence', async () => {
  const runtime = await resolveAppRuntime(appRuntime);
  const registered = pages(runtime.routes);
  const references = document('PLAN27-UI-SHELL.md')
    .split('## Runtime inventory')[1]
    .split('\n')
    .filter((line) => line.startsWith('| `/'))
    .map((line) =>
      line
        .split('|')
        .slice(1, 4)
        .map((cell) => cell.trim().replaceAll('`', '')),
    );
  const catalog = JSON.parse(document('CODING06.json')).uiReview as {
    views: { id: string; roots: string[]; routes?: string[] }[];
  };
  const paths = registered.map((page) => page.path).sort();
  expect(catalog.views.flatMap((v) => v.routes ?? []).sort()).toEqual(paths);
  expect(new Set(paths).size).toBe(paths.length);
  expect(references.map(([path, pkg]) => pkg + ' ' + path).sort()).toEqual(
    registered
      .map(
        (page) =>
          page.packageName.replace(/^@nocobase\/app-plugin-/u, '') +
          ' ' +
          page.path,
      )
      .sort(),
  );
  const shell = withSettingsShell(runtime.routes);
  const original = { entity: 'tasks', id: '42' };
  const hosts = [
    '/',
    '/inbox',
    '/mail',
    '/agent-chat',
    '/agent-chat/8',
    '/whatsapp',
    '/whatsapp/9',
    ...RECORD_ENTITIES.flatMap((entity) => [
      '/' + entity,
      '/' + entity + '/7',
      '/' + entity + '/7/history',
    ]),
  ];
  for (const pathname of hosts) {
    const origin = {
      pathname,
      search: '?filter=mine&open=tasks%2F42',
      hash: '#activity',
    };
    const back = businessRecordReturn(
      original,
      { businessRecordOrigin: origin },
      shell,
      { denied: new Set(), loading: false },
    );
    expect(back?.to).toEqual(origin);
  }
  const widths = new Map<string, string[]>();
  for (const row of document('PLAN27-UI-VIEWS.csv')
    .trim()
    .split('\n')
    .slice(1)) {
    const [role, path, width, destination] = row.split(',');
    for (const url of [path, destination]) {
      const active = matchRouteTree(shell, url.split(/[?#]/u)[0])?.at(
        -1,
      )?.route;
      expect({ role, url, matched: Boolean(active?.componentLoader) }).toEqual({
        role,
        url,
        matched: true,
      });
    }
    const key = role + ' ' + path;
    if (!widths.has(key)) widths.set(key, []);
    widths.get(key)!.push(width);
  }
  expect(widths.size).toBeGreaterThanOrEqual(81);
  for (const [key, sizes] of widths)
    expect([key, ...[...sizes].sort()]).toEqual([key, '1280', '320']);
});
