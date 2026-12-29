// @vitest-environment node
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { apiDocsToken } from '@nocobase/app-server/router';
import { chatRequestAllowed } from '../../server/office-device.js';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';
import { createStandaloneServer } from '../../server/standalone.js';

register();

const origin = 'http://localhost';
const { uiReview } = JSON.parse(
  readFileSync('docs/ai-office/CODING06.json', 'utf8'),
) as {
  uiReview: {
    views: { id: string; routes?: string[]; deniedApiSamples: string[] }[];
  };
};
const post = (body: unknown) => ({
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Origin: origin,
    'Idempotency-Key': randomUUID(),
  },
  body: JSON.stringify(body),
});

function isolatedOffice(basePath = '', publicKey = '') {
  return createTestApp({
    createServer: createStandaloneServer,
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      basePath,
      env: {
        APP_SAMPLE_DATA: 'false',
        OFFICE_ACQUISITION_IMPORT: '0',
        OFFICE_WORKSTATION_PUBLIC_KEY: publicKey,
      },
    },
    config: {
      app: { publicOrigin: origin },
      users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
      auth: { secret: randomUUID(), trustedOrigins: [origin] },
      ai: { llmServices: {} },
      notification: {
        channels: {
          'system-email': {
            type: 'smtp',
            host: '127.0.0.1',
            port: 1,
            secure: true,
            auth: { user: 'unused@example.test', pass: 'unused' },
            from: 'unused@example.test',
          },
        },
      },
    },
  });
}

it('B01.11 limits an authenticated administrator without workstation proof before dispatch, plugin access or mutations', async () => {
  const app = await isolatedOffice();
  try {
    const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
    const session = await admin.fetch('/auth/get-session');
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { id: admin.user.id } });
    expect(session.headers.get('Cache-Control')).toContain('no-store');
    expect((await admin.fetch('/healthz')).status).toBe(200);
    const marker = await admin.fetch('/officeSurface');
    expect(marker.headers.get('Cache-Control')).toContain('no-store');
    expect(await marker.json()).toEqual({ data: { surface: 'chat' } });
    const verifyBlocked = async (path: string, init?: RequestInit) => {
      const response = await admin.fetch(path, init);
      const body = await response.text();
      expect([
        path,
        response.status,
        body.includes('OFFICE_DESKTOP_REQUIRED'),
      ]).toEqual([path, 403, true]);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(body).not.toContain(admin.user.id);
      expect(JSON.parse(body)).not.toHaveProperty('data');
    };
    expect(uiReview.views).toHaveLength(36);
    for (const { deniedApiSamples } of uiReview.views) {
      expect(deniedApiSamples.length).toBeGreaterThan(0);
      for (const path of deniedApiSamples) {
        const resource = path.slice('/api'.length);
        await verifyBlocked(resource);
        await verifyBlocked(resource, post({}));
      }
    }
    for (const resource of [
      '/workspace/acquisition/projects',
      '/workspace/acquisition?projectId=' + randomUUID(),
    ]) {
      await verifyBlocked(resource);
      await verifyBlocked(
        resource,
        post({ action: 'activate', via: 'developer' }),
      );
    }
    const label = 'Synthetic ' + randomUUID();
    const q = app.database.query();
    await verifyBlocked('/companies', post({ name: label }));
    expect(
      await q
        .selectFrom('crmCompanies')
        .select('id')
        .where('name', '=', label)
        .execute(),
    ).toEqual([]);
    for (const path of [
      '/plugins',
      '/agents/conversations',
      '/agents/assistant',
      '/officeChat/delegate',
      '/officeChat/agent',
      '/officeChat/configure',
      '/systemSettings/officeFlows/dispatch',
      '/systemSettings/officeFlows/audit',
      '/systemSettings/officeFlows/proposal/develop',
    ]) {
      await verifyBlocked(
        path + '?mode=desktop&embedded=1',
        post({ role: 'admin', target: 'developer' }),
      );
    }
    expect((await admin.fetch('/auth/sign-out', post({}))).status).toBe(200);
    expect(await (await admin.fetch('/auth/get-session')).json()).toBeNull();
  } finally {
    await app.close();
  }
}, 60_000);

