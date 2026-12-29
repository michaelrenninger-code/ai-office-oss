import { authenticationToken } from '@nocobase/app-plugin-authentication';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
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
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import {
  agentReadOptOut,
  crmGuard,
  type CrmEnv,
} from '../../routes/context.js';
import { CRM_ERROR_DOMAIN } from '../../routes/errors.js';
import {
  createSecurityProofs,
  securityProof,
} from './office-security-proof.js';
import { requireSecurityManager } from './office-security.js';
import { CrmError } from './schema.js';

const path = '/systemSettings/officeSecurityProof';
const statusPath = '/systemSettings/officeSecurity';
const result = securityProof.nullable();
const manualRequest = z.strictObject({ confirm: z.literal(true) });
const keyPattern =
  /^\d{13}\.[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;
const proofLifetime = 5 * 60_000;
const retryWindow = 10 * 60_000;
const maxReceipts = 128;
type Proof = z.infer<typeof securityProof>;
type Receipt = {
  actor: string;
  expiresAt: number;
};

function createState() {
  return {
    proofs: createSecurityProofs(proofLifetime),
    receipts: new Map<string, Receipt>(),
    latest: undefined as { key: string; work: Promise<Proof> } | undefined,
    running: false,
  };
}

const apps = new WeakMap<Application, ReturnType<typeof createState>>();

// Register before the broad CRM guards to set no-store even on rejections.
export function registerSecurityProofRoutes(
  app: Application,
  router: Hono<CrmEnv>,
): void {
  const state = apps.get(app) ?? createState();
  apps.set(app, state);

  const noStore: MiddlewareHandler<CrmEnv> = async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  };
  const authentication = app.container.resolve(authenticationToken);
  const authorization = app.container.resolve(authorizationToken);
  async function requireCurrentSession(c: Context<CrmEnv>) {
    // A cached browser session may remain usable after the stored session is revoked.
    const current = await authentication.getSession(c.req.raw.headers, {
      disableCookieCache: true,
      disableRefresh: true,
    });
    const admitted = c.get('auth');
    if (
      !current ||
      current.credential ||
      current.session.id !== admitted?.session.id ||
      current.user.id !== admitted?.user.id
    )
      throw new ApiError({
        domain: 'authentication',
        status: 'UNAUTHENTICATED',
        reason: 'AUTHENTICATION_REQUIRED',
        message: 'Authentication required.',
      });
  }
  router.use(
    statusPath,
    noStore,
    authentication.required({ scopedKeys: true }),
    async (c, next) => {
      // The settings route still authorizes each caller. Issued credentials
      // are resolved on every request and have no browser session to recheck.
      if (!c.get('auth')?.credential) await requireCurrentSession(c);
      await next();
    },
  );
  async function readRun(c: Context<CrmEnv>, key: string) {
    const run = state.latest;
    if (run?.key !== key) return null;
    await run.work;
    await requireCurrentSession(c);
    const actor = c.get('actor');
    const proof = await state.proofs.read({
      ...actor,
      scope: authorization.for(actor.scope.identity),
    });
    return state.latest === run ? proof : null;
  }

  const operatorOnly: MiddlewareHandler<CrmEnv> = async (c, next) => {
    const auth = c.get('auth');
    const headers = c.req.raw.headers;
    if (
      !auth ||
      auth.credential ||
      !headers.has('cookie') ||
      headers.has('authorization') ||
      headers.has('x-api-key') ||
      c.get('authz').identity.keyScope ||
      isDemoMode(app.container)
    )
      throw new CrmError('forbidden', 403);
    await requireCurrentSession(c);
    await requireSecurityManager(c.get('actor'));
    await next();
  };
  const guards = [noStore, ...crmGuard(app), operatorOnly] as const;
  const responses = { '200': dataResponse(result), ...apiErrorResponses };

  router.get(
    path,
    describeRoute({
      ...agentReadOptOut('Private operator-only security proof.'),
      tags: ['Settings'],
      operationId: 'readOfficeSecurityProof',
      summary: 'Read the latest fresh isolated security probe result',
      security: [{ cookieAuth: [] }],
      responses,
    }),
    ...guards,
    async (c) => c.json({ data: await state.proofs.read(c.get('actor')) }),
  );

  router.post(
    path,
    describeRoute({
      tags: ['Settings'],
      operationId: 'runOfficeSecurityProof',
      summary: 'Manually run the isolated security probes',
      security: [{ cookieAuth: [] }],
      responses: {
        ...responses,
        '409': apiErrorResponse(409),
        '429': apiErrorResponse(429),
      },
    }),
    describeAudit(false),
    ...guards,
    apiValidator('json', manualRequest),
    async (c) => {
      const key = c.req.header('Idempotency-Key')?.toLowerCase();
      const now = Date.now();
      const issuedAt = Number(key?.slice(0, 13));
      if (!key || !keyPattern.test(key) || issuedAt > now + 60_000)
        throw new ApiError({
          domain: CRM_ERROR_DOMAIN,
          status: 'INVALID_ARGUMENT',
          reason: 'INVALID_OPERATION_KEY',
          message: 'A current operation key is required.',
        });
      const expiresAt = issuedAt + retryWindow;
      // An expired click cannot start a new run, even after its receipt is gone.
      if (now >= expiresAt) return c.json({ data: null });
      for (const [id, receipt] of state.receipts)
        if (now >= receipt.expiresAt) state.receipts.delete(id);
      const actor = c.get('actor');
      const prior = state.receipts.get(key);
      if (prior) {
        if (prior.actor !== actor.id) throw new CrmError('forbidden', 403);
        c.header('Idempotency-Replayed', 'true');
        return c.json({ data: await readRun(c, key) });
      }
      if (state.running) throw new CrmError('conflict', 409);
      if (state.receipts.size >= maxReceipts)
        throw new ApiError({
          domain: CRM_ERROR_DOMAIN,
          status: 'RESOURCE_EXHAUSTED',
          reason: 'PROBE_LIMIT_REACHED',
          message: 'Too many recent requests.',
        });
      state.running = true;
      const work = state.proofs.run(actor).finally(() => {
        state.running = false;
      });
      state.latest = { key, work };
      state.receipts.set(key, { actor: actor.id, expiresAt });
      return c.json({ data: await readRun(c, key) });
    },
  );
}
