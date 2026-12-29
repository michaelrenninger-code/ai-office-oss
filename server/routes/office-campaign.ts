import { describeAudit } from '@nocobase/audit';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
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
  campaignOutcomesRequest,
  campaignRequest,
  campaignResponse,
  officeCampaign,
  officeCampaignOutcomes,
} from '../providers/crm/office-campaign.js';
import { campaignOutcomeReport } from '../providers/crm/office-return-campaign-report.js';
import { CrmError } from '../providers/crm/schema.js';
import {
  type CrmEnv,
  agentReadOptOut,
  crmGuard,
  personalSession,
  verifyPersonalSession,
} from './context.js';
import { CRM_ERROR_DOMAIN, crmApiError } from './errors.js';

export function registerCampaignRoutes(app: Application, router: Hono<CrmEnv>) {
  router.post(
    '/officeCampaigns/workspace',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Office campaigns'],
      operationId: 'controlOfficeCampaign',
      summary:
        'Save a CRM selection, review matching mail or confirm a manual continuation',
      responses: {
        '200': dataResponse(campaignResponse),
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
    apiValidator('json', campaignRequest),
    async (c) => {
      try {
        if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
        const actor = await verifyPersonalSession(app, c);
        const data = await officeCampaign(
          app.container.resolve(crmToken),
          actor,
          c.req.valid('json'),
        );
        await verifyPersonalSession(app, c);
        return c.json({ data: campaignResponse.parse(data) });
      } catch (error) {
        // Keep payloads, recipient details and driver errors out of request logs.
        if (error instanceof CrmError)
          throw crmApiError(new CrmError(error.code, error.status));
        throw new ApiError({
          domain: CRM_ERROR_DOMAIN,
          status: 'INTERNAL',
          reason: 'CAMPAIGN_FAILED',
          message: 'Campaign request failed.',
        });
      }
    },
  );
  router.get(
    '/officeCampaigns/outcomes',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Office campaigns'],
      operationId: 'readOfficeCampaignOutcomes',
      summary: 'Read authorized campaign evidence in the selected project',
      ...agentReadOptOut(
        'Campaign evidence requires a current personal session.',
      ),
      responses: {
        '200': dataResponse(campaignOutcomeReport),
        ...apiErrorResponses,
      },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    apiValidator('query', campaignOutcomesRequest),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      if (isDemoMode(app.container))
        throw crmApiError(new CrmError('forbidden', 403));
      const actor = await verifyPersonalSession(app, c);
      try {
        const data = await officeCampaignOutcomes(
          app.container.resolve(crmToken),
          actor,
          c.req.valid('query'),
        );
        await verifyPersonalSession(app, c);
        return c.json({ data: campaignOutcomeReport.parse(data) });
      } catch (error) {
        if (error instanceof CrmError)
          throw crmApiError(new CrmError(error.code, error.status));
        throw error;
      }
    },
  );
}
