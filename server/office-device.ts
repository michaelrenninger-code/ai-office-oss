import type { MiddlewareHandler } from 'hono';
import {
  createHash,
  createPublicKey,
  verify,
  type KeyObject,
} from 'node:crypto';
import type { Application } from '@nocobase/app-server/application';
import { defineHttpMiddleware } from '@nocobase/app-server/router';
import { ApiError, apiErrorHandler } from '@nocobase/app-server/router';

const chatRequests = new Set([
  'GET /api/healthz',
  'GET /api/auth/get-session',
  'POST /api/auth/sign-in/email',
  'POST /api/auth/sign-in/username',
  'POST /api/auth/sign-out',
  'GET /api/officeChat',
  'POST /api/officeChat/history',
  'POST /api/officeChat/message',
]);
export function chatRequestAllowed(method: string, path: string) {
  return chatRequests.has(method + ' ' + path);
}

// An independently managed ingress must verify the workstation and strip all
// client-supplied proofs. The browser never receives a reusable desktop grant.
export function desktopAssertion(request: Request, stamp: string) {
  const url = new URL(request.url);
  const identity = createHash('sha256')
    .update(
      JSON.stringify(
        ['cookie', 'authorization', 'x-api-key'].map((k) =>
          request.headers.get(k),
        ),
      ),
    )
    .digest('hex');
  return Buffer.from(
    JSON.stringify([
      'office-desktop-v1',
      stamp,
      request.method,
      url.host,
      url.pathname + url.search,
      identity,
    ]),
  );
}
export function desktopVerifier(publicKey?: string) {
  let key: KeyObject | undefined;
  try {
    if (publicKey)
      key = createPublicKey({
        key: Buffer.from(publicKey, 'base64'),
        format: 'der',
        type: 'spki',
      });
  } catch {
    key = undefined;
  }
  const seen = new Map<string, number>();
  return (request: Request, now = Date.now()) => {
    if (key?.asymmetricKeyType !== 'ed25519') return false;
    const proof = request.headers.get('x-office-workstation');
    if (
      !proof ||
      !/^\d{13}\.[a-zA-Z0-9_-]{32}\.[a-zA-Z0-9_-]{86}$/u.test(proof)
    )
      return false;
    const [time, nonce, signature] = proof.split('.');
    if (Math.abs(now - Number(time)) > 15000 || seen.has(nonce)) return false;
    if (
      !verify(
        null,
        desktopAssertion(request, time + '.' + nonce),
        key,
        Buffer.from(signature, 'base64url'),
      )
    )
      return false;
    for (const [id, expiry] of seen) {
      if (expiry >= now) break;
      seen.delete(id);
    }
    if (seen.size >= 50000) return false;
    seen.set(nonce, now + 30000);
    return true;
  };
}

export function officeDeviceBoundary(
  desktop: ReturnType<typeof desktopVerifier>,
  browser: ReturnType<typeof import('./browser-admission.js').browserAdmission>,
) {
  return defineHttpMiddleware<Application>({
    name: 'office-device-boundary',
    register(router) {
      const boundary: MiddlewareHandler = async (c, next) => {
        const request = c.req.raw;
        const path = c.req.path;
        const method = request.method;
        const authorized = desktop(request);
        const asset =
          method === 'GET' &&
          /^\/(?:assets|runtime-modules)\/[a-zA-Z0-9_./-]+$/u.test(path);
        if (!asset) c.header('Cache-Control', 'private, no-store');
        const marker = method === 'GET' && path === '/api/officeSurface';
        if (marker) {
          browser.challenge(c);
          c.set('officeDesktopVerified', authorized);
        }
        if (
          method === 'POST' &&
          path === '/api/officeSurface' &&
          browser.confirm(c)
        ) {
          c.set('officeDesktopVerified', true);
          await next();
          return;
        }
        if (
          marker ||
          authorized ||
          asset ||
          (method === 'GET' && path === '/') ||
          (path === '/webhooks/whatsapp' &&
            (method === 'GET' || method === 'POST')) ||
          chatRequestAllowed(method, path)
        ) {
          await next();
          if (!asset) c.header('Cache-Control', 'private, no-store');
          return;
        }
        if (
          method === 'GET' &&
          !path.startsWith('/api') &&
          (request.headers.get('sec-fetch-mode') === 'navigate' ||
            request.headers.get('accept')?.includes('text/html'))
        ) {
          return c.redirect('/', 303);
        }
        return apiErrorHandler(
          new ApiError({
            status: 'PERMISSION_DENIED',
            domain: 'crm',
            reason: 'OFFICE_DESKTOP_REQUIRED',
            message: 'This operation requires a verified desktop.',
          }),
          c,
        );
      };
      router.use('*', boundary);
    },
  });
}
