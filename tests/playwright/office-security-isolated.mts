import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import { officeSecurityFixture } from '../logic/office-security-session-fixture.js';

const origin = 'http://localhost';
const built = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [tailwind({ optimize: false })],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    target: 'esnext',
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/office-security-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(built) || !('output' in built))
  throw Error('Expected single build');
const script = built.output.find((file) => file.type === 'chunk');
const css = built.output.find(
  (file) => file.type === 'asset' && file.fileName.endsWith('.css'),
);
if (!script || !css) throw Error('Missing fixture assets');

const browser = await chromium.launch();
const root = await mkdtemp(join(tmpdir(), 'office-security-browser-'));
try {
  const blocked = join(root, 'private-runtime-canary');
  await writeFile(blocked, 'guard');
  for (const width of [320, 390, 1280]) {
    const api = await officeSecurityFixture();
    try {
      const cookie = await api.signInCookie();
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        hasTouch: width < 500,
      });
      const errors: string[] = [];
      const responses: { path: string; status: number; method: string }[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      let broken = false;
      await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div></body></html>',
          });
        if (url.pathname === '/fixture.js')
          return route.fulfill({
            contentType: 'text/javascript',
            body: script.code,
          });
        if (url.pathname === '/fixture.css')
          return route.fulfill({ contentType: 'text/css', body: css.source });
        if (!url.pathname.startsWith('/api/systemSettings/officeSecurity'))
          return route.abort();
        const headers = new Headers(await request.allHeaders());
        headers.set('cookie', cookie);
        if (request.method() === 'POST') headers.set('origin', origin);
        const temporaryDirectory = process.env.TMPDIR;
        if (broken && request.method() === 'POST') process.env.TMPDIR = blocked;
        let response: Response;
        try {
          response = await api.fetch(
            new Request(origin + url.pathname.slice(4), {
              method: request.method(),
              headers,
              body: request.postData() ?? undefined,
            }),
          );
        } finally {
          if (temporaryDirectory === undefined) delete process.env.TMPDIR;
          else process.env.TMPDIR = temporaryDirectory;
        }
        responses.push({
          path: url.pathname,
          status: response.status,
          method: request.method(),
        });
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      });
      await page.goto(origin);
      await page.addStyleTag({ url: origin + '/fixture.css' });
      await page.addScriptTag({ url: origin + '/fixture.js', type: 'module' });
      await page.getByRole('button', { name: 'Jetzt prüfen' }).click();
      const configuration = page.getByRole('region', {
        name: 'Wirksame Serverkonfiguration',
      });
      const proof = page.getByRole('region', {
        name: 'Isolierte Sicherheitsprüfung',
      });
      const operation = page.getByRole('region', { name: 'Betriebsnachweis' });
      const start = proof.getByRole('button', {
        name: 'Isolierte Prüfung starten',
      });
      await expect(configuration.getByText('11 Tage je Dateiarchiv'))
        .toBeVisible()
        .catch(async (error) => {
          console.error({
            errors,
            responses,
            view: await page.locator('body').innerText(),
          });
          throw error;
        });
      await expect(start).toBeEnabled();
      expect(responses.filter(({ method }) => method === 'POST')).toHaveLength(
        0,
      );
      await expect(operation.getByText('Offen', { exact: true })).toBeVisible();

      await start.click();
      await expect(proof.getByText('Fassung des Prüfverfahrens')).toBeVisible();
      await expect(proof.getByText('Bestanden', { exact: true })).toHaveCount(
        7,
      );
      await expect(proof.locator('time[datetime]')).toHaveCount(3);
      await expect(operation.getByText('Offen', { exact: true })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);

      broken = true;
      await start.click();
      await expect(
        proof.getByText('Nicht prüfbar', { exact: true }),
      ).toHaveCount(6);
      await expect(proof.getByText(/Temporären Speicher/)).toBeVisible();
      await expect(proof.getByText('Bestanden', { exact: true })).toHaveCount(
        1,
      );
      await expect(
        page.getByText(/private-(config|runtime)-canary/),
      ).toHaveCount(0);
      await expect(operation.getByText('Offen', { exact: true })).toBeVisible();

      await api.authorization.permissionSets.revoke(api.grant.id);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(
        page.getByText('Serverkonfiguration konnte nicht gelesen werden.'),
      ).toBeVisible();
      await expect(proof).toHaveCount(0);
      await expect(start).toHaveCount(0);
      expect(responses.filter(({ method }) => method === 'POST')).toHaveLength(
        2,
      );
      expect(responses).toContainEqual({
        path: '/api/systemSettings/officeSecurity',
        status: 403,
        method: 'GET',
      });
      expect(errors).toEqual([]);
      await page.close();
    } finally {
      await api.close();
    }
  }
  console.log('Office security UI and API passed at 320, 390 and 1280 px.');
} finally {
  await browser.close();
  await rm(root, { recursive: true, force: true });
}
