import { OfficeControl } from './office-control.js';
import { Navigate } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useMemo, type ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import { Loading } from '#components/loading';
import { OfficeDesk, type OfficeHomeEntry } from './office-desk.js';
import { officeSettingsEntry } from '../../locales/office-settings-entry.js';
import { settingsPageLabel } from '../../locales/settings/page-labels.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import {
  buildSettingsNavigation,
  buildPersonalSettingsNavigation,
  matchRouteTree,
  routeKey,
} from '../../routing/route-navigation.js';
import { officeAreas } from './office-areas.js';
import { nativeConnections } from './office-modul-native.js';

import './office-areas.css';

export default function SettingsHomePage(): ReactElement {
  return <OfficeHome workspace={false} />;
}

export function OfficeHome({
  workspace,
}: {
  workspace: boolean;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const routes = useRouteTree();
  const { denied, loading } = useRouteAccess();
  const [params] = useSearchParams();

  const catalog = useMemo(
    () =>
      officeAreas([
        ...buildSettingsNavigation(routes, denied),
        ...buildPersonalSettingsNavigation(routes, denied),
      ]),
    [routes, denied],
  );
  if (loading) return <Loading />;
  const allowed = !!catalog[6]?.some(
    ({ route }) => route.name === 'crm-settings',
  );
  const entry = officeSettingsEntry(i18n.language);
  const canOpen = (path: string, name: string) => {
    const matches = matchRouteTree(routes, path);
    return (
      matches?.at(-1)?.route.name === name &&
      matches.every(({ route }) => !denied.has(routeKey(route)))
    );
  };
  const showFlows =
    !workspace && allowed && canOpen('/ablaeufe', 'office-flows');
  const homeEntries: OfficeHomeEntry[] = [];
  if (!workspace) {
    if (canOpen('/arbeitsprofile', 'profile-preview'))
      homeEntries.push({
        kind: 'profiles',
        description: entry.profiles,
        label: t('navigation.profilePreview'),
        path: '/arbeitsprofile',
      });
    if (showFlows)
      homeEntries.push({
        kind: 'flows',
        description: entry.flows,
        label: t('navigation.officeFlows'),
        path: '/ablaeufe',
      });
    if (allowed)
      homeEntries.push({
        kind: 'control',
        description: entry.control,
        label: entry.effective,
        path: '?view=control',
      });
  }

  if (!workspace && params.get('runde') === 'winter' && allowed)
    return <Navigate replace to='/kaltakquise' />;
  const groups = catalog.flatMap((entries, index) => {
    const connections = index === 2 ? nativeConnections(routes, denied) : [];
    if (!entries.length && !connections.length) return [];
    const title = t('settings.home.area' + index);
    const links = entries.map(({ route }) => {
      const key = route.navigation?.title ?? route.name;
      const label =
        settingsPageLabel(i18n.language, route.path) ??
        t(key, { ns: route.packageName, defaultValue: key });
      return { path: route.path, label };
    });

    for (const { path, label } of connections)
      if (!links.some((link) => link.path === path))
        links.push({ path, label: t(label) });
    const homeTitle = !workspace
      ? index === 6 && allowed
        ? entry.data
        : index === 0 && showFlows
          ? entry.schedules
          : undefined
      : undefined;
    return [{ index, title, links, homeTitle }];
  });
  if (workspace && !allowed) return <Navigate replace to='/arbeitsprofile' />;
  if (!workspace && params.get('view') === 'control' && allowed)
    return <OfficeControl />;
  return (
    <OfficeDesk
      groups={groups}
      homeEntries={homeEntries}
      workspace={workspace}
      area={workspace ? '0' : params.get('area')}
      allowed={allowed}
    />
  );
}
