import {
  dailyQuery,
  dailyCatalog,
  officeDailySetup,
} from '../providers/crm/office-daily-setup.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import {
  developerInput,
  developerResult,
  developOfficeFlow,
} from '../providers/crm/office-developer.js';
import {
  countryDialogInput,
  countryDialogResult,
  prepareOfficeEditorChange,
} from '../providers/crm/office-editor-change.js';
import { bindGrants } from '../providers/crm/grant-snapshot.js';
import { requireCapability } from '../providers/crm/authorization.js';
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
import type { Hono, MiddlewareHandler } from 'hono';
import { crmToken } from '../providers/crm/index.js';
import { proposalChoiceQuery } from '../providers/crm/office-flow-contract.js';
import { flowVersion } from '../providers/crm/office-flows.js';
import {
  flowProposalInput,
  flowProposalResult,
  flowProposalSaveInput,
  reviewFlowProposal,
  saveFlowProposal,
} from '../providers/crm/office-flow-proposal.js';
import { CrmError } from '../providers/crm/schema.js';
import {
  crmGuard,
  personalSession,
  verifyPersonalSession,
  type CrmEnv,
} from './context.js';

export function registerFlowProposalRoutes(
  app: Application,
  router: Hono<CrmEnv>,
) {
  const { database } = app.container.resolve(crmToken);
  const base = '/systemSettings/officeFlows/proposal';
  const noStore: MiddlewareHandler<CrmEnv> = async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  };
  router.use(base + '/daily', noStore);
  router.get(
    base + '/daily',
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      operationId: 'listOfficeDailyTemplates',
      summary:
        'Review starter templates for the explicitly selected personal work profile',
      responses: {
        ...apiErrorResponses,
        200: dataResponse(dailyCatalog),
        409: apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    apiValidator('query', dailyQuery),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const data = await officeDailySetup(
        database,
        c.get('actor'),
        c.req.valid('query').profileId,
      );
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );
  router.use(base, noStore);
  router.use(base + '/develop', noStore);
  router.post(
    base + '/develop',
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      operationId: 'developPrivateFlow',
      summary:
        'Review flow changes, request an authorized model plan or confirm an inactive resource with an Idempotency-Key',
      responses: {
        ...apiErrorResponses,
        200: dataResponse(developerResult),
        409: apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    apiValidator('json', developerInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const verify = async () => {
        await verifyPersonalSession(app, c);
      };
      const input = c.req.valid('json');
      const sessionId = c.get('auth')?.session?.id;
      const key = c.req.header('Idempotency-Key');
      if ('prepare' in input && input.prepare?.action === 'accept' && !key)
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: 'crm',
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'An Idempotency-Key header is required.',
        });
      const data = await developOfficeFlow(
        database,
        c.get('actor'),
        app.container.has(agentsToken)
          ? app.container.resolve(agentsToken)
          : undefined,
        input,
        c.req.raw.signal,
        verify,
        sessionId && key ? { key, sessionId } : undefined,
      );
      await verify();
      return c.json({ data });
    },
  );
  router.use(base + '/country', noStore);
  router.post(
    base + '/country',
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      operationId: 'reviewPersonalCountryDialog',
      summary:
        'Resolve a country restriction on the current readable draft without saving',
      responses: {
        ...apiErrorResponses,
        200: dataResponse(countryDialogResult),
        409: apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    apiValidator('json', countryDialogInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const actor = c.get('actor');
      const grants = await bindGrants(database.query(), actor.id);
      await requireCapability(actor, 'manage', 'settings');
      const editor = await prepareOfficeEditorChange(
        database,
        actor,
        'personal-settings/' + actor.id,
        grants,
      );
      const data = await editor.countryDialog(c.req.valid('json'));
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );
  router.use(base + '/save', noStore);
  router.post(
    base,
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      operationId: 'reviewTypedOfficeFlowProposal',
      summary:
        'Check the exact proposed changes to a private flow with synthetic inputs',
      responses: {
        ...apiErrorResponses,
        200: dataResponse(flowProposalResult),
        409: apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    apiValidator('query', proposalChoiceQuery),
    apiValidator('json', flowProposalInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const data = await reviewFlowProposal(
        database,
        c.get('actor'),
        c.req.valid('json'),
        c.req.valid('query'),
      );
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );
  router.post(
    base + '/save',
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      operationId: 'saveTypedOfficeFlowProposal',
      summary: 'Save a confirmed proposal as an inactive private draft',
      responses: {
        ...apiErrorResponses,
        200: dataResponse(flowVersion),
        409: apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    apiValidator('json', flowProposalSaveInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const sessionId = c.get('auth')?.session?.id;
      if (!sessionId) throw new CrmError('unauthorized', 401);
      const key = c.req.header('Idempotency-Key');
      if (!key)
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: 'crm',
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'An Idempotency-Key header is required.',
        });
      return c.json({
        data: await saveFlowProposal(
          database,
          c.get('actor'),
          c.req.valid('json'),
          key,
          sessionId,
        ),
      });
    },
  );
}
