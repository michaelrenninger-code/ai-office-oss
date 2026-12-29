import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { demoModeServiceToken } from '@nocobase/app-plugin-demo-mode/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono, type MiddlewareHandler } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import { registerSecurityProofRoutes } from '../../server/providers/crm/office-security-routes.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { CrmError } from '../../server/providers/crm/schema.js';

const path = '/systemSettings/officeSecurityProof';
const operationKey = () => Date.now() + '.' + randomUUID();
const browser = { cookie: 'synthetic-session=manager' };

function fixture() {
  const container = new ServiceContainer();
  const demo = { enabled: false };
  let permitted = true;
  const authenticate: MiddlewareHandler<CrmEnv> = async (c, next) => {
    const headers = c.req.raw.headers;
    const id =
      headers.get('cookie')?.split('=')[1] ??
      headers.get('x-api-key') ??
      (headers.has('authorization') ? 'manager' : null);
    if (!id) throw new CrmError('unauthorized', 401);
    c.set('auth', {
      user: { id },
      session: {
        id: 'synthetic-' + id,
        token: headers.get('x-api-key') ?? 'synthetic',
      },
      ...(headers.has('x-fixture-agent')
        ? {
            credential: { type: 'issued-test', scheme: 'runToken' },
          }
        : {}),
    } as CrmEnv['Variables']['auth']);
    await next();
  };
  const authorize: MiddlewareHandler<CrmEnv> = async (c, next) => {
    const id = c.get('auth')!.user.id;
    c.set('authz', {
      identity: {
        principal: { id },
        ...(c.req.header('x-fixture-key') ? { keyScope: {} } : {}),
      },
      can: async () => permitted && id !== 'reader',
    } as unknown as CrmEnv['Variables']['authz']);
    await next();
  };
  container.instance(authenticationToken, {
    required: () => authenticate,
    getSession: async (headers: Headers) => {
      const id = headers.get('cookie')?.split('=')[1];
      return id ? { user: { id }, session: { id: 'synthetic-' + id } } : null;
    },
  } as never);
  container.instance(authorizationToken, {
    middleware: () => authorize,
    for: ({ principal }: { principal: { id: string } }) => ({
      can: async () => permitted && principal.id !== 'reader',
    }),
  } as never);
  container.instance(demoModeServiceToken, demo as never);
  const app = { container } as Application;
  const router = new Hono<CrmEnv>().onError(crmErrorHandler);
  registerSecurityProofRoutes(app, router);

  return {
    demo,
    revoke() {
      permitted = false;
    },
    get: (headers: HeadersInit = browser) => router.request(path, { headers }),
    post: (
      key?: string,
      headers: HeadersInit = browser,
      json: unknown = { confirm: true },
    ) => {
      const requestHeaders = new Headers(headers);
      requestHeaders.set('content-type', 'application/json');
      if (key) requestHeaders.set('Idempotency-Key', key);
      return router.request(path, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify(json),
      });
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('requires a current browser settings grant and an explicit keyed POST', async () => {
  const api = fixture();
  for (const [headers, status] of [
    [{}, 401],
    [{ cookie: 'synthetic-session=reader' }, 403],
    [{ 'x-api-key': 'manager' }, 403],
    [{ ...browser, 'x-api-key': 'manager' }, 403],
    [{ authorization: 'Bearer fixture' }, 403],
    [{ ...browser, authorization: 'Bearer fixture' }, 403],
    [{ ...browser, 'x-fixture-agent': 'true' }, 403],
    [{ ...browser, 'x-fixture-key': 'true' }, 403],
  ] as const) {
    for (const response of [
      await api.get(headers),
      await api.post(operationKey(), headers),
    ]) {
      expect(response.status).toBe(status);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    }
  }
  expect((await api.post()).status).toBe(400);
  expect((await api.post('malformed')).status).toBe(400);
  expect(
    (await api.post(operationKey(), browser, { confirm: false })).status,
  ).toBe(400);
  expect(
    (await api.post(operationKey(), browser, { confirm: true, extra: true }))
      .status,
  ).toBe(400);
  api.demo.enabled = true;
  expect((await api.post(operationKey())).status).toBe(403);
  expect((await api.get()).status).toBe(403);
  api.demo.enabled = false;
  expect(await (await api.get()).json()).toEqual({ data: null });
});

it('executes a fresh probe once, refuses revoked or foreign retries and expires its evidence', async () => {
  const api = fixture();
  const before = await api.get();
  expect(before.status).toBe(200);
  expect(before.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await before.json()).toEqual({ data: null });
  const key = operationKey();
  const [first, second] = await Promise.all([api.post(key), api.post(key)]);
  expect([first.status, second.status]).toEqual([200, 200]);
  expect(
    [first, second].filter(
      (r) => r.headers.get('Idempotency-Replayed') === 'true',
    ),
  ).toHaveLength(1);
  expect(first.headers.get('Cache-Control')).toBe('private, no-store');
  const original = await first.json();
  expect(await second.json()).toEqual(original);
  expect(original.data).toMatchObject({
    scope: 'isolated',
    probeVersion: 1,
    memorySession: { expiry: 'passed' },
    technicalJournal: {
      retention: 'passed',
      writeFailureAndRecovery: 'passed',
      redaction: 'passed',
    },
    auditFile: {
      retention: 'passed',
      writeFailureAndRecovery: 'passed',
      redaction: 'passed',
    },
  });
  expect(await (await api.get()).json()).toEqual(original);
  expect(await (await fixture().get()).json()).toEqual({ data: null });
  expect(
    (await api.post(key, { cookie: 'synthetic-session=other-manager' })).status,
  ).toBe(403);

  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(original.data.validUntil));
  expect(await (await api.get()).json()).toEqual({ data: null });
  expect(await (await api.post(key)).json()).toEqual({ data: null });
  vi.setSystemTime(Number(key.slice(0, 13)) + 600_000);
  expect(await (await api.post(key)).json()).toEqual({ data: null });
  expect(await (await api.get()).json()).toEqual({ data: null });
  vi.useRealTimers();

  const freshKey = operationKey();
  expect((await api.post(freshKey)).status).toBe(200);
  api.revoke();
  expect((await api.get()).status).toBe(403);
  expect((await api.post(freshKey)).status).toBe(403);
});

it('never replays a successful result superseded by a failed probe', async () => {
  const api = fixture();
  const oldKey = operationKey();
  const original = await api.post(oldKey);
  expect((await original.json()).data.auditFile.retention).toBe('passed');
  const root = await mkdtemp(join(tmpdir(), 'office-proof-route-'));
  try {
    const blocked = join(root, 'private-storage-canary');
    await writeFile(blocked, 'guard');
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, blocked);
    const newKey = operationKey();
    const response = await api.post(newKey);
    expect(response.status).toBe(200);
    const failed = await response.json();
    expect(failed.data.auditFile.retention).toBe('unavailable');
    expect(JSON.stringify(failed)).not.toContain('private-storage-canary');
    const stale = await api.post(oldKey);
    expect(stale.headers.get('Idempotency-Replayed')).toBe('true');
    expect(await stale.json()).toEqual({ data: null });
    expect(await (await api.post(newKey)).json()).toEqual(failed);
    expect(await (await api.get()).json()).toEqual(failed);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
