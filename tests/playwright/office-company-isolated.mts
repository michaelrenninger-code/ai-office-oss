import { chooseTransferValue } from './transfer-select.js';
import { build } from 'vite';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'synthetic-company-transport',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          importer &&
          /(office-company-proposal|office-model-readiness|office-filter-review|company-chat-entry)\.tsx$/.test(
            importer,
          ) &&
          (id.endsWith('/api.js') || id === '@nocobase/i18n/client')
        )
          return process.cwd() + '/tests/playwright/office-company-adapters.ts';
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/office-company-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      hasTouch: true,
    });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const actions: string[] = [];
    let review: Record<string, unknown> = {};
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== 'https://company.invalid') return route.abort();
      if (url.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><body><div id="root"></div></body></html>',
        });
      const kind = url.pathname.split('/').at(-1);
      const input = req.postData() ? req.postDataJSON() : undefined;
      const reply = (data: unknown) => route.fulfill({ json: { data } });
      actions.push(input?.command?.action ?? kind);
      if (kind === 'officeFlows')
        return reply([
          {
            flowId: 'flow',
            sequence: 1,
            revision: 1,
            active: true,
            definition: {
              profileId: 'profile',
              name: 'Beispielablauf für Vertrieb und Kundenkommunikation',
              profileName: 'Vertrieb',
              instructions: 'Zusammenfassen',
              goals: ['O1'],
              start: 'dialog',
              sourceSettings: {
                akChat: true,
                akView: '9',
                origin: 'Kunde',
                view: 'Auswahl',
                conditions: [],
                depth: 1,
                parts: [],
                readTables: ['crm:crmCompanies'],
              },
            },
          },
        ]);
      if (
        kind === 'manual' &&
        input.request.startView === 16 &&
        input.request.start === 'dialog'
      )
        return reply({ receipt: { runId: 'a'.repeat(64), revision: 1 } });
      if (kind === 'officeModelReadiness') {
        expect(input.action).toBe('propose');
        expect(input.confirm).toBeUndefined();
        expect(input.runId).toBe('a'.repeat(64));
        return reply({
          status: 'configured',
          declaredRegion: 'EU',
          priceVersion: 't1',
          dataTypes: ['crm', 'text'],
          tools: [],
          budget: 'withinLimitsAtCheck',
          providerProof: 'unverified',
          checkedAt: '2026-01-02T10:00:00Z',
        });
      }
      if (kind === 'preview')
        return reply({
          name: 'Test GmbH',
          instruction: 'Zusammenfassen',
          provider: 'Example',
          region: 'EU',
          tariff: 't1',
          ceiling: '900',
          model: 'local',
          reviewId: 'b'.repeat(64),
        });
      if (
        kind === 'proposal' &&
        input.confirm &&
        input.reviewId === 'b'.repeat(64)
      )
        return route.fulfill({ status: 503 });
      if (
        kind === 'charge' &&
        width === 390 &&
        actions.filter((a) => a === 'charge').length === 1
      )
        return reply({
          status: 'pending',
          charged: null,
          maximum: '900',
          priceVersion: 't1',
        });
      if (kind === 'charge' && !input.confirm)
        return reply({
          status: 'settled',
          charged: '7',
          maximum: '900',
          priceVersion: 't1',
        });
      if (kind === 'filterChange') {
        const cmd = input.command;
        if (cmd.action === 'check')
          review = {
            ...cmd,
            revision: 1,
            status: 'checked',
            before: '',
            after: cmd.patch.sourceFilter ?? 'DE, AT',
            ...(cmd.patch.companyCountries
              ? {
                  changeType: 'companyCountries',
                  countryReach: ['DE', 'AT', 'CH', null].map((country) => ({
                    country,
                    before: true,
                    after: cmd.patch.companyCountries.includes(country),
                  })),
                }
              : {}),
            audit: { passed: true },
          };
        if (cmd.action === 'confirm' && cmd.confirm)
          review = { ...review, status: 'confirmed', revision: 2 };
        if (cmd.action === 'execute' && cmd.revision === 2)
          review = { ...review, status: 'completed', receipt: { revision: 2 } };
        return reply(review);
      }
      return route.abort();
    });
    const mount = async () => {
      await page.goto('https://company.invalid/');
      for (const f of output.output)
        if (f.type === 'asset' && f.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(f.source) });
      for (const f of output.output)
        if (f.type === 'chunk')
          await page.addScriptTag({ type: 'module', content: f.code });
    };
    await mount();
    const click = (name: RegExp) => page.getByRole('button', { name }).click();
    const fit = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    await click(/Unternehmensauftrag/);
    await fit();
    await click(/Verfügbare Abläufe laden/);
    await chooseTransferValue(page.getByRole('combobox'), 'flow');
    await page.getByRole('textbox').fill('Jahresübersicht');
    await fit();
    await click(/Daten und Kosten prüfen/);
    await expect(page.getByText('900')).toBeVisible();
    expect(actions).toEqual(['officeFlows', 'manual', 'preview']);
    if (width === 1280) {
      await click(/Modellbereitschaft prüfen/);
      await expect(page.getByText('Konfiguration geprüft')).toBeVisible();
      expect(actions.slice(3)).toEqual(['officeModelReadiness']);
    }
    await click(/Einmalig Text anfordern/);
    await expect(
      page.getByRole('button', { name: /Abrechnung prüfen/ }),
    ).toBeVisible();
    if (width === 390) {
      expect(
        await page.evaluate(() => JSON.stringify(sessionStorage)),
      ).not.toMatch(/Jahresübersicht|Test GmbH/);
      await mount();
      await click(/Unternehmensauftrag/);
      await click(/Offenen Vorgang prüfen/);
      await chooseTransferValue(page.getByRole('combobox'), 'flow');
      await page.getByRole('textbox').fill('Different');
      await click(/Abrechnung prüfen/);
      await expect(page.getByText(/Abgleich nicht möglich/)).toBeVisible();
      expect(actions.slice(3)).toEqual(['proposal', 'officeFlows']);
      await page.getByRole('textbox').fill('Jahresübersicht');
      await click(/Abrechnung prüfen/);
      await expect(
        page.getByText(/Reservierte Budgeteinheiten.*900/),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Schließen', exact: true }),
      ).toBeDisabled();
      await expect(
        page.getByRole('button', { name: /Einmalig Text anfordern/ }),
      ).toHaveCount(0);
    } else {
      await click(/Unternehmensauftrag/);
      await click(/Unternehmensauftrag/);
    }
    await click(/Abrechnung prüfen/);
    await expect(page.getByText(/Verbuchte Budgeteinheiten.*7/)).toBeVisible();
    await fit();
    if (width === 390) {
      await click(/Quellfilter eingrenzen/);
      await page.getByLabel('Neuer Suchtext').fill('Order 2026');
    } else await click(/Firmenländer begrenzen/);
    await click(/Änderung prüfen/);
    if (width !== 390) {
      await expect(page.locator('dd')).toHaveCount(4);
      for (const country of [
        'Deutschland',
        'Österreich',
        'Schweiz',
        'Keine Länderangabe',
      ]) {
        const line = page.locator('dd').filter({ hasText: country });
        await expect(line).toContainText(
          ['Deutschland', 'Österreich'].includes(country)
            ? /erfasst$/
            : /Ausgeschlossen$/,
        );
      }
      await fit();
    }
    await click(/Änderung bestätigen/);
    await click(/Als neue Version speichern/);
    await expect(page.getByText(/Gespeichert ohne Aktivierung/)).toBeVisible();
    expect(actions.slice(3)).toEqual([
      ...(width === 1280 ? ['officeModelReadiness'] : []),
      'proposal',
      ...(width === 390 ? ['officeFlows', 'charge'] : []),
      'charge',
      'check',
      'confirm',
      'execute',
    ]);
    await fit();
    expect(errors).toEqual([]);
    await page.close();
    console.log(width, 'passed');
  }
} finally {
  await browser.close();
}
