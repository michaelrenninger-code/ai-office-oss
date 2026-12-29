import { RouteTreeProvider } from '../../client/routing/route-context.js';
import {
  SidebarProvider,
  Sidebar,
  SidebarTrigger,
  SidebarContent,
} from '#components/ui/sidebar';
import { OfficeNavigation } from '../../client/layouts/components/office-navigation.js';
import {
  AppSidebar,
  AppSidebarProvider,
  AppSidebarToggle,
} from '../../client/layouts/components/app-sidebar.js';
import { AppSidebarFooter } from '../../client/layouts/components/sidebar-footer.js';
import {
  createAppSidebarPreferenceStore,
  SidebarPreferenceProvider,
} from '../../client/layouts/use-sidebar-preference.js';
import {
  selectedNavigationId,
  useRouteNavigation,
} from '../../client/routing/route-navigation.js';
import { RouteLeaveBoundary } from '../../client/routing/route-leave-boundary.js';
import { renderRouteTree } from '../../client/routing/route-tree.js';
import { Routes, useLocation } from 'react-router';
const preference = createAppSidebarPreferenceStore();

export function Shell({ routes, profileNavigation = false }) {
  const { pathname } = useLocation();
  const { items, loading, denied } = useRouteNavigation(routes);
  const menu = (
    <OfficeNavigation
      items={items.filter((item) => item.route.name !== 'settingsHome')}
      label='Office menu'
      selectedKey={selectedNavigationId(routes, pathname, denied)}
    />
  );
  if (profileNavigation)
    return (
      <SidebarPreferenceProvider value={preference}>
        <RouteLeaveBoundary hidden={loading}>
          <AppSidebarProvider>
            <AppSidebar label='Office menu' footer={<AppSidebarFooter />}>
              {menu}
            </AppSidebar>
            <div className='flex min-w-0 flex-1 flex-col'>
              <AppSidebarToggle />
              <RouteTreeProvider routes={routes} access={{ loading, denied }}>
                <Routes>{renderRouteTree(routes)}</Routes>
              </RouteTreeProvider>
            </div>
          </AppSidebarProvider>
        </RouteLeaveBoundary>
      </SidebarPreferenceProvider>
    );
  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarContent>{menu}</SidebarContent>
      </Sidebar>
      <div className='flex h-dvh min-w-0 flex-1 flex-col'>
        <SidebarTrigger />
        <div className='min-h-0 flex-1 overflow-y-auto'>
          <RouteLeaveBoundary hidden={loading}>
            <Routes>{renderRouteTree(routes)}</Routes>
          </RouteLeaveBoundary>
        </div>
      </div>
    </SidebarProvider>
  );
}
