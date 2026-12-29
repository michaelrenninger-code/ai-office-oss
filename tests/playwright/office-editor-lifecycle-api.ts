import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createTestApp, type TestApp } from '@nocobase/app-testing/server';
import { expect, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

export const origin = 'http://localhost';
export const flows = '/systemSettings/officeFlows';
export const agents = '/systemSettings/officeAgents';
export const preferences = '/users/me/preferences';

export async function buildEditorFixture() {
  const bundle = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    plugins: [tailwind({ optimize: false })],
    esbuild: { jsx: 'automatic' },
    build: {
      target: 'esnext',
      write: false,
      minify: false,
      rollupOptions: {
        input: path.resolve(
          'tests/playwright/office-editor-lifecycle-fixture.tsx',
        ),
        output: { inlineDynamicImports: true },
      },
    },
  });
  if (Array.isArray(bundle) || !('output' in bundle))
    throw new Error('Expected one editor fixture bundle');
  const script = bundle.output.find((file) => file.type === 'chunk');
  const style = bundle.output.find(
    (file) => file.type === 'asset' && file.fileName.endsWith('.css'),
  );
  if (!script || style?.type !== 'asset')
    throw new Error('Missing editor browser assets');
  const sprites = new Map<string, Buffer>();
  for (const asset of bundle.output) {
    if (asset.type === 'asset' && asset.fileName.endsWith('.png')) {
      sprites.set('/' + asset.fileName, Buffer.from(asset.source));
    }
  }
  return { script: script.code, style: String(style.source), sprites };
}

export function startEditorTestApp() {
  return createTestApp({
    createServer: createStandaloneServer,
    connections: ['main'],
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: {
        APP_SAMPLE_DATA: 'false',
        OFFICE_ACQUISITION_IMPORT: '0',
        OFFICE_SAMPLE_ROUND: '0',
        AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
        AI_OFFICE_RAILWAY_CLEAR_SAMPLES: '0',
      },
    },
    config: {
      app: { publicOrigin: origin },
      api: { bodyLimit: '64kb' },
      auth: {
        secret: 'isolated-editor-lifecycle-secret-at-least-32-characters',
        trustedOrigins: [origin],
      },
      users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
      notification: {
        channels: {
          'system-email': {
            type: 'smtp',
            host: 'localhost',
            port: 465,
            secure: true,
            auth: { user: 'test@example.test', pass: 'test-password' },
            from: 'test@example.test',
          },
        },
      },
    },
  });
}

export function editorSession(
  app: TestApp,
  credentials: Parameters<typeof signIn>[1] = DEFAULT_ADMIN_CREDENTIALS,
) {
  return signIn(app, credentials);
}

type EditorSession = Awaited<ReturnType<typeof editorSession>>;

export function mutate(
  session: EditorSession,
  endpoint: string,
  body: unknown,
  method = 'POST',
) {
  return session.fetch(endpoint, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
      Origin: origin,
    },
    body: JSON.stringify(body),
  });
}

export async function data<T>(response: Response): Promise<T> {
  const body = await response.text();
  expect(response.status, body).toBe(200);
  return JSON.parse(body).data;
}

export async function installEditorFixture(
  page: Page,
  app: TestApp,
  assets: Awaited<ReturnType<typeof buildEditorFixture>>,
  session: EditorSession,
  options: { loseAgentResponse?: (operationKey: string) => boolean } = {},
) {
  const api = app.publicBasePath + '/api';
  const unexpected: string[] = [];
  const flowCommands = [
    flows,
    flows + '/dispatch',
    flows + '/audit',
    flows + '/checkRevision',
    flows + '/proposal',
    flows + '/proposal/develop',
    flows + '/proposal/country',
    flows + '/manual/filterChange',
    flows + '/proposal/save',
    flows + '/state',
  ];
  page.on('pageerror', (error) => unexpected.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === origin) {
      const sprite = assets.sprites.get(url.pathname);
      if (sprite)
        return route.fulfill({ contentType: 'image/png', body: sprite });
      if (url.pathname === '/editor.js')
        return route.fulfill({
          contentType: 'text/javascript',
          body: assets.script,
        });
      if (url.pathname === '/editor.css')
        return route.fulfill({ contentType: 'text/css', body: assets.style });
      if (url.pathname === '/settings' || url.pathname === '/ablaeufe')
        return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/editor.css"><script id="nocobase-runtime-config" type="application/json">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root" data-api="${api}"></div><script type="module" src="/editor.js"></script></html>`,
        });
      const endpoint = url.pathname.slice(api.length);
      const isRead =
        method === 'GET' ||
        (method === 'POST' &&
          endpoint === '/workspace/profileDesk' &&
          request.postData() === JSON.stringify({ action: 'catalog' }));
      const isFlowCommand =
        method === 'POST' && flowCommands.includes(endpoint);
      const isProposal = method === 'POST' && endpoint === agents + '/proposal';
      const isAgentSave = method === 'POST' && endpoint === agents;
      if (
        url.pathname.startsWith(api + '/') &&
        (isRead || isFlowCommand || isAgentSave || isProposal)
      ) {
        const headers = new Headers(await request.allHeaders());
        headers.set('Cookie', session.cookie);
        const body = request.postDataBuffer();
        const response = await app.fetch(
          new Request(url, {
            method,
            headers,
            body: body ? new Uint8Array(body) : undefined,
          }),
        );
        if (
          isAgentSave &&
          response.ok &&
          options.loseAgentResponse?.(headers.get('idempotency-key') ?? '')
        ) {
          await response.body?.cancel();
          return route.abort('connectionreset');
        }
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      }
    }
    unexpected.push(method + ' ' + request.url());
    return route.abort();
  });
  return unexpected;
}
