import { crmReadActor } from '../providers/crm/office-crm-read.js';
import { registerOfficeChatRoutes } from './office-chat.js';
import { registerMailReviewRoutes } from './office-mail-review.js';
import { registerProfileWorkspace } from './c-workspace.js';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  emptyResponse,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { Hono } from 'hono';
import { crmToken } from '../providers/crm/index.js';
import { entities } from '../providers/crm/schema.js';
import {
  crmErrorHandler,
  crmGuard,
  personalSession,
  type CrmEnv,
} from './context.js';
import { registerAdoptionRoutes } from '../providers/crm/office-adoption-routes.js';
import { registerSecurityProofRoutes } from '../providers/crm/office-security-routes.js';
import { registerOfficeModelReadinessRoutes } from './office-model-readiness.js';
import { registerKnowledgeRoutes } from './office-knowledge.js';
import { registerCampaignRoutes } from './office-campaign.js';
import { registerCalendarTargetRoutes } from './office-calendar-target.js';
import { registerOfficePreferenceWriteRoutes } from './office-preference-write.js';
import { registerMailQuarantineRoutes } from './office-mail-quarantine.js';
import { registerRecipientDraftRoutes } from './office-recipient-draft.js';
import { registerFlowProposalRoutes } from './office-flow-proposal.js';
import { registerManualRoutes } from './office-manual.js';
import { registerOperationRoutes } from './operations.js';
import { registerPlanRoutes } from './plans.js';
import { registerRecordMailRoutes } from './record-mail.js';
import { registerRecordRoutes } from './records.js';
import { registerSignalRoutes } from './signals.js';
import { registerWhatsAppRoutes } from './whatsapp.js';
import { registerAcquisitionRoutes } from './acquisition.js';
import { registerWorkspaceRoutes } from './workspace.js';
import { CRM_PATHS } from './crm-paths.js';
import { HistoryEntry } from './schemas/common.js';
import { CommentParams, UpdateCommentInput } from './schemas/comments.js';

// The CRM's routes at the application's root: the records (/leads,
// /companies, /contacts, /opportunities, /tasks, /approvals and
// /comments) and the workspace's own (CRM_PATHS). The guard is
// installed on exactly these paths, so nothing else under /api passes
// through it.
export const crmRoutes: AppApiRouteContribution<Application> = defineApiRoutes(
  (app) => {
    const router = new Hono<CrmEnv>();
    const service = app.container.resolve(crmToken);
    // These private checks install their own guards to include no-store on failures.
    registerOfficeChatRoutes(app, router);
    registerMailQuarantineRoutes(app, router);
    registerMailReviewRoutes(app, router);
    registerOfficePreferenceWriteRoutes(app, router);
    registerOfficeModelReadinessRoutes(app, router);
    registerSecurityProofRoutes(app, router);
    registerFlowProposalRoutes(app, router);
    registerRecipientDraftRoutes(app, router);
    for (const path of CRM_PATHS) router.use(`/${path}/*`, ...crmGuard(app));
    const personal = personalSession(app);
    for (const path of [
      // A revoked browser cookie can outlive the stored session. Check the
      // latter before reading the private workspace or accepting edits.
      '/workspace/acquisition',
      '/workspace/acquisition/projects',
      '/workspace/acquisition/projects/run',
      '/workspace/acquisition/projects/follow',
      '/workspace/accessRevision',
      '/systemSettings/officeSecurity',
      '/systemSettings/officeDirectory',
      '/systemSettings/officeProfile',
      '/systemSettings/officeProfile/probe',
      '/systemSettings/officeProfile/formulaResults',
      '/systemSettings/officeProfile/businessRecords',
      '/systemSettings/officeProfile/nativeRecords',
      '/systemSettings/officeProfile/nativeLinks',
      '/systemSettings/officeProfile/businessRecordSchema',
      '/systemSettings/officeProfile/previousFormula',
      '/systemSettings/officeTables',
      '/systemSettings/officeEvidence',
      '/systemSettings/officeFlows',
      '/systemSettings/officeFlows/offerEvidence',
      '/systemSettings/officeFlows/document',
      '/systemSettings/officeFlows/calculate',
      '/systemSettings/officeFlows/dispatch',
      '/systemSettings/officeFlows/provider',
      '/systemSettings/officeFlows/preview',
      '/systemSettings/officeFlows/trial',
      '/systemSettings/officeFlows/audit',
      '/systemSettings/officeFlows/checkRevision',
      '/systemSettings/officeFlows/state',
      '/tasks/adoptionPreview',
      '/tasks/adoption',
    ])
      router.use(path, personal);
    router.onError(crmErrorHandler);
    for (const path of [...entities.map((entity) => '/'+entity+'/*'), '/search', '/dashboard/*', '/workspace/recentEdits', '/workspace/next/directory', '/workspace/next/companyIcon']) {
      router.use(path, async (c,next) => {
        if (c.req.method !== 'GET') return next();
        const q = app.container.resolve(crmToken).database.query();
        const scoped = await crmReadActor(q,c.get('actor'),c.req.header('X-Office-Profile'));
        if (scoped.crmRecordIds) {
          c.header('Cache-Control','private, no-store');
          c.set('actor',scoped);
        }
        await next();
      });
    }

    registerAdoptionRoutes(app, router);
    registerKnowledgeRoutes(app, router);
    registerCampaignRoutes(app, router);
    registerManualRoutes(app, router);
    registerCalendarTargetRoutes(app, router);
    registerWorkspaceRoutes(app, router);
    registerProfileWorkspace(app, router);
    registerAcquisitionRoutes(app, router);
    registerPlanRoutes(app, router);
    registerOperationRoutes(app, router);
    registerSignalRoutes(app, router);
    registerWhatsAppRoutes(app, router);
    registerRecordMailRoutes(app, router);
    for (const entity of entities) registerRecordRoutes(app, router, entity);

    // A comment, changed or removed by its author (CrmService.editComment).
    router.patch(
      '/comments/:commentId',
      describeRoute({
        tags: ['Comments'],
        summary: 'Edit a comment',
        operationId: 'updateComment',
        description:
          'Its author only. The colleagues it newly mentions are told.',
        responses: {
          '200': dataResponse(HistoryEntry, 'The comment as saved.'),
          ...apiErrorResponses,
          '404': apiErrorResponse(404),
        },
      }),
      apiValidator('param', CommentParams),
      apiValidator('json', UpdateCommentInput),
      async (c) => {
        const body = c.req.valid('json');
        return c.json({
          data: await service.editComment(
            c.get('actor'),
            c.req.valid('param').commentId,
            body.text,
            body.mentions,
            body.attachments,
          ),
        });
      },
    );
    router.delete(
      '/comments/:commentId',
      describeRoute({
        tags: ['Comments'],
        summary: 'Delete a comment',
        operationId: 'deleteComment',
        description: 'Its author only; the feed keeps that it was deleted.',
        responses: {
          '204': emptyResponse(),
          ...apiErrorResponses,
          '404': apiErrorResponse(404),
        },
      }),
      apiValidator('param', CommentParams),
      async (c) => {
        await service.removeComment(
          c.get('actor'),
          c.req.valid('param').commentId,
        );
        return c.body(null, 204);
      },
    );

    const outer = new Hono();
    outer.route('/', router);
    return outer;
  },
);
