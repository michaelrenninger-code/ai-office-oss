import { describeAudit } from '@nocobase/audit';
import { isServiceAccount } from '@nocobase/app-plugin-authentication';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import type { Hono, MiddlewareHandler } from 'hono';
import { crmToken } from '../providers/crm/index.js';
import {
  runOfficeCalendarReservation,
  type CalendarReservationTarget,
} from '../providers/crm/office-calendar-reservation.js';
import {
  calendarReservationCommand,
  calendarReservationResult,
  officeCalendarReservationPath,
} from '../providers/crm/office-calendar-reservation-contract.js';
import { inspectOfficeCalendarTarget } from '../providers/crm/office-calendar-target.js';
import {
  calendarTargetCommand,
  calendarTargetResult,
  officeCalendarTargetPath,
} from '../providers/crm/office-calendar-target-contract.js';
import { CrmError } from '../providers/crm/schema.js';
import {
  personalSession,
  verifyPersonalSession,
  type CrmEnv,
} from './context.js';

// Mount on the CRM router after its scoped systemSettings guard.
export function registerCalendarTargetRoutes(
  app: Application,
  router: Hono<CrmEnv>,
  calendarTarget?: CalendarReservationTarget,
) {
  const service = app.container.resolve(crmToken);
  const requireBrowser: MiddlewareHandler<CrmEnv> = async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    const auth = c.get('auth');
    if (!c.get('actor') || !auth) throw new CrmError('unauthorized', 401);
    if (isDemoMode(app.container) || isServiceAccount(auth.user))
      throw new CrmError('forbidden', 403);
    await next();
  };
  router.post(
    officeCalendarTargetPath,
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      operationId: 'inspectPersonalOfficeCalendarTarget',
      summary:
        'Check the signed-in person’s CRM task points for one saved calendar trial',
      responses: {
        '200': dataResponse(calendarTargetResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    requireBrowser,
    personalSession(app),
    apiValidator('json', calendarTargetCommand),
    async (c) => {
      const data = await inspectOfficeCalendarTarget(
        service,
        c.get('actor'),
        c.req.valid('json'),
      );
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );

  router.post(
    officeCalendarReservationPath,
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      operationId: 'runPersonalOfficeCalendarReservation',
      summary:
        'Check, reserve or read back one saved trial interval on the configured calendar',
      responses: {
        '200': dataResponse(calendarReservationResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    requireBrowser,
    personalSession(app),
    apiValidator('json', calendarReservationCommand),
    async (c) => {
      const data = await runOfficeCalendarReservation(
        service,
        c.get('actor'),
        c.req.valid('json'),
        () => verifyPersonalSession(app, c),
        calendarTarget,
      );
      return c.json({ data });
    },
  );
}
