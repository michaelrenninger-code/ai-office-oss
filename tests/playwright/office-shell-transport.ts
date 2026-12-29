import { readFile } from 'node:fs/promises';
import type { TestApp } from '@nocobase/app-testing/server';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import type { Page } from '@playwright/test';
import { origin, type editorSession } from './office-editor-lifecycle-api.js';
type Session = Awaited<ReturnType<typeof editorSession>>;
export async function buildOffice(
  app: TestApp,
  locale = 'en-US',
  census = false,
) {
  const base = app.publicBasePath.replace(/\/$/u, '') + '/';
  const output = await build({
    configFile: false,
    envFile: false,
    root: process.cwd(),
    base,
    publicDir: false,
    logLevel: 'error',
    plugins: [
      tailwind({ optimize: false }),
      census && {
        name: 'office-test-route-census',
        enforce: 'pre',
        transform(code, id) {
          if (!id.endsWith('/client/layouts/app-layout.tsx')) return;
          // Observe the registered runtime routes, including plugin children.
          // Leave the actual route tree, grants and loaders intact.
          const marker =
            'const { items, denied, loading } = useRouteNavigation(routes);';
          if (!code.includes(marker))
            throw Error('Missing shell navigation hook');
          return code.replace(
            marker,
            marker +
              `
          if(!window.officeRouteCensus){
            const collect = nodes=>nodes.flatMap(node=>[
              ...(node.componentLoader ? [{path:node.path,name:node.name,source:node.packageName}]:[]),
              ...collect(node.children??[])
            ]);
            window.officeRouteCensus=collect(routes);
          }
        `,
          );
        },
      },
    ],
    esbuild: { jsx: 'automatic', jsxDev: false },
    resolve: { dedupe: ['react', 'react-dom', 'react-router'] },
    build: { write: false, target: 'esnext', minify: false },
  });
  if (Array.isArray(output) || !('output' in output))
    throw new Error('Expected one application bundle.');
  const files = new Map(
    output.output.map((file) => [
      base + file.fileName,
      file.type === 'chunk' ? file.code : file.source,
    ]),
  );
  const html = files.get(base + 'index.html');
  if (typeof html !== 'string') throw new Error('Application HTML is missing.');
  const config = {
    version: 1,
    config: { app: { basePath: base }, i18n: { defaultLocale: locale } },
    public: {},
  };
  for (const name of [
    'favicon.svg',
    'ai-office-wordmark.svg',
    'logo.png',
    'logo-dark.png',
    'logo-mark.png',
    'logo-mark-dark.png',
  ]) {
    const asset = await readFile('public/assets/' + name);
    files.set(base + 'assets/' + name, asset);
    files.set('/assets/' + name, asset);
  }
  return {
    base,
    files,
    html: html.replace(
      '</head>',
      `<script type="application/json" id="nocobase-runtime-config">${JSON.stringify(config)}</script></head>`,
    ),
  };
}

