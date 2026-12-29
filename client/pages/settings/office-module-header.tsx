import { useLayoutEffect, useRef } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import {
  settingsPageLabel,
  moduleNavigationLabels,
} from '../../locales/settings/page-labels.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import {
  buildSettingsNavigation,
  buildPersonalSettingsNavigation,
} from '../../routing/route-navigation.js';
import { officeAreas } from './office-areas.js';

export function OfficeModuleHeader() {
  const { pathname } = useLocation();
  const { t, i18n } = useTranslation();
  const labels = moduleNavigationLabels(i18n.language);
  const routes = useRouteTree();
  const { denied } = useRouteAccess();
  const catalog = officeAreas([
    ...buildSettingsNavigation(routes, denied),
    ...buildPersonalSettingsNavigation(routes, denied),
  ]);
  // Detail routes can share prefixes. Select the most specific authorized
  // parent and reveal it without moving the surrounding page or its focus.
  const current = catalog
    .flat()
    .filter(
      ({ route }) =>
        pathname === route.path || pathname.startsWith(route.path + '/'),
    )
    .sort((a, b) => b.route.path.length - a.route.path.length)[0];
  const index = current
    ? catalog.findIndex((group) => group.includes(current))
    : -1;
  const items = catalog[index] ?? [];
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const strip = nav.current;
    const link = strip?.querySelector<HTMLElement>('[aria-current]');
    if (!strip || !link) return;
    const reveal = () => {
      const bounds = strip.getBoundingClientRect();
      const active = strip.querySelector<HTMLElement>('a:focus') ?? link;
      const item = active.getBoundingClientRect();
      if (item.left < bounds.left)
        strip.scrollLeft += item.left - bounds.left - 3;
      else if (item.right > bounds.right)
        strip.scrollLeft += item.right - bounds.right + 3;
    };
    reveal();
    strip.addEventListener('focusin', reveal);
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(reveal);
    observer?.observe(strip);
    observer?.observe(link);
    return () => {
      strip.removeEventListener('focusin', reveal);
      observer?.disconnect();
    };
  }, [pathname, current?.route.path, i18n.language, items.length]);
  return (
    <>
      <div className='r-trail'>
        <Link to='/' aria-label={labels.home}>
          <svg width='30' height='30' viewBox='0 0 32 32'>
            <rect x='1' y='1' width='30' height='30' rx='9' fill='#aa4822' />
            <path d='m7 22 8-15h4l-8 15zm8 0 5-10 5 10z' fill='#f9d59b' />
          </svg>
          <span>AI OFFICE</span>
        </Link>
        <Link to='/settings' aria-label={labels.settings}>
          <ArrowLeft size={16} />
          <span>{labels.settings}</span>
        </Link>
        {index >= 0 && (
          <>
            <ChevronRight size={16} />
            <Link to={'/settings?area=' + index}>
              {t('settings.home.area' + index)}
            </Link>
          </>
        )}
      </div>
      <nav
        className='r-related'
        ref={nav}
        data-pair={items.length === 2 ? '' : undefined}
        aria-label={labels.related}
      >
        {items.map(({ route }) => {
          const k = route.navigation?.title ?? route.name;
          return (
            <Link
              key={route.path}
              to={route.path}
              aria-current={
                current?.route.path === route.path
                  ? pathname === route.path
                    ? 'page'
                    : 'location'
                  : undefined
              }
            >
              {settingsPageLabel(i18n.language, route.path) ??
                t(k, { ns: route.packageName, defaultValue: k })}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
