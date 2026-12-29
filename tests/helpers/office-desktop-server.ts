// Only in-memory test transports sign requests. No key is shared between
// fixtures or shipped to the app. Real HTTP clients have no signing method.
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { desktopAssertion } from '../../server/office-device.js';
import { createStandaloneServer as createServer } from '../../server/standalone.js';

export function testGateway() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: publicKey
      .export({ format: 'der', type: 'spki' })
      .toString('base64'),
    authorize(request: Request, base = '', now = Date.now()) {
      const stamp = String(now) + '.' + randomBytes(24).toString('base64url');
      const url = new URL(request.url);
      if (
        base &&
        base !== '/' &&
        (url.pathname === base || url.pathname.startsWith(base + '/'))
      )
        url.pathname = url.pathname.slice(base.length) || '/';
      const target = new Request(url, {
        method: request.method,
        headers: request.headers,
      });
      const signature = sign(null, desktopAssertion(target, stamp), privateKey);
      const headers = new Headers(request.headers);
      headers.set(
        'x-office-workstation',
        stamp + '.' + signature.toString('base64url'),
      );
      return new Request(request, { headers });
    },
  };
}
export const createStandaloneServer: typeof createServer = async (options) => {
  const gateway = testGateway();
  const server = await createServer({
    ...options,
    env: { ...options?.env, OFFICE_WORKSTATION_PUBLIC_KEY: gateway.publicKey },
  });
  const desktop = (request: Request) =>
    gateway.authorize(request, server.application.publicBasePath);
  return {
    ...server,
    fetch: (request, env, ctx) => server.fetch(desktop(request), env, ctx),
    ...(server.websocket && {
      websocket: (request: Request, env?: unknown) =>
        server.websocket?.(desktop(request), env) ?? null,
    }),
  };
};
