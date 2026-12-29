import type { Application } from '@nocobase/app-server/application';
import type { AppRouteContribution } from '@nocobase/app-server/router';
import { officeSurfaceRoutes } from './office-surface.js';
import { crmRoutes } from './crm.js';
import { whatsappWebhookRoutes } from './whatsapp.js';

const routes: readonly AppRouteContribution<Application>[] = [
  officeSurfaceRoutes,
  crmRoutes,
  whatsappWebhookRoutes,
];

export default routes;
