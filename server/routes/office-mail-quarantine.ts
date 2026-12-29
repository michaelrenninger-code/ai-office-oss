import { describeAudit } from '@nocobase/audit';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import type { Hono } from 'hono';
import { crmActor } from '../providers/crm/authorization.js';
import { grantSnapshot } from '../providers/crm/grant-snapshot.js';
import { controlMailQuarantine } from '../providers/crm/mail-quarantine.js';
import {
  mailQuarantineRequest,
  mailQuarantineResponse,
} from '../providers/crm/mail-quarantine-contract.js';
import { CrmError } from '../providers/crm/schema.js';
import { crmGuard, verifyPersonalSession, type CrmEnv } from './context.js';
import { CRM_ERROR_DOMAIN, crmApiError } from './errors.js';

export function registerMailQuarantineRoutes(
  app: Application,
  router: Hono<CrmEnv>,
) {
  router.post(
    '/officeMail/quarantine',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Office mail'],
      operationId: 'controlOfficeMailQuarantine',
      summary:
        'Preview, move, restore, or reconcile one personally selected mail message',
      responses: {
        '200': dataResponse(mailQuarantineResponse),
        ...apiErrorResponses,
      },
    }),
    describeAudit(false),
    async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    },
    ...crmGuard(app),
    apiValidator('json', mailQuarantineRequest),
    async (c) => {
      try {
        if (isDemoMode(app.container) || !app.container.has(mailServiceToken))
          throw new CrmError('forbidden', 403);
        const actor = await verifyPersonalSession(app, c);
        const session = c.get('auth')?.session?.id;
        if (!session) throw new CrmError('forbidden', 403);
        const authz = app.container.resolve(authorizationToken);
        const verifySession = async () => {
          await verifyPersonalSession(app, c);
          if (!(await crmActor(authz, actor).scope.can(MAIL_ACCESS.workspace)))
            throw new CrmError('forbidden', 403);
        };
        await verifySession();
        const db = app.container.resolve(databaseManagerToken);
        const authority = await grantSnapshot(db.query(), actor.id);
        const data = await controlMailQuarantine(
          {
            db,
            mail: app.container.resolve(mailServiceToken),
            context: { actorId: actor.id, signal: c.req.raw.signal },
            session,
            authority,
            verifySession,
            verify: async (query) => {
              if ((await grantSnapshot(query, actor.id)) !== authority)
                throw new CrmError('forbidden', 403);
            },
          },
          c.req.valid('json'),
        );
        return c.json({ data: mailQuarantineResponse.parse(data) });
      } catch (error) {
        if (error instanceof CrmError)
          throw crmApiError(new CrmError(error.code, error.status));
        throw new ApiError({
          domain: CRM_ERROR_DOMAIN,
          status: 'INTERNAL',
          reason: 'MAIL_QUARANTINE_FAILED',
          message: 'Could not verify the mail quarantine operation.',
        });
      }
    },
  );
}
