import { describeAudit } from '@nocobase/audit';
import { isServiceAccount } from '@nocobase/app-plugin-authentication';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import { UserPreferenceError } from '@nocobase/app-plugin-users/server';
import {
  handleUsersApiError,
  preferenceOwnerOf,
} from '@nocobase/app-plugin-users/server/route-kit';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import type { Hono } from 'hono';
import {
  inspectOfficePreference,
  officePreferenceInspectInput,
  officePreferenceInspectResult,
} from '../providers/crm/office-preference-inspect.js';
import {
  officePreferenceWriteInput,
  officePreferenceWriteResult,
  writeOfficePreference,
} from '../providers/crm/office-preference-write.js';
import { CrmError } from '../providers/crm/schema.js';
import {
  agentReadOptOut,
  crmGuard,
  personalSession,
  verifyPersonalSession,
  type CrmEnv,
} from './context.js';

export function registerOfficePreferenceWriteRoutes(
  app: Application,
  router: Hono<CrmEnv>,
) {
  router.get(
    '/officePreferences/inspect',
    describeRoute({
      tags: ['Office'],
      security: [{ cookieAuth: [] }],
      ...agentReadOptOut(
        'Private settings metadata is available only in the owner’s session.',
      ),
      operationId: 'inspectOfficePreference',
      summary: 'Read change and verified use times for an Office setting',
      responses: {
        ...apiErrorResponses,
        200: dataResponse(officePreferenceInspectResult),
        409: apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    },
    ...crmGuard(app),
    personalSession(app),
    apiValidator('query', officePreferenceInspectInput),
    async (c) => {
      const auth = c.get('auth');
      if (!auth?.session?.id) throw new CrmError('unauthorized', 401);
      if (isDemoMode(app.container) || isServiceAccount(auth.user))
        throw new CrmError('forbidden', 403);
      const input = c.req.valid('query');
      preferenceOwnerOf(c, input.expectedUserId);
      const data = await inspectOfficePreference(
        app.container.resolve(databaseManagerToken),
        c.get('actor'),
        input.key,
      );
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );

  router.post(
    '/officePreferences/write',
    describeRoute({
      tags: ['Office'],
      security: [{ cookieAuth: [] }],
      operationId: 'writeOfficePreference',
      summary: 'Save a personal Office setting against its last read value',
      responses: {
        ...apiErrorResponses,
        200: dataResponse(officePreferenceWriteResult),
        409: apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await next();
    },
    ...crmGuard(app),
    personalSession(app),
    apiValidator('json', officePreferenceWriteInput),
    async (c) => {
      const auth = c.get('auth');
      if (!auth?.session?.id) throw new CrmError('unauthorized', 401);
      if (isDemoMode(app.container) || isServiceAccount(auth.user))
        throw new CrmError('forbidden', 403);
      const input = c.req.valid('json');
      preferenceOwnerOf(c, input.expectedUserId);
      const key = c.req.header('Idempotency-Key');
      if (!key)
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: 'crm',
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'An Idempotency-Key header is required.',
        });
      try {
        const { data, replayed } = await writeOfficePreference({
          actor: c.get('actor'),
          sessionId: auth.session.id,
          database: app.container.resolve(databaseManagerToken),
          preferences: app.container.resolve(userPreferencesServiceToken),
          input,
          key,
          verifySession: () => verifyPersonalSession(app, c),
        });
        c.header('Idempotency-Replayed', String(replayed));
        return c.json({ data });
      } catch (error) {
        if (error instanceof UserPreferenceError)
          return handleUsersApiError(error, c);
        throw error;
      }
    },
  );
}
