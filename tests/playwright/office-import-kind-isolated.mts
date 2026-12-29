// pnpm exec tsx tests/playwright/office-import-kind-isolated.mts
import { chooseTransferOption, openTransferSelect } from './transfer-select.js';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
const bundle = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [tailwind({ optimize: false })],
  esbuild: { jsx: 'automatic' },
  build: {
    target: 'esnext',
    write: false,
    rollupOptions: {
      input: 'tests/playwright/office-import-kind-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (!('output' in bundle)) throw Error('Missing fixture');
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      hasTouch: width < 600,
      reducedMotion: 'reduce',
      locale: 'de-DE',
    });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on('pageerror', (error) => {
      errors.push(error.message);
      console.error(error.message);
    });
    await page.route('**/*', (route) => {
      if (
        route.request().url() === 'http://localhost/' &&
        route.request().method() === 'GET'
      )
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>',
        });
      errors.push(route.request().url());
      return route.abort();
    });
    await page.goto('http://localhost/');
    for (const asset of bundle.output) {
      if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(asset.source) });
      if (asset.type === 'chunk')
        await page.addScriptTag({ type: 'module', content: asset.code });
    }
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const select = (name: string) =>
      page.getByRole('combobox', { name, exact: true });
    const file = page.getByLabel('CSV-, TSV- oder XLSX-Datei');
    const kind = select('Was soll diese Liste im Profil ergänzen?');
    const person = select(
      'Zu welchem Kontakt und welcher Firma gehört diese Adresse? · Zeile 2',
    );
    const row = page.getByRole('checkbox', { name: 'Zeile auswählen 2' });
    const changes = page.getByLabel('Änderungen');
    const apply = button('Ausgewählte Zeilen in Entwurf übernehmen (1)');
    async function fits() {
      const overflow = await page.locator('section').evaluate((panel) => {
        const result: string[] = [];
        for (const node of [
          panel,
          ...panel.querySelectorAll('button,select,input,label,p,strong'),
        ]) {
          const bounds = node.getBoundingClientRect();
          if (
            bounds.width &&
            (bounds.left < -1 ||
              bounds.right > innerWidth + 1 ||
              (node.tagName === 'BUTTON' &&
                node.scrollWidth > node.clientWidth + 1))
          )
            result.push(
              node.tagName +
                ' ' +
                node.textContent?.slice(0, 40) +
                ' ' +
                Math.round(bounds.right),
            );
        }
        if (document.documentElement.scrollWidth > innerWidth + 1)
          result.push('page ' + document.documentElement.scrollWidth);
        return result;
      });
      expect(overflow, 'viewport ' + width).toEqual([]);
    }
    async function start() {
      await file.setInputFiles({
        name: 'Kundenliste.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          'companyId,email\nA,geteilt@example.test\nA,gesperrt@example.test',
        ),
      });
      await button('Datei prüfen').press('Enter');
      await expect(page.getByText('Spalten auf Felder abbilden')).toBeFocused();
      await expect(kind).toContainText('Verknüpfungen für die Vorschau wählen');
      await expect(row).toHaveCount(0);
      await chooseTransferOption(kind, 'Nur Kontakte');
      const matches = await openTransferSelect(person);
      await expect(matches.getByRole('option')).toHaveCount(3);
      await expect(
        matches.getByRole('option', { name: /Testkontakt fremd/ }),
      ).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(matches).toHaveCount(0);
      await expect(
        page.getByText('Das Profil schließt diese Adresse oder Domain aus.'),
      ).toBeVisible();
      await expect(page.getByText(/Testkontakt fremd/)).toHaveCount(0);
      await chooseTransferOption(person, / · eins · /u);
      const rowLabel = page
        .locator('label')
        .filter({ hasText: /^Zeile 2Zeile auswählen 2$/u });
      if (width < 600) {
        expect((await rowLabel.boundingBox())!.height).toBeGreaterThanOrEqual(
          44,
        );
        await rowLabel.tap();
      } else {
        await row.press('Space');
      }
      await expect(apply).toBeEnabled();
    }
    await start();
    await fits();
    await button('Zurück zur Spaltenzuordnung').press('Enter');
    await expect(page.getByText('Spalten auf Felder abbilden')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(select('Firmen-ID (Text)')).toBeFocused();
    await chooseTransferOption(person, / · zwei · /u);
    await expect(row).not.toBeChecked();
    await button('Zeile ausschließen 2').click();
    await expect(person).toHaveCount(0);
    await button('Zeile wieder aufnehmen 2').click();
    await expect(person).toContainText('Offen lassen');
    await button('Vorschau schließen und Datei entfernen').click();
    await expect(file).toHaveValue('');
    await expect(file).toBeFocused();
    await expect(kind).toHaveCount(0);
    await start();
    await select('Testprofil').selectOption('two');
    await expect(file).toHaveValue('');
    await expect(kind).toHaveCount(0);
    await expect(changes).toHaveText('[]');
    await start();
    await chooseTransferOption(kind, 'Nur Firmen');
    await expect(row).not.toBeChecked();
    await chooseTransferOption(kind, 'Nur Kontakte');
    await chooseTransferOption(person, / · zwei · /u);
    await row.click();
    await apply.click();
    await expect(changes).toHaveText('[{"contacts":["zwei"]}]');
    await expect(page.getByText(/Speichere das Profil/)).toBeFocused();
    await fits();
    expect(errors).toEqual([]);
    await page.close();
    console.log(width, 'OK');
  }
} finally {
  await browser.close();
}
