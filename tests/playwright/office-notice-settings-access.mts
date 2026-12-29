// Run locally with Node 24: node --import=tsx tests/playwright/office-notice-settings-access.mts
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { notificationKindRegistryToken } from '@nocobase/app-plugin-notification/server';
import { userManagementServiceToken } from '@nocobase/app-plugin-users/server';
import { chromium, expect, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

const origin = 'http://localhost';
const nativeSettings = '/settings/notifications';
const personalSettings = '/me/notifications';
const preferencePath = '/notifications/preferences';
const requiredKind = 'crm.task-starting';
const optionalKind = 'office-evidence.optional';
const optionalName = 'Synthetic optional office notice';
const disabledChannel = 'office-evidence-disabled';
const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  base: '/fixture/assets/',
  plugins: [tailwind()],
  esbuild: { jsx: 'automatic' },
  build: {
    target: 'esnext',
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/office-notice-settings-access-fixture.tsx',
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected one fixture bundle');
const assets = new Map(
  output.output.map((asset) => [
    '/fixture/assets/' + asset.fileName,
    asset.type === 'chunk'
      ? { contentType: 'text/javascript', body: asset.code }
      : { contentType: 'text/css', body: String(asset.source) },
  ]),
);
const entry = output.output.find(
  (asset) => asset.type === 'chunk' && asset.isEntry,
);
if (!entry) throw Error('Fixture entry is missing');
const styles = Array.from(assets)
  .filter(([path]) => path.endsWith('.css'))
  .map(([path]) => `<link rel="stylesheet" href="${path}">`)
  .join('');
const runtimeConfig = JSON.stringify({
  version: 1,
  config: { app: { basePath: '/' } },
});
const html = `<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>${styles}<script type="application/json" id="nocobase-runtime-config">${runtimeConfig}</script><script type="module" src="/fixture/assets/${entry.fileName}"></script></html>`;

const smtp = {
  type: 'smtp',
  host: '127.0.0.1',
  port: 1,
  secure: true,
  auth: { user: 'never@example.test', pass: 'unused' },
  from: 'never@example.test',
};
const browser = await chromium.launch();
try {
  const app = await createTestApp({
    createServer: createStandaloneServer,
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' },
    },
    config: {
      app: { publicOrigin: origin },
      auth: {
        secret: 'isolated-local-auth-for-notice-access-at-least-32-characters',
        trustedOrigins: [origin],
      },
      users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
      ai: { llmServices: {} },
      notification: {
        channels: {
          'system-email': smtp,
          inbox: { type: 'in-app' },
          [disabledChannel]: { ...smtp, enabled: false },
        },
      },
    },
  });
  try {
    const { container } = app.application;
    // Only the test contributes an adjustable kind. The real CRM reminder stays required.
    const release = container.resolve(notificationKindRegistryToken).register({
      id: optionalKind,
      contributor: 'office-evidence',
      category: 'Synthetic evidence',
      categoryKey: 'office-evidence',
      name: optionalName,
      trigger: 'Never triggered in this test',
      recipients: 'None',
      businessRule: 'Evidence only',
      languagePolicy: 'Synthetic',
      variables: [],
      locales: ['de-DE', 'en-US'],
      channels: { email: 'on' },
      content: () => ({ title: optionalName, body: 'Synthetic content' }),
      render: () => ({ title: optionalName, body: 'Synthetic content' }),
    });
    try {
      const users = container.resolve(userManagementServiceToken);
      async function person(name: string) {
        const credentials = {
          email: `${name}@example.test`,
          password: 'Local-fixture-2027!',
        };
        await users.create({
          name,
          ...credentials,
          roleScopes: { app: ['member'] },
        });
        return signIn(app, credentials);
      }
      const [reader, other] = await Promise.all([
        person('office-notice-reader'),
        person('office-notice-other'),
      ]);
      const grants = container.resolve(authorizationToken).permissionSets;
      await grants.create({
        key: 'office-notice-reader',
        title: 'Synthetic notification viewer',
        grants: [
          {
            resource: { type: 'settings', id: 'notification' },
            actions: [{ action: 'read' }],
          },
        ],
      });
      const assignment = await grants.assign({
        permissionSet: 'office-notice-reader',
        subject: { type: 'user', id: reader.user.id },
      });
      const requestBase = origin + app.publicBasePath.replace(/\/$/u, '');
      const errors: string[] = [];
      const writes: { path: string; method: string }[] = [];
      async function open(session: TestSession) {
        const context = await browser.newContext({
          viewport: { width: 1100, height: 900 },
        });
        await context.addCookies(
          session.cookie.split('; ').map((cookie) => {
            const equal = cookie.indexOf('=');
            return {
              name: cookie.slice(0, equal),
              value: cookie.slice(equal + 1),
              url: origin,
              httpOnly: true,
            };
          }),
        );
        const page = await context.newPage();
        page.on('pageerror', (error) => {
          errors.push(error.message);
          console.error(error);
        });
        await page.routeWebSocket('**/*', (socket) => socket.close());
        await page.route('**/*', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin !== origin) return route.abort('blockedbyclient');
          const asset = assets.get(url.pathname);
          if (asset) return route.fulfill(asset);
          if (
            ['/settings', nativeSettings, personalSettings].includes(
              url.pathname,
            )
          )
            return route.fulfill({ contentType: 'text/html', body: html });
          if (!url.pathname.startsWith('/api/'))
            return route.abort('blockedbyclient');
          const method = request.method();
          if (method !== 'GET') {
            writes.push({ path: url.pathname, method });
            // The one authorized write from this browser is its preference.
            if (method !== 'PUT' || url.pathname !== '/api' + preferencePath)
              return route.abort('blockedbyclient');
          }
          const response = await app.fetch(
            new Request(requestBase + url.pathname + url.search, {
              method,
              headers: await request.allHeaders(),
              body: request.postData() ?? undefined,
            }),
          );
          return route.fulfill({
            status: response.status,
            contentType: response.headers.get('content-type') ?? undefined,
            body: await response.text(),
          });
        });
        await page.goto(origin + '/settings');
        return page;
      }
      async function officeMenu(page: Page) {
        await page.locator('button[data-area="4"]').click();
        await page.getByRole('button', { name: /verwalten/i }).click();
        return page.getByRole('dialog');
      }
      const countDeliveries = () =>
        app.database
          .query()
          .selectFrom('notificationDeliveries')
          .select('id')
          .execute();
      const before = await countDeliveries();
      const page = await open(reader);
      const menu = await officeMenu(page);
      await expect(
        menu.getByRole('link', { name: 'Persönliche Mitteilungen' }),
      ).toHaveAttribute('href', personalSettings);
      await menu.getByRole('link', { name: 'Benachrichtigungskanäle' }).click();
      await expect(page).toHaveURL(origin + nativeSettings);
      const channel = page
        .getByRole('listitem')
        .filter({ hasText: disabledChannel });
      await expect(channel).toContainText(/Disabled|Deaktiviert/i);
      await expect(
        page.getByRole('button', { name: /^Test(?:en)?$/i }),
      ).toHaveCount(0);
      expect((await reader.fetch('/notifications/channels')).status).toBe(200);
      expect((await other.fetch('/notifications/channels')).status).toBe(403);

      await grants.revoke(assignment.id);
      expect((await reader.fetch('/notifications/channels')).status).toBe(403);
      await page
        .getByRole('button', { name: 'Refresh fixture grants' })
        .click();
      await expect(channel).toHaveCount(0);
      await page.goto(origin + '/settings');
      const after = await officeMenu(page);
      await expect(
        after.getByRole('link', { name: 'Benachrichtigungskanäle' }),
      ).toHaveCount(0);
      await after
        .getByRole('link', { name: 'Persönliche Mitteilungen' })
        .click();
      await expect(page).toHaveURL(origin + personalSettings);

      const optionalSwitch = page.getByRole('switch', {
        name: new RegExp(optionalName),
      });
      await expect(optionalSwitch).toBeChecked();
      await optionalSwitch.click();
      await expect(optionalSwitch).not.toBeChecked();
      await expect(optionalSwitch).toBeEnabled();
      await page.reload();
      await expect(optionalSwitch).not.toBeChecked();

      const otherPage = await open(other);
      const otherMenu = await officeMenu(otherPage);
      await expect(
        otherMenu.getByRole('link', { name: 'Benachrichtigungskanäle' }),
      ).toHaveCount(0);
      await otherMenu
        .getByRole('link', { name: 'Persönliche Mitteilungen' })
        .click();
      await expect(
        otherPage.getByRole('switch', { name: new RegExp(optionalName) }),
      ).toBeChecked();
      expect(writes).toEqual([
        { method: 'PUT', path: '/api' + preferencePath },
      ]);

      const update = (json: unknown) =>
        reader.fetch(preferencePath, {
          method: 'PUT',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(json),
        });
      const attempted = (
        kind: string,
        channelType: string,
        enabled: boolean,
      ) => ({
        kind,
        channelType,
        enabled,
      });
      const wrongUser = await update({
        userId: other.user.id,
        items: [attempted(optionalKind, 'email', false)],
      });
      expect(wrongUser.status, await wrongUser.clone().text()).toBe(400);
      const mixture = await update({
        items: [
          attempted(optionalKind, 'email', true),
          attempted(requiredKind, 'in-app', false),
        ],
      });
      expect(mixture.status, await mixture.clone().text()).toBe(400);
      expect((await mixture.json()).error.reason).toBe(
        'NOTIFICATION_PREFERENCE_REQUIRED',
      );
      const stored = await reader.fetch(preferencePath);
      expect(stored.headers.get('cache-control')).toBe('no-store');
      const { data } = await stored.json();
      const kind = (id: string) =>
        data.kinds.find((entry: { id: string }) => entry.id === id);
      expect(kind(optionalKind).channels).toEqual([
        expect.objectContaining({ type: 'email', enabled: false }),
      ]);
      expect(kind(requiredKind).channels).toEqual([
        expect.objectContaining({
          type: 'in-app',
          enabled: true,
          adjustable: false,
        }),
      ]);
      expect(
        (await app.fetch(new Request(requestBase + '/api' + preferencePath)))
          .status,
      ).toBe(401);
      expect(await countDeliveries()).toEqual(before);
      expect(errors).toEqual([]);
      console.log(
        'E05-12/13: Office links, native access revocation, per-account preference persistence and no delivery verified.',
      );
    } finally {
      release();
    }
  } finally {
    await app.close();
  }
} finally {
  await browser.close();
}
