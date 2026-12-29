// pnpm exec vitest run --config tests/playwright/office-b-delivery.vitest.ts
import { vi, it, afterEach } from 'vitest';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import { fixture } from '../logic/helpers/office-b-fixture.js';
import { mandateId, setup } from '../setup/office-delivery.js';
import type { QuestionAnswer } from '../../client/pages/settings/office-b-question.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
it('T08 checks partial and complete deliveries in isolated Chromium', async () => {
  const output = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    plugins: [tailwind({ optimize: false })],
    esbuild: { jsx: 'automatic', jsxDev: false },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      target: 'esnext',
      write: false,
      minify: false,
      rollupOptions: {
        input: 'tests/playwright/office-b-delivery-fixture.tsx',
        output: { inlineDynamicImports: true },
      },
    },
  });
  if (Array.isArray(output) || !('output' in output))
    throw Error('Missing fixture');
  const assets = output.output;
  const browser = await chromium.launch();
  try {
    for (const [scenario, mode, clock] of [
      ['lost', undefined],
      ['revoked', undefined],
      ['full', undefined],
      ['lost', 'time'],
      ['revoked', 'time'],
      ['lost', 'record'],
      ['stop', 'record'],
      [
        'lost',
        'time',
        {
          timeZone: 'Europe/Berlin',
          localTime: '2026-03-29T02:30',
          scheduledAt: Date.parse('2026-03-29T01:00:00Z'),
          missingTime: 'next-valid',
          repeatedTime: 'earlier',
        },
      ],
      [
        'lost',
        'time',
        {
          timeZone: 'Europe/Berlin',
          localTime: '2026-10-25T02:30',
          scheduledAt: Date.parse('2026-10-25T00:30:00Z'),
          missingTime: 'skip',
          repeatedTime: 'earlier',
        },
      ],
    ] as const) {
      await using f = await fixture(mandateId);
      const h = await setup(
        f,
        scenario === 'full' ? 599.875 : 199.875,
        mode && { mode, clock },
      );

      const page = await browser.newPage({
        viewport: { width: 375, height: 812 },
        serviceWorkers: 'block',
      });
      const errors: string[] = [];
      page.on('pageerror', (err) => {
        errors.push(err.message);
        console.error(err.message);
      });
      const url = 'http://127.0.0.1/';
      await page.route('**/*', (route) =>
        route.request().url() === url
          ? route.fulfill({
              contentType: 'text/html',
              body: '<!doctype html><html lang="de"><body><div id="root"></div></body></html>',
            })
          : route.abort(),
      );
      let attempts = 0,
        checks = 0,
        lost: QuestionAnswer | undefined;
      await page.exposeFunction(
        'delivery',
        async (action: string, answer?: QuestionAnswer) => {
          const service = h.service();
          const context = {
            profileId: f.run.binding.profileId,
            runId: f.run.runId,
          };
          if (action === 'answer' && answer) {
            attempts++;
            try {
              const state = await service.answer(answer);
              if (scenario === 'lost') {
                lost = answer;
                return { status: 'unknown' };
              }
              return { ...context, state };
            } catch (error) {
              if ((error as { status: number }).status !== 403) throw error;
              return { status: 'rejected' };
            }
          }
          if (action === 'receipt') {
            checks++;
            expect(answer).toEqual(lost);
            expect(await h.receipts()).toHaveLength(1);
          } else if (action !== 'inspect' && action !== 'start')
            throw Error('Unknown action');
          return {
            ...context,
            state: await (action === 'start'
              ? service.start()
              : service.inspect()),
          };
        },
      );
      async function open() {
        await page.goto(url);
        for (const asset of assets) {
          if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
            await page.addStyleTag({ content: String(asset.source) });
          if (asset.type === 'chunk')
            await page.addScriptTag({ content: asset.code, type: 'module' });
        }
      }
      await open();
      await page
        .getByRole('button', { name: 'Lieferung prüfen' })
        .click({ timeout: 8000 });
      const status = page.getByRole('status');
      if (scenario === 'full') {
        await expect(status).toContainText('0 kg offen · complete');
        expect(attempts).toBe(0);
      } else {
        const reason = page.getByText('600 kg geliefert, 400 kg offen.');
        await expect(reason).toBeVisible();
        await h.restart();
        expect((await h.duplicate()).status).toBe('duplicate');
        await open();
        await expect(reason).toBeVisible();
        for (const width of [1280, 390, 375]) {
          await page.setViewportSize({ width, height: 812 });
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBe(width);
        }
        if (scenario === 'stop') f.grant.stops.global = true;
        if (scenario === 'revoked')
          await f
            .q()
            .updateTable('authorizationPermissionSetAssignments')
            .set({ permissionSetKey: 'office-acq-read-' + 'b'.repeat(64) })
            .where('id', '=', '1')
            .execute();
        const button = page.getByRole('button', {
          name:
            scenario === 'lost'
              ? /Klärung vormerken/
              : /Restmenge offen halten/,
        });
        await button.focus();
        await page.keyboard.press('Enter');
        const alert = page.getByRole('alert');
        if (scenario === 'lost') {
          await expect(alert).toContainText('Der Empfang ist unklar');
          await expect(button).toBeDisabled();
          await page.getByRole('button', { name: 'Empfang prüfen' }).click();
          await expect(status).toContainText('Antwort angenommen');
          expect(checks).toBe(1);
          await h.restart();
          expect((await h.duplicate()).status).toBe('duplicate');
          await open();
          await expect(status).toContainText('400 kg offen · clarify');
        } else {
          await expect(alert).toContainText('Die Antwort wurde abgelehnt');
        }
        expect(attempts).toBe(1);
      }
      expect(await h.receipts()).toHaveLength(
        scenario === 'revoked' || scenario === 'stop' ? 0 : 1,
      );
      expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
      expect(errors).toEqual([]);
      await page.close();
      vi.restoreAllMocks();
      console.log(
        'PASS T08 Chromium',
        mode ?? 'manual',
        scenario,
        clock?.localTime ?? '',
      );
    }
  } finally {
    await browser.close();
  }
}, 180000);
