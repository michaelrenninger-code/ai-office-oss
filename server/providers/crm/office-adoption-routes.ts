import { isApiKeySession } from '@nocobase/app-plugin-api-keys/server';
import { isServiceAccount } from '@nocobase/app-plugin-authentication';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import type { Context, Hono } from 'hono';
import type { CrmEnv } from '../../routes/context.js';
import { CRM_ERROR_DOMAIN } from '../../routes/errors.js';
import { crmToken } from './index.js';
import {
  changeTaskAdoption,
  previewTaskAdoption,
  taskAdoptionCommand,
  taskAdoptionPreview,
  taskAdoptionRequest,
  taskAdoptionResult,
} from './office-task-adoption.js';
import { CrmError } from './schema.js';

export function registerAdoptionRoutes(
  app: Application,
  router: Hono<CrmEnv>,
): void {
  const { database } = app.container.resolve(crmToken);
  const responses = { ...apiErrorResponses, '409': apiErrorResponse(409) };
  // Both paths inherit the authenticated CRM guard on /tasks/*. Limit these
  // controls further to the person's own browser session.
  function actorFor(c: Context<CrmEnv>) {
    const auth = c.get('auth');
    const actor = c.get('actor');
    if (!auth || !actor) throw new CrmError('unauthorized', 401);
    if (
      auth.credential ||
      isApiKeySession(auth, c.req.raw.headers) ||
      isServiceAccount(auth.user) ||
      auth.user.id !== actor.id ||
      isDemoMode(app.container)
    )
      throw new CrmError('forbidden', 403);
    c.header('Cache-Control', 'private, no-store');
    return actor;
  }

  router.post(
    '/tasks/adoptionPreview',
    describeRoute({
      tags: ['Tasks'],
      security: [{ cookieAuth: [] }],
      operationId: 'previewTaskAdoption',
      summary: 'Review reminders for one imported task you own',
      responses: { '200': dataResponse(taskAdoptionPreview), ...responses },
    }),
    apiValidator('json', taskAdoptionRequest),
    async (c) =>
      c.json({
        data: await previewTaskAdoption(
          database,
          actorFor(c),
          c.req.valid('json').taskId,
        ),
      }),
  );

  router.post(
    '/tasks/adoption',
    describeRoute({
      tags: ['Tasks'],
      security: [{ cookieAuth: [] }],
      operationId: 'changeTaskAdoption',
      summary: 'Confirm or withdraw reminders for one imported task you own',
      responses: { '200': dataResponse(taskAdoptionResult), ...responses },
    }),
    apiValidator('json', taskAdoptionCommand),
    async (c) => {
      const actor = actorFor(c);
      if (
        !/^\d{13}\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
          c.req.header('Idempotency-Key') ?? '',
        )
      )
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: CRM_ERROR_DOMAIN,
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'A valid operation key is required.',
        });
      // The state ledger handles replay after reauthorization. The common
      // receipt store never sees the review token or the request payload.
      return c.json({
        data: await changeTaskAdoption(database, actor, c.req.valid('json')),
      });
    },
  );
}