it.each(['', '/office'])(
  'B01.11 confines desktop navigation and old sessions at base "%s"',
  async (basePath) => {
    const app = await isolatedOffice(basePath);
    try {
      expect(app.publicBasePath).toBe(basePath);
      const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
      const base = origin + app.publicBasePath;
      const navigation = (path: string) =>
        app.fetch(
          new Request(base + path, {
            headers: {
              cookie: admin.cookie,
              'Sec-Fetch-Mode': 'navigate',
              accept: 'text/html',
              'If-None-Match': '"earlier-desktop"',
            },
            redirect: 'manual',
          }),
        );
      const checkReturn = async (path: string) => {
        const response = await navigation(
          path + '?returnTo=%2Fsettings&source=history',
        );
        expect([
          path,
          response.status,
          response.headers.get('Location'),
        ]).toEqual([path, 303, basePath + '/']);
        expect(response.headers.get('Cache-Control')).toContain('no-store');
        expect(await response.text()).toBe('');
      };
      const routes = new Set(uiReview.views.flatMap((v) => v.routes ?? []));
      for (const route of routes) {
        if (route === '/') continue;
        await checkReturn(route.replace(/:[^/]+/gu, '12345'));
      }
      for (const path of [
        '/settings/plugins/example/details',
        '/me/preferences/theme',
        '/crm/contacts/12345',
        '/agent-chat/c1',
        '/device',
      ])
        await checkReturn(path);
      const websocket = await app.application.websocket(
        new Request(base + '/ws', {
          headers: {
            cookie: admin.cookie,
            Connection: 'Upgrade',
            Upgrade: 'websocket',
          },
        }),
      );
      expect(websocket).toBeInstanceOf(Response);
      expect(websocket).toMatchObject({ status: 403, body: null });
      const old = admin.cookie;
      expect((await admin.fetch('/auth/sign-out', post({}))).status).toBe(200);
      expect(
        await (
          await app.request('/auth/get-session', { headers: { cookie: old } })
        ).json(),
      ).toBeNull();
      await checkReturn('/settings');
      const stale = await app.request('/systemSettings/officeFlows', {
        headers: { cookie: old, 'If-None-Match': '"earlier-desktop"' },
      });
      expect(stale.status).toBe(403);
      expect(stale.headers.get('Cache-Control')).toContain('no-store');
      expect(await stale.text()).toContain('OFFICE_DESKTOP_REQUIRED');
    } finally {
      await app.close();
    }
  },
  60_000,
);

it('B01.11 confines the registered API directory and plugin operations to explicitly reviewed chat and identity methods', async () => {
  const app = await isolatedOffice();
  try {
    const { paths = {} } = await app.application.container
      .resolve(apiDocsToken)
      .getDocument();
    const chatOperations = new Map([
      ['GET /api/officeChat', 'listPersonalOfficeChats'],
      ['POST /api/officeChat/history', 'readPersonalOfficeChat'],
      ['POST /api/officeChat/message', 'sendPersonalOfficeChat'],
    ]);
    const plumbing = new Set([
      'GET /api/healthz',
      'GET /api/auth/get-session',
      'POST /api/auth/sign-in/email',
      'POST /api/auth/sign-in/username',
      'POST /api/auth/sign-out',
    ]);
    const reviewed = new Set<string>();
    for (const [path, resource] of Object.entries(paths)) {
      for (const [verb, operation] of Object.entries(resource ?? {})) {
        if (!/^(get|post|head|delete|patch|put|options|trace)$/u.test(verb))
          continue;
        const method = verb.toUpperCase();
        const key = method + ' ' + path;
        if (!chatRequestAllowed(method, path) || plumbing.has(key)) continue;
        expect([...chatOperations.keys()]).toContain(key);
        expect(operation).toMatchObject({
          operationId: chatOperations.get(key),
          security: [{ cookieAuth: [] }],
          responses: {
            '200': expect.any(Object),
            '401': expect.any(Object),
            '403': expect.any(Object),
          },
        });
        reviewed.add(key);
        const anon = await app.request(
          path.slice('/api'.length),
          method === 'GET' ? undefined : post({}),
        );
        expect([key, anon.status]).toEqual([key, 401]);
      }
    }
    expect(reviewed).toEqual(new Set(chatOperations.keys()));
    const previousSamples = new Set(
      uiReview.views.flatMap((v) => v.deniedApiSamples),
    );
    const plugins = Object.keys(paths).filter(
      (path) =>
        /^\/api\/(agents|users)(?:\/|$)/u.test(path) &&
        paths[path]?.get &&
        !path.includes('{') &&
        !previousSamples.has(path),
    );
    expect(plugins).toEqual(
      expect.arrayContaining([
        '/api/users',
        '/api/agents',
        '/api/agents/dist/manifest',
        '/api/agents/dist/installScript',
      ]),
    );
    expect(paths['/api/officeSurface']?.get).toMatchObject({
      operationId: 'getOfficeSurface',
      security: [],
      'x-agent-read-opt-out': expect.any(String),
      responses: { '200': expect.any(Object) },
    });
    const marker = await app.request('/officeSurface');
    expect(marker.headers.get('Cache-Control')).toContain('no-store');
    expect(await marker.json()).toEqual({ data: { surface: 'chat' } });
    expect((await app.request('/officeSurface', post({}))).status).toBe(403);
    const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
    for (const path of [
      '/swagger',
      '/swagger/docs',
      '/swagger/docs/swagger-ui.css',
      ...plugins.map((path) => path.slice('/api'.length)),
    ]) {
      const response = await admin.fetch(path);
      expect([path, response.status]).toEqual([path, 403]);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(await response.text()).toContain('OFFICE_DESKTOP_REQUIRED');
    }
  } finally {
    await app.close();
  }
}, 60_000);

it('B01.11 exposes the current request scope before login without sharing the previous decision', async () => {
  const { testGateway } = await import('../helpers/office-desktop-server.js');
  const gateway = testGateway();
  const app = await isolatedOffice('/office', gateway.publicKey);
  try {
    const url = origin + app.publicBasePath + '/api/officeSurface';
    for (const surface of ['chat', 'desktop', 'chat']) {
      const request = new Request(url);
      const response = await app.fetch(
        surface === 'desktop'
          ? gateway.authorize(request, app.publicBasePath)
          : request,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(await response.json()).toEqual({ data: { surface } });
    }
  } finally {
    await app.close();
  }
}, 60_000);
