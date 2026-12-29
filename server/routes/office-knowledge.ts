import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import { knowledgeToken } from '@nocobase/app-plugin-knowledge/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import type { Hono } from 'hono';
import { crmActor, requireCapability } from '../providers/crm/authorization.js';
import { crmToken } from '../providers/crm/index.js';
import {
  knowledgeReviewQuery,
  knowledgeReviewResult,
  reviewOfficeKnowledge,
} from '../providers/crm/office-knowledge-review.js';
import { CrmError } from '../providers/crm/schema.js';
import {
  agentReadOptOut,
  crmGuard,
  personalSession,
  verifyPersonalSession,
  type CrmEnv,
} from './context.js';

export function registerKnowledgeRoutes(
  app: Application,
  router: Hono<CrmEnv>,
) {
  router.get(
    '/officeKnowledge',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      ...agentReadOptOut(
        'Private, session-bound source review for a saved Office version.',
      ),
      operationId: 'reviewOfficeKnowledge',
      summary: 'Inspect the authorized knowledge for a saved Office version',
      responses: {
        '200': dataResponse(knowledgeReviewResult),
        ...apiErrorResponses,
      },
    }),
    async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    },
    ...crmGuard(app),
    personalSession(app),
    apiValidator('query', knowledgeReviewQuery),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await requireCapability(c.get('actor'), 'manage', 'settings');
      const refreshActor = async () => {
        if (isDemoMode(app.container) || c.req.raw.signal.aborted) return;
        const person = await verifyPersonalSession(app, c);
        const actor = crmActor(
          app.container.resolve(authorizationToken),
          person,
        );
        await requireCapability(actor, 'manage', 'settings');
        return actor;
      };
      const data = await reviewOfficeKnowledge(
        app.container.resolve(crmToken),
        refreshActor,
        c.req.valid('query'),
        app.container.has(knowledgeToken)
          ? app.container.resolve(knowledgeToken).docs
          : undefined,
      );
      // The session has to survive the last source read as well.
      if (!(await refreshActor())) throw new CrmError('forbidden', 403);
      return c.json({ data: knowledgeReviewResult.parse(data) });
    },
  );
}
