import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiBodyLimitMiddleware,
  defineHttpMiddleware,
  resolveApiLimits,
} from '@nocobase/app-server/router';
import { Hono, type MiddlewareHandler } from 'hono';

const agentPreference =
  /^office\.r14\.(?:personal|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(?:1\.0(?:\..*)?|archive\.1\.0)$/u;

function refuseAgentWrite(): never {
  throw new ApiError({
    status: 'ABORTED',
    domain: 'crm',
    reason: 'OFFICE_AGENT_REVISION_REQUIRED',
    message:
      'Save or archive this agent through the versioned Office agent endpoint.',
  });
}

// The native settings API remains the read surface for existing consumers.
export const officeAgentPreferenceGuard = defineHttpMiddleware<Application>({
  name: 'office-agent-preferences',
  register(router, app) {
    if (!app.container.has(authenticationToken)) return;
    const authenticate = app.container.resolve(authenticationToken).required();
    const guard = new Hono<AuthEnv>();
    const forKey: MiddlewareHandler<AuthEnv> = (c, next) => {
      if (
        (c.req.method === 'PUT' || c.req.method === 'DELETE') &&
        agentPreference.test(c.req.param('key') ?? '')
      ) {
        return authenticate(c, async () => refuseAgentWrite());
      }
      return next();
    };
    const forPatch: MiddlewareHandler<AuthEnv> = (c, next) => {
      if (c.req.method !== 'PATCH') return next();
      return authenticate(c, async () => {
        const inspect = async () => {
          // Inspect a clone so the native handler can still read the request body.
          const patch: unknown = await c.req.raw
            .clone()
            .json()
            .catch(() => undefined);
          if (
            patch &&
            typeof patch === 'object' &&
            Object.keys(patch).some((key) => agentPreference.test(key))
          ) {
            refuseAgentWrite();
          }
          await next();
        };
        // This middleware precedes the global API limits, so apply the same limit
        // before reading a batch. Non-preference routes keep the normal pipeline.
        const { bodyLimitBytes } = resolveApiLimits(app.config.get('api'));
        if (!bodyLimitBytes) return inspect();
        const rejected = await apiBodyLimitMiddleware(bodyLimitBytes)(
          c,
          inspect,
        );
        if (rejected) c.res = rejected;
      });
    };
    guard.use('/users/me/preferences/:key', forKey);
    guard.use('/users/me/preferences', forPatch);
    router.route('/', guard);
  },
});