type Surface = Awaited<ReturnType<typeof buildOffice>>;
export async function mountOffice(
  page: Page,
  app: TestApp,
  surface: Surface,
  session?: Session,
  profileActions: readonly (
    | 'localMailDecision'
    | 'previewContacts'
    | 'confirmContacts'
    | 'developProfile'
    | 'save'
    | 'localProfile'
    | 'detail'
    | 'preview'
    | 'confirm'
    | 'undo'
    | 'assignedMail'
    | 'assignedAttachment'
    | 'runMailAction'
    | 'applySignatureChange'
    | 'findPhone'
    | 'reviewPhone'
    | 'savePhone'
    | 'history'
  )[] = [],
  directoryEdit = false,
  dispatchTests = false,
  beforeModuleResponse?: (query: {
    profileId: string;
    search?: string;
  }) => Promise<void>,
) {
  const { base, files, html } = surface;
  page.setDefaultTimeout(12_000);
  const unexpected: string[] = [];
  const reads = new Map<string, number>();
  page.on('response', (response) => {
    if (response.request().method() === 'GET')
      reads.set(new URL(response.url()).pathname, response.status());
  });
  page.on('pageerror', (error) => unexpected.push(error.message));
  // The HTTP-only application harness has no WebSocket listener. An
  // unavailable subscription exercises the client's normal HTTP fallback.
  await page.routeWebSocket('**/ws', (socket) => {
    socket.onMessage((payload) => {
      const request = JSON.parse(String(payload)) as {
        type: string;
        id?: string;
      };
      if (request.type === 'subscribe')
        socket.send(
          JSON.stringify({
            type: 'error',
            id: request.id,
            code: 'UNAVAILABLE',
            message: 'Test transport has no realtime backend.',
          }),
        );
      if (request.type === 'ping')
        socket.send(JSON.stringify({ type: 'pong', id: request.id }));
    });
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const api = base + 'api';
    if (url.origin === origin) {
      if (url.pathname.startsWith(api + '/')) {
        const path = url.pathname.slice(api.length);
        const method = request.method();
        const profileRequest =
          method === 'POST' &&
          path === '/workspace/profileDesk' &&
          [
            'catalog',
            'workProfiles',
            'list',
            'draftPreview',
            'transferPlanLoad',
            'sharedCompanies',
            'profileModules',
            ...profileActions,
          ].includes(request.postDataJSON()?.action);
        if (
          profileRequest ||
          (method === 'POST' &&
            [
              '/officeMail/historyInventory',
              '/officeMail/privateTransfer',
            ].includes(path)) ||
          (profileActions.includes('localMailDecision') &&
            method === 'POST' &&
            ['/officeMail/review', '/officePreferences/write'].includes(
              path,
            )) ||
          (dispatchTests &&
            method === 'POST' &&
            [
              '/systemSettings/officeFlows/dispatch',
              '/systemSettings/officeFlows/calculate',
              '/systemSettings/officeFlows/originals',
            ].includes(path)) ||
          (directoryEdit &&
            method === 'POST' &&
            path === '/systemSettings/officeDirectory' &&
            request.postDataJSON()?.action === 'edit') ||
          (method === 'POST' &&
            path === '/authorization/permissionSets/subjects/user/resolve') ||
          (method === 'POST' &&
            [
              '/systemSettings/officeFlows/proposal',
              '/systemSettings/officeFlows/proposal/develop',
              '/systemSettings/officeFlows/proposal/save',
              '/systemSettings/officeFlows/audit',
              '/systemSettings/officeFlows/checkRevision',
              '/systemSettings/officeFlows/state',
              '/systemSettings/officeFlows',
            ].includes(path)) ||
          method === 'GET' ||
          (method === 'PUT' && ['/i18n/locale', '/approverRule'].includes(path))
        ) {
          const headers = new Headers(await request.allHeaders());
          if (session) headers.set('Cookie', session.cookie);
          const body = request.postDataBuffer();
          const response = await app.fetch(
            new Request(url, {
              method,
              headers,
              ...(body && { body: Uint8Array.from(body) }),
            }),
          );
          if (
            profileRequest &&
            beforeModuleResponse &&
            request.postDataJSON().action === 'profileModules'
          )
            await beforeModuleResponse(request.postDataJSON());
          return route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: Buffer.from(await response.arrayBuffer()),
          });
        }
      } else if (request.method() === 'GET') {
        const asset = files.get(url.pathname);
        if (asset !== undefined) {
          const mime = url.pathname.endsWith('.css')
            ? 'text/css'
            : url.pathname.endsWith('.js')
              ? 'text/javascript'
              : url.pathname.endsWith('.svg')
                ? 'image/svg+xml'
                : url.pathname.endsWith('.png')
                  ? 'image/png'
                  : 'application/octet-stream';
          return route.fulfill({ contentType: mime, body: Buffer.from(asset) });
        }
        if (
          request.resourceType() === 'document' &&
          url.pathname.startsWith(base)
        )
          return route.fulfill({ contentType: 'text/html', body: html });
      }
    }
    unexpected.push(request.method() + ' ' + request.url());
    return route.abort();
  });
  return { reads, unexpected };
}
