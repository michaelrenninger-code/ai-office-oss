import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { testGateway } from '../helpers/office-desktop-server.js';
import { randomUUID } from 'node:crypto';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { createTestApp } from '@nocobase/app-testing/server';
import { DEFAULT_ADMIN_CREDENTIALS } from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../../server/standalone.js';
import { buildOffice } from './office-shell-transport.js';
const expect = playwrightExpect.configure({ timeout: 15000 });
const origin = 'https://localhost';
const pin = 'node_modules/.tmp/office-browser-' + randomUUID();
const gateway = testGateway();
const app = await createTestApp({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: {
    basePath: '/office',
    env: {
      APP_SAMPLE_DATA: 'false',
      APP_PUBLIC_ORIGIN: origin,
      OFFICE_BROWSER_PIN_FILE: pin,
      OFFICE_ACQUISITION_IMPORT: '0',
      OFFICE_WORKSTATION_PUBLIC_KEY: gateway.publicKey,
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
try {
  const { files, base, html } = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    for (const [width, height, touch] of [
      [390, 844, true],
      [1280, 920, true],
      [1440, 820, false],
    ] as const) {
      const context = await browser.newContext({
        locale: 'de-DE',
        viewport: { width, height },
        hasTouch: touch,
        isMobile: touch,
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      let admitted = false;
      const calls: string[] = [];
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== origin) {
          errors.push('external');
          return route.abort();
        }
        const path = url.pathname;
        const file = files.get(path);
        if (file !== undefined) {
          if (!admitted && !existsSync(pin) && path.includes('office-desktop'))
            errors.push('desktop bundle');
          return route.fulfill({
            contentType: path.endsWith('.js')
              ? 'text/javascript'
              : path.endsWith('.css')
                ? 'text/css'
                : 'application/octet-stream',
            body: Buffer.from(file),
          });
        }
        // Simulate an already cached SPA opened directly on an obsolete path.
        // The real server redirects navigation first (office-device-http).
        if (
          req.isNavigationRequest() &&
          path.startsWith(base) &&
          !path.startsWith(base + 'api/')
        )
          return route.fulfill({ contentType: 'text/html', body: html });
        const headers = await req.allHeaders();
        const body = req.postDataBuffer();
        const request = new Request(url, {
          method: req.method(),
          headers,
          ...(body && { body: Uint8Array.from(body) }),
        });
        const response = await app.fetch(
          admitted ? gateway.authorize(request, app.publicBasePath) : request,
        );
        if (path.startsWith(base + 'api/'))
          calls.push(path.slice((base + 'api/').length));
        const output = Object.fromEntries(response.headers);
        delete output['set-cookie'];
        const cookies = response.headers.getSetCookie();
        if (cookies.length) output['set-cookie'] = cookies.join('\n');
        return route.fulfill({
          status: response.status,
          headers: output,
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
      try {
        await page.goto(origin + base + 'settings/agents?next=/me');
        const login = page.getByRole('button', { name: 'Anmelden' });
        await expect(login).toBeVisible();
        await login.click();
        await expect(page.getByRole('alert')).toBeVisible();
        if (calls.some((path) => path.startsWith('auth/sign-in/')))
          throw Error('Empty form triggered authentication');
        await page.locator('#account').fill(DEFAULT_ADMIN_CREDENTIALS.email);
        await page
          .locator('#password')
          .fill(DEFAULT_ADMIN_CREDENTIALS.password);
        await login.click();
        const logout = page.getByRole('button', { name: 'Abmelden' }).first();
        await expect(logout).toBeVisible();
        await page.goto(origin + base + 'agent-chat');
        await expect(logout).toBeVisible();
        await expect(page).toHaveURL(origin + base);
        await page.reload();
        await expect(logout).toBeVisible();
        if (!touch) {
          await page.goto(origin + base + '?office-device');
          await page.reload();
          const fingerprint = await page.locator('code').innerText();
          expect(fingerprint).toMatch(/^[a-f0-9]{64}$/u);
          await page
            .getByRole('button', { name: 'Weiter zur Anmeldung' })
            .click();
          await expect(logout).toBeVisible();
          writeFileSync(pin, fingerprint, { mode: 0o600, flag: 'wx' });
          const waitForDesk = () =>
            page.waitForResponse(
              (r) =>
                r.url().endsWith('/api/workspace/accessRevision') &&
                r.status() === 200,
              { timeout: 15000 },
            );
          const granted = waitForDesk();
          await page.reload();
          await granted;
          const again = waitForDesk();
          await page.reload();
          await again;
          const settings = await page.evaluate(
            async (base) =>
              (await fetch(base + 'api/systemSettings/officeFlows')).status,
            base,
          );
          expect(settings).toBe(200);
          rmSync(pin);
          await page.reload();
          await expect(logout).toBeVisible();
          // A narrow authorized workstation is still a desktop. The same
          // session must lose the whole shell when its next proof is missing.
          await page.setViewportSize({ width: 390, height: 844 });
          admitted = true;
          const ready = page.waitForResponse(
            (r) =>
              r.url().endsWith('/api/workspace/accessRevision') &&
              r.status() === 200,
          );
          await page.reload();
          await ready;
          admitted = false;
          const restored = page.waitForResponse((r) =>
            r.url().endsWith('/api/officeChat'),
          );
          await page.evaluate(() =>
            document.dispatchEvent(new Event('visibilitychange')),
          );
          await restored;
          await expect(logout).toBeVisible();
          calls.length = 0;
          await page.reload();
          await expect(logout).toBeVisible();
        }
        await logout.click();
        await expect(login).toBeVisible();
        expect(calls).toContain('officeChat');
        expect(
          calls.filter(
            (path) =>
              ![
                'officeSurface',
                'auth/get-session',
                'auth/sign-in/email',
                'auth/sign-out',
                'officeChat',
              ].includes(path),
          ),
        ).toEqual([]);
        expect(errors).toEqual([]);
        console.info('PASS', width, height, touch);
      } catch (e) {
        console.error(
          calls,
          errors,
          (await page.locator('body').innerText()).slice(0, 170),
        );
        throw e;
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  rmSync(pin, { force: true });
  await app.close();
}
