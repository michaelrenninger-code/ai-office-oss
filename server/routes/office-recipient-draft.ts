import { describeAudit } from '@nocobase/audit';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import type { Hono } from 'hono';
import { crmToken } from '../providers/crm/index.js';
import {
  officeRecipientDraft,
  recipientDraftRequest,
  recipientDraftResponse,
} from '../providers/crm/office-recipient-draft.js';
import { crmPlansToken } from '../providers/crm/plans/engine.js';
import { CrmError } from '../providers/crm/schema.js';
import {
  type CrmEnv,
  crmGuard,
  personalSession,
  verifyPersonalSession,
} from './context.js';
import { CRM_ERROR_DOMAIN } from './errors.js';

export function registerRecipientDraftRoutes(
  app: Application,
  router: Hono<CrmEnv>,
) {
  router.post(
    '/officeRecipients/workspace',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Office recipients'],
      operationId: 'prepareOfficeRecipientDrafts',
      summary:
        'Preview an authorized contact selection and confirm personal drafts',
      responses: {
        '200': dataResponse(recipientDraftResponse),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    },
    ...crmGuard(app),
    personalSession(app),
    apiValidator('json', recipientDraftRequest),
    async (c) => {
      try {
        if (isDemoMode(app.container) || !app.container.has(mailServiceToken))
          throw new CrmError('forbidden', 403);
        const verify = () => verifyPersonalSession(app, c);
        const actor = await verify();
        const data = await officeRecipientDraft(
          app.container.resolve(crmToken),
          app.container.resolve(crmPlansToken),
          app.container.resolve(mailServiceToken),
          actor,
          c.req.valid('json'),
          verify,
        );
        await verify();
        return c.json({ data: recipientDraftResponse.parse(data) });
      } catch (error) {
        if (error instanceof CrmError)
          throw new CrmError(error.code, error.status, error.field);
        throw new ApiError({
          domain: CRM_ERROR_DOMAIN,
          status: 'INTERNAL',
          reason: 'RECIPIENT_DRAFT_FAILED',
          message: 'Recipient draft request failed.',
        });
      }
    },
  );
}
