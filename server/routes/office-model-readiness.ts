import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
  invalidApiInputError,
} from '@nocobase/app-server/router';
import { describeAudit } from '@nocobase/audit';
import type { Hono, MiddlewareHandler } from 'hono';
import { crmActor, requireCapability } from '../providers/crm/authorization.js';
import { crmToken } from '../providers/crm/index.js';
import { manualProposalRequest } from '../providers/crm/office-manual-proposal.js';
import {
  inspectOfficeModelReadiness,
  officeModelReadiness,
} from '../providers/crm/office-model-readiness.js';
import { CrmError } from '../providers/crm/schema.js';
import { type CrmEnv, crmGuard, verifyPersonalSession } from './context.js';

// Mount before the broad CRM mounts. Only this route sees the review
// command, and neither request nor response is recorded by API auditing.
export function registerOfficeModelReadinessRoutes(
  app: Application,
  router: Hono<CrmEnv>,
): void {
  const db = app.container.resolve(crmToken).database;
  const authorization = app.container.resolve(authorizationToken);

  const noStore: MiddlewareHandler<CrmEnv> = async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };

  router.post(
    '/systemSettings/officeModelReadiness',
    describeRoute({
      tags: ['Settings'],
      operationId: 'inspectPersonalOfficeModelReadiness',
      summary:
        'Inspect the existing personal manual text proposal without a model call or reservation',
      security: [{ cookieAuth: [] }],
      responses: {
        '200': dataResponse(officeModelReadiness),
        ...apiErrorResponses,
      },
    }),
    describeAudit(false),
    noStore,
    ...crmGuard(app),
    async (c, next) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await verifyPersonalSession(app, c);
      await requireCapability(c.get('actor'), 'manage', 'settings');
      // Keep framework validation and the OpenAPI contract. Reject malformed
      // private input here so validation errors cannot echo its property names.
      const input: unknown = await c.req.json().catch(() => undefined);
      if (!manualProposalRequest.safeParse(input).success)
        throw invalidApiInputError([]);
      await next();
    },
    apiValidator('json', manualProposalRequest),
    async (c) => {
      const currentActor = async () => {
        if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
        const actor = crmActor(
          authorization,
          await verifyPersonalSession(app, c),
        );
        await requireCapability(actor, 'manage', 'settings');
        return actor;
      };
      const data = await inspectOfficeModelReadiness(
        db,
        app.container.has(agentsToken)
          ? app.container.resolve(agentsToken)
          : undefined,
        currentActor,
        c.req.valid('json'),
        c.req.raw.signal,
      );
      await currentActor();
      return c.json({ data: officeModelReadiness.parse(data) });
    },
  );
}
