import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { closeNodeServer, startNodeAppServer } from '@nocobase/app-server/node';
import type { TestApp } from '@nocobase/app-testing/server';
import { expect, test, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import {
  entityGrant,
  pageGrant,
} from '../../server/providers/crm/resources.js';
import {
  editorSession,
  mutate,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';

type Session = Awaited<ReturnType<typeof editorSession>>;
const sets = '/authorization/permissionSets';
const companyName = 'Synthetic permission boundary company';
const contactName = 'Independent contact E0611';
const mutableRole = 'e06-11-company-editor';
const independentRole = 'e06-11-contact-reader';
const baselineRole = 'e06-11-workspace-reader';
const companyRead = [
  pageGrant('crm-companies'),
  pageGrant('crm-record'),
  entityGrant('companies', { view: { records: 'allRecords' } }),
];

async function responseData<T>(response: Response, status = 200): Promise<T> {
  const body = await response.text();
  expect(response.status, body).toBe(status);
  return JSON.parse(body).data;
}

async function browserAssets(app: TestApp) {
  const base = app.publicBasePath.replace(/\/$/u, '') + '/';
  const output = await build({
    configFile: false,
    envFile: false,
    base,
    publicDir: false,
    logLevel: 'error',
    plugins: [tailwind({ optimize: false })],
    esbuild: { jsx: 'automatic' },
    resolve: { dedupe: ['react', 'react-dom', 'react-router'] },
    build: { write: false, target: 'esnext', minify: false },
  });
  if (Array.isArray(output) || !('output' in output))
    throw Error('Expected one application bundle.');
  const assets = new Map(
    output.output.map((file) => [
      base + file.fileName,
      file.type === 'chunk' ? file.code : file.source,
    ]),
  );
  const html = assets.get(base + 'index.html');
  if (typeof html !== 'string') throw Error('Missing application HTML.');
  const config = {
    version: 1,
    config: { app: { basePath: base }, i18n: { locale: 'en-US' } },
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
    assets.set(base + 'assets/' + name, asset);
    assets.set('/assets/' + name, asset);
  }
  return {
    base,
    assets,
    html: html.replace(
      '</head>',
      `<script type="application/json" id="nocobase-runtime-config">${JSON.stringify(config)}</script></head>`,
    ),
  };
}

function serveBrowser(
  app: TestApp,
  surface: Awaited<ReturnType<typeof browserAssets>>,
) {
  const types = new Map([
    ['css', 'text/css'],
    ['js', 'text/javascript'],
    ['svg', 'image/svg+xml'],
    ['png', 'image/png'],
  ]);
  return startNodeAppServer(
    {
      ...app.server,
      fetch(request) {
        const { pathname } = new URL(request.url);
        if (request.method === 'GET') {
          const asset = surface.assets.get(pathname);
          if (asset !== undefined) {
            return new Response(
              typeof asset === 'string' ? asset : new Uint8Array(asset),
              {
                headers: {
                  'Content-Type':
                    types.get(pathname.split('.').at(-1) ?? '') ??
                    'application/octet-stream',
                },
              },
            );
          }
          if (
            request.headers.get('sec-fetch-dest') === 'document' &&
            pathname.startsWith(surface.base) &&
            !pathname.startsWith(surface.base + 'api/')
          ) {
            return new Response(surface.html, {
              headers: { 'Content-Type': 'text/html' },
            });
          }
        }
        return app.fetch(request);
      },
    },
    { hostname: '127.0.0.1', port: 0, registerProcessSignals: false },
  );
}

async function mountBrowser(
  page: Page,
  origin: string,
  surface: Awaited<ReturnType<typeof browserAssets>>,
  session: Session,
) {
  await page.context().addCookies(
    session.cookie.split('; ').map((part) => {
      const equals = part.indexOf('=');
      return {
        name: part.slice(0, equals),
        value: part.slice(equals + 1),
        url: origin,
        httpOnly: true,
      };
    }),
  );
  const unexpected: string[] = [];
  page.on('pageerror', (error) => unexpected.push(error.message));
  const events: Array<{ type: string; topic?: string }> = [];
  page.on('websocket', (socket) => {
    socket.on('socketerror', (error) => unexpected.push(error));
    socket.on('framereceived', ({ payload }) =>
      events.push(JSON.parse(String(payload))),
    );
  });
  await page.routeWebSocket(
    (url) =>
      url.host !== new URL(origin).host || url.pathname !== surface.base + 'ws',
    async (socket) => {
      unexpected.push(socket.url());
      await socket.close();
    },
  );
  await page.route(
    (url) => url.origin !== origin,
    (route) => {
      unexpected.push(`${route.request().method()} ${route.request().url()}`);
      return route.abort();
    },
  );
  return { unexpected, events };
}

test.use({ serviceWorkers: 'block' });

test('E06-11 applies native permission edits and revocation to open sessions', async ({
  page,
}) => {
  const app = await startEditorTestApp();
  let listener: Awaited<ReturnType<typeof serveBrowser>> | undefined;
  try {
    const admin = await editorSession(app);
    const createPerson = async (label: string) => {
      const credentials = {
        email: `${label}@e06-11.example.test`,
        password: 'synthetic-e06-11-test',
      };
      await responseData(
        await mutate(admin, '/users', {
          ...credentials,
          name: label,
          roleScopes: { app: [] },
        }),
        201,
      );
      return editorSession(app, credentials);
    };
    const holder = await createPerson('holder');
    const otherSession = await editorSession(app, {
      email: 'holder@e06-11.example.test',
      password: 'synthetic-e06-11-test',
    });
    expect(otherSession.cookie === holder.cookie).toBe(false);
    const nonmember = await createPerson('nonmember');
    const role = await responseData<{ revision: string }>(
      await mutate(admin, sets, {
        key: mutableRole,
        title: 'E06-11 Company editor',
        grants: [
          pageGrant('crm-companies'),
          pageGrant('crm-record'),
          entityGrant('companies', {
            view: { records: 'allRecords' },
            edit: { records: 'allRecords' },
          }),
        ],
      }),
      201,
    );
    await responseData(
      await mutate(admin, sets, {
        key: independentRole,
        title: 'E06-11 Contact reader',
        grants: [
          pageGrant('crm-contacts'),
          entityGrant('contacts', { view: { records: 'allRecords' } }),
        ],
      }),
      201,
    );
    // The workspace and company detail also load leads and related lists.
    // These baseline grants only read the holder's records, and the holder owns none.
    await responseData(
      await mutate(admin, sets, {
        key: baselineRole,
        title: 'E06-11 Workspace metadata',
        grants: [
          entityGrant('leads', { view: { records: 'recordsIOwn' } }),
          entityGrant('tasks', { view: { records: 'recordsIOwn' } }),
          entityGrant('contacts', { view: { records: 'recordsIOwn' } }),
          entityGrant('opportunities', { view: { records: 'recordsIOwn' } }),
        ],
      }),
      201,
    );
    const assign = (key: string) =>
      mutate(admin, `${sets}/${key}/assignments`, {
        subject: { type: 'user', id: holder.user.id },
      });
    const assignment = await responseData<{ id: string }>(
      await assign(mutableRole),
      201,
    );
    await responseData(await assign(baselineRole), 201);
    const ownerCredentials = {
      email: 'record-owner@e06-11.example.test',
      password: 'synthetic-e06-11-test',
    };
    await responseData(
      await mutate(admin, '/users', {
        ...ownerCredentials,
        name: 'Synthetic record owner',
        roleScopes: { app: ['crm-sales-representative'] },
      }),
      201,
    );
    const owner = await editorSession(app, ownerCredentials);
    const company = await responseData<{ id: string }>(
      await mutate(owner, '/companies', { name: companyName }),
      201,
    );
    await responseData(
      await mutate(owner, '/contacts', {
        name: contactName,
        companyId: company.id,
        gender: 'unknown',
      }),
      201,
    );
    const path = `/companies/${company.id}`;
    const forbiddenUpdate = (session: Session) =>
      mutate(session, path, { name: 'Disallowed edit E06-11' }, 'PATCH');
    expect((await nonmember.fetch(path)).status).toBe(403);
    expect((await nonmember.fetch('/contacts')).status).toBe(403);
    const contactReadBefore = await otherSession.fetch('/contacts');
    expect(contactReadBefore.status).toBe(200);
    expect(await contactReadBefore.text()).not.toContain(contactName);
    const surface = await browserAssets(app);
    listener = await serveBrowser(app, surface);
    const origin = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
    const { unexpected, events } = await mountBrowser(
      page,
      origin,
      surface,
      holder,
    );
    const record = page
      .getByRole('heading', { level: 1 })
      .filter({ hasText: companyName });
    const edit = record.locator('[data-edit-trigger]');
    await page.goto(origin + surface.base + path.slice(1));
    await expect(record)
      .toBeVisible({ timeout: 15_000 })
      .catch((error: unknown) => {
        throw new Error(
          `Browser setup failed: ${unexpected.join(', ')} (${events.map((event) => event.type).join(', ')})`,
          { cause: error },
        );
      });
    await expect(edit).toBeVisible();
    const sessionDetail = () =>
      otherSession
        .fetch(path)
        .then((response) =>
          responseData<{ permissions: { edit: boolean } }>(response),
        );
    expect((await sessionDetail()).permissions.edit).toBe(true);
    const permissionTopics = [
      'authorization:permissions-changed',
      'authorization:permissions-changed:global',
    ];
    await expect
      .poll(() =>
        permissionTopics.every((topic) =>
          events.some(
            (frame) => frame.type === 'subscribed' && frame.topic === topic,
          ),
        ),
      )
      .toBe(true);
    const permissionEvents = () =>
      events.filter(
        (frame) =>
          frame.type === 'event' &&
          frame.topic &&
          permissionTopics.includes(frame.topic),
      ).length;

    const [modified, independent] = await Promise.all([
      mutate(
        admin,
        `${sets}/${mutableRole}`,
        { grants: companyRead, expectedRevision: role.revision },
        'PATCH',
      ),
      assign(independentRole),
    ]);
    await responseData(modified);
    await responseData(independent, 201);
    expect((await sessionDetail()).permissions.edit).toBe(false);
    expect((await forbiddenUpdate(otherSession)).status).toBe(403);
    expect((await nonmember.fetch(path)).status).toBe(403);
    await expect.poll(permissionEvents).toBeGreaterThan(0);
    await expect(edit).toHaveCount(0, { timeout: 8_000 });
    await expect(record).toBeVisible();
    await expect(edit).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Contacts', exact: true }),
    ).toBeVisible();
    const beforeRevoke = permissionEvents();
    const revoked = await mutate(
      admin,
      `${sets}/${mutableRole}/assignments/${assignment.id}`,
      undefined,
      'DELETE',
    );
    expect(revoked.status, await revoked.text()).toBe(204);
    expect((await otherSession.fetch(path)).status).toBe(403);
    expect((await forbiddenUpdate(otherSession)).status).toBe(403);
    const stored = await responseData<{ record: { name: string } }>(
      await admin.fetch(path),
    );
    expect(stored.record.name).toBe(companyName);
    await expect.poll(permissionEvents).toBeGreaterThan(beforeRevoke);
    await expect(record).toHaveCount(0);
    await expect(
      page.getByText('Access denied', { exact: true }),
    ).toBeVisible();
    const contacts = page.getByRole('link', { name: 'Contacts', exact: true });
    await contacts.click();
    await expect(
      page.getByText(contactName, { exact: true }).first(),
    ).toBeVisible();
    const contactsAfter = await otherSession.fetch('/contacts');
    expect(contactsAfter.status).toBe(200);
    const visibleContacts = await contactsAfter.text();
    expect(visibleContacts).toContain(contactName);
    expect(visibleContacts).not.toContain(companyName);
    expect((await nonmember.fetch('/contacts')).status).toBe(403);
    expect(unexpected).toEqual([]);
  } finally {
    try {
      await page.close();
      if (listener) await closeNodeServer(listener);
    } finally {
      await app.close();
    }
  }
});
