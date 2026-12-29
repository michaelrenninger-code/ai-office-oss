import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import { crmToken } from '../providers/crm/index.js';
import {
  transferInput,
  privateArchiveCommand,
} from '../providers/crm/mail-transfer-session.js';
import {
  historyInventory,
  inventoryRequest,
  inventoryResult,
} from '../providers/crm/mail-history-inventory.js';
import { localReview } from '../providers/crm/mail-local-decisions.js';
import { readSenderDraft } from '../providers/crm/mail-review-draft.js';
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
import { inspectSenderCase } from '../providers/crm/mail-sender-specialist.js';
import {
  bindSenderWorkflow,
  type SenderWorkflow,
} from '../providers/crm/mail-sender-workflow.js';
import { grantSnapshot } from '../providers/crm/grant-snapshot.js';
import {
  inspectMailbox,
  reviewRequest,
  reviewResult,
  reviewProfileRevision,
} from '../providers/crm/mail-review.js';
import { CrmError } from '../providers/crm/schema.js';
import { crmGuard, verifyPersonalSession, type CrmEnv } from './context.js';
import { CRM_ERROR_DOMAIN, crmApiError } from './errors.js';

export function registerMailReviewRoutes(
  app: Application,
  router: Hono<CrmEnv>,
  workflow?: SenderWorkflow,
) {
  router.post(
    '/officeMail/privateTransfer',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Office mail'],
      operationId: 'privateLocalTransfer',
      summary:
        'Check and separately approve a bounded local private EML archive',
      responses: {
        '200': dataResponse(
          z.unknown(),
          'Local transfer stage and non-content receipts',
        ),
        ...apiErrorResponses,
      },
    }),
    describeAudit(false),
    ...crmGuard(app),
    bodyLimit({ maxSize: 1024 * 1024 }),
    apiValidator('json', transferInput),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      try {
        const db = app.container.resolve(databaseManagerToken);
        const session = async () => {
          if (
            isDemoMode(app.container) ||
            !app.container.has(mailServiceToken) ||
            c.req.raw.signal.aborted
          )
            throw new CrmError('forbidden', 403);
          const actor = await verifyPersonalSession(app, c);
          const sessionId = c.get('auth')?.session?.id;
          if (!sessionId || !(await actor.scope.can(MAIL_ACCESS.workspace)))
            throw new CrmError('forbidden', 403);
          return {
            sessionId,
            actor,
            q: db.query(),
            mail: app.container.resolve(mailServiceToken),
            service: app.container.resolve(crmToken),
          };
        };
        const data = await privateArchiveCommand(
          db,
          session,
          c.req.header('Idempotency-Key') ?? '',
          c.req.valid('json'),
        );
        return c.json({ data });
      } catch (error) {
        if (error instanceof CrmError)
          throw crmApiError(new CrmError(error.code, error.status));
        throw crmApiError(new CrmError('conflict', 409));
      }
    },
  );
  router.post(
    '/officeMail/historyInventory',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Office mail'],
      operationId: 'personalHistoryInventory',
      summary:
        'Count synchronized local metadata of one confirmed personal folder and UTC year',
      responses: { '200': dataResponse(inventoryResult), ...apiErrorResponses },
    }),
    describeAudit(false),
    ...crmGuard(app),
    apiValidator('json', inventoryRequest),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      try {
        if (isDemoMode(app.container) || !app.container.has(mailServiceToken))
          throw new CrmError('forbidden', 403);
        const actor = await verifyPersonalSession(app, c);
        const session = c.get('auth')?.session?.id;
        const authz = app.container.resolve(authorizationToken);
        const db = app.container.resolve(databaseManagerToken);
        const check = async () => {
          if (
            !session ||
            (await verifyPersonalSession(app, c)).id !== actor.id ||
            c.get('auth')?.session?.id !== session ||
            !(await crmActor(authz, actor).scope.can(MAIL_ACCESS.workspace))
          )
            throw new CrmError('forbidden', 403);
          return grantSnapshot(db.query(), actor.id);
        };
        const authority = await check();
        if (!session) throw new CrmError('forbidden', 403);
        const data = await historyInventory(
          db.query(),
          app.container.resolve(mailServiceToken),
          { actorId: actor.id, signal: c.req.raw.signal },
          session,
          authority,
          c.req.valid('json'),
        );
        if ((await check()) !== authority) throw new CrmError('forbidden', 403);
        return c.json({ data: inventoryResult.parse(data) });
      } catch (error) {
        if (error instanceof CrmError)
          throw crmApiError(new CrmError(error.code, error.status));
        throw new ApiError({
          domain: CRM_ERROR_DOMAIN,
          status: 'INTERNAL',
          reason: 'MAIL_INVENTORY_FAILED',
          message: 'Could not check the local inventory.',
        });
      }
    },
  );
  router.post(
    '/officeMail/review',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Office mail'],
      operationId: 'reviewOfficeMailbox',
      summary: 'Review synchronized sender metadata of one personal mailbox',
      responses: {
        '200': dataResponse(reviewResult),
        ...apiErrorResponses,
      },
    }),
    describeAudit(false),
    async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    },
    ...crmGuard(app),
    apiValidator('json', reviewRequest),
    async (c) => {
      try {
        if (isDemoMode(app.container) || !app.container.has(mailServiceToken))
          throw new CrmError('forbidden', 403);
        const actor = await verifyPersonalSession(app, c);
        const session = c.get('auth')?.session?.id;
        if (actor.id !== c.req.valid('json').expectedUserId)
          throw new CrmError('forbidden', 403);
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
        const { accountId, individual, profileId, profileRevision } =
          c.req.valid('json');
        if (workflow && !profileId) throw new CrmError('forbidden', 403);
        const specialist =
          workflow && profileId
            ? await bindSenderWorkflow(
                db,
                crmActor(authz, actor),
                session,
                profileId,
                accountId,
                workflow,
                verifySession,
              )
            : undefined;
        if (individual && !specialist) throw new CrmError('forbidden', 403);
        if (!specialist) {
          const currentActor = crmActor(authz, actor);
          const readRevision = () =>
            profileId
              ? reviewProfileRevision(
                  db.query(),
                  currentActor,
                  profileId,
                  accountId,
                )
              : undefined;
          const before = await readRevision();
          if (profileRevision !== undefined && profileRevision !== before)
            throw new CrmError('conflict', 409);
          const { view } = await localReview(
            db.query(),
            app.container.resolve(mailServiceToken),
            actor.id,
            accountId,
            c.req.raw.signal,
            profileId && before !== undefined
              ? { id: profileId, revision: before }
              : undefined,
          );
          await verifySession();
          if ((await grantSnapshot(db.query(), actor.id)) !== authority)
            throw new CrmError('forbidden', 403);
          if ((await readRevision()) !== before)
            throw new CrmError('conflict', 409);
          return c.json({ data: reviewResult.parse(view) });
        }
        const binding = specialist?.binding;
        const preview = async () => {
          if ((await specialist?.scope()) !== binding)
            throw new CrmError('forbidden', 403);
          const data = await inspectMailbox(
            app.container.resolve(mailServiceToken),
            { actorId: actor.id, signal: c.req.raw.signal },
            accountId,
            Boolean(specialist),
          );
          const selection =
            (await readSenderDraft(db.query(), actor.id, data.key)) ?? null;
          await verifySession();
          if (
            (await specialist?.scope()) !== binding ||
            (await grantSnapshot(db.query(), actor.id)) !== authority
          )
            throw new CrmError('forbidden', 403);
          return reviewResult.parse({ ...data, selection });
        };
        const first = await preview();

        const data = await inspectSenderCase(
          JSON.stringify([binding, authority]),
          first,
          individual,
          specialist.compare,
          preview,
          c.req.raw.signal,
        );
        if (!data) throw new CrmError('conflict', 409);
        return c.json({ data });
      } catch (error) {
        if (error instanceof CrmError)
          throw crmApiError(new CrmError(error.code, error.status));
        throw new ApiError({
          domain: CRM_ERROR_DOMAIN,
          status: 'INTERNAL',
          reason: 'MAIL_REVIEW_FAILED',
          message: 'Could not review this mailbox.',
        });
      }
    },
  );
}
