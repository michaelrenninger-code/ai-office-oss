import { useTranslation } from '@nocobase/i18n/client';
import { useId, useState, type ReactNode } from 'react';
import { useHref } from 'react-router';
import { useLiveSessionUserId, useMetadata } from '#components/crm/api';
import { SidebarGroupLabel } from '#components/ui/sidebar';
import { developmentText } from '../../locales/office-development.js';
import {
  routeKey,
  type RouteNavigationItem,
} from '../../routing/route-navigation.js';
import { NavigationMenu, type NavigationBadges } from './navigation-menu.js';

import { officeSections } from './office-sections.js';

function stored(key: string) {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
function save(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* The session choice stays usable when storage is disabled. */
  }
}

type Props = {
  items: readonly RouteNavigationItem[];
  label: string;
  selectedKey: string | undefined;
  badges?: NavigationBadges;
  after?: Readonly<Record<string, ReactNode>>;
};
export function OfficeNavigation(props: Props) {
  const user = useLiveSessionUserId();
  return <PersonalMenu {...props} key={user} user={user} />;
}
function PersonalMenu({
  user,
  items,
  label,
  selectedKey,
  badges,
  after,
}: Props & { user?: string }) {
  const { i18n } = useTranslation();
  const pinId = useId();
  const t = developmentText(i18n.language);
  const storage = 'ai-office:' + useHref('/') + ':' + user;
  const [pins, setPins] = useState<string[]>(() =>
    user
      ? stored(storage + ':pins')
          .split(',')
          .filter(Boolean)
      : [],
  );
  // The acquisition page needs its own route grant and the CRM feature gate.
  const metadata = useMetadata(
    items.some((item) => item.route.name === 'crm-sales-round'),
  );
  const groups = officeSections(
    items.filter(
      (item) =>
        item.route.name !== 'crm-sales-round' ||
        (!metadata.isError &&
          (metadata.data?.acquisitionAccess || metadata.data?.settingsAccess)),
    ),
    pins,
  );
  const active = groups
    .flatMap((g) => g.items)
    .find((item) => routeKey(item.route) === selectedKey);
  const name = active?.route.name;
  const pinned = !!name && pins.includes(name);
  // The granted page owns the pin action. Moving between groups re-mounts
  // its row, so restore focus at the action's new position after toggling.
  const pin =
    user && name && selectedKey
      ? {
          id: pinId,
          itemKey: selectedKey,
          label: t(pinned ? 'unpin' : 'pin'),
          pinned,
          toggle: () => {
            const next = pinned
              ? pins.filter((p) => p !== name)
              : [...pins, name];
            setPins(next);
            save(storage + ':pins', next.join(','));
            requestAnimationFrame(() =>
              document.getElementById(pinId)?.focus(),
            );
          },
        }
      : undefined;
  return (
    <nav aria-label={label} className='min-w-0 pb-1'>
      {groups.map((group) => (
        <div key={group.key}>
          <SidebarGroupLabel className='h-6 px-3'>
            {t(group.key)}
          </SidebarGroupLabel>
          <NavigationMenu
            items={group.items}
            label={t(group.key)}
            selectedKey={selectedKey}
            badges={badges}
            after={after}
            activePin={pin}
            landmark={false}
            sections
          />
        </div>
      ))}
    </nav>
  );
}
