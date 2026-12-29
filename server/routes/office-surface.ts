import type { Application } from '@nocobase/app-server/application';
import {
  dataResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { describeAudit } from '@nocobase/audit';
import { Hono } from 'hono';
import { z } from 'zod';
import { agentReadOptOut } from './context.js';

declare module 'hono' {
  interface ContextVariableMap {
    officeDesktopVerified?: boolean;
  }
}
const surface = z.object({ surface: z.enum(['chat', 'desktop']) });

// Public before login. Only the HTTP boundary sets this request-local flag.
// It is not a permission and must never be accepted from the client.
export const officeSurfaceRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes(() => {
    const router = new Hono();
    router.get(
      '/officeSurface',
      describeRoute({
        operationId: 'getOfficeSurface',
        tags: ['Office'],
        summary: 'Select the client for this request without granting access',
        security: [],
        ...agentReadOptOut(
          'Client bootstrap only. This flag grants no access.',
        ),
        responses: { '200': dataResponse(surface) },
      }),
      describeAudit(false),
      (c) =>
        c.json({
          data: {
            surface:
              c.get('officeDesktopVerified') === true ? 'desktop' : 'chat',
          },
        }),
    );
    router.post(
      '/officeSurface',
      describeRoute({
        operationId: 'verifyOfficeBrowser',
        tags: ['Office'],
        summary: 'Confirm a pre-enrolled workstation before login',
        security: [],
        ...agentReadOptOut('Browser proof only. No account permissions.'),
        responses: { '200': dataResponse(surface) },
      }),
      describeAudit(false),
      (c) =>
        c.json({
          data: {
            surface:
              c.get('officeDesktopVerified') === true ? 'desktop' : 'chat',
          },
        }),
    );
    return router;
  });
