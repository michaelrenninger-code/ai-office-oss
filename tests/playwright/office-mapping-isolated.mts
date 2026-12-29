import { chooseTransferOption, transferOptions } from './transfer-select.js';
import { build } from 'vite';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [tailwind()],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/office-mapping-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ hasTouch: true });
  page.setDefaultTimeout(3000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => route.abort());
  for (const width of [1280, 390, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.setContent('<!doctype html><div id="root"></div>');
    for (const file of output.output) {
      if (file.type === 'asset' && file.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(file.source) });
    }
    for (const file of output.output)
      if (file.type === 'chunk')
        await page.addScriptTag({ content: file.code, type: 'module' });
    const form = page.locator('[data-dev-mapping]');
    const source = form.locator('[data-dfield="mapping.0.from"]');
    const target = form.locator('[data-dfield="mapping.0.id"]');
    for (const picker of [source, target]) {
      const bounds = await picker.boundingBox();
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
    }
    await expect(source).toHaveAttribute('data-value', 'profile:stock:amount');
    await expect(target).toHaveAttribute('data-value', 'profile:stock:amount');
    const rename = page.getByText('Rename fixture field');
    if (width < 500) await rename.tap();
    else {
      await rename.focus();
      await page.keyboard.press('Enter');
    }
    await expect(source).toContainText('Lager.Anzahl');
    await expect(target).toContainText('Anzahl');
    const sourcePath = form.locator('[data-mapping-side=source]');
    const targetPath = form.locator('[data-mapping-side=field]');
    const sourceCard = sourcePath.locator('.office-mapping-card');
    const targetCard = targetPath.locator('.office-mapping-card');
    await expect(sourceCard).toContainText('Anzahl');
    await expect(targetCard).toContainText(/Ganzzahl|Whole number/);
    await expect(sourcePath).toContainText(
      /Umbenannt · gleiche ID|Renamed · same ID/,
    );
    const result = async () =>
      JSON.parse((await page.locator('output').textContent()) ?? '[]')[0];
    expect(await result()).toMatchObject({
      binding: { field: 'amount', type: 'Ganzzahl' },
      sourceBinding: { field: 'amount', type: 'Ganzzahl' },
    });
    await page.getByText('Change fixture field type').click();
    await expect(sourcePath.getByRole('alert')).toContainText(
      /(Ganzzahl|Whole number) → Text/,
    );
    await expect(targetPath.getByRole('alert')).toContainText(
      /(Ganzzahl|Whole number) → Text/,
    );
    await expect(source).toHaveAttribute('data-value', '');
    await expect(target).toHaveAttribute('data-value', '');
    await sourceCard.press('Enter');
    const sourceOption = sourcePath
      .locator('.office-mapping-option')
      .filter({ hasText: 'Anzahl' });
    await sourceOption.focus();
    await sourceOption.press('Escape');
    await expect(sourceCard).toBeFocused();
    await expect(sourceCard).toHaveAttribute('aria-expanded', 'false');
    await sourceCard.click();
    await sourceOption.click();
    await expect(sourceCard).toBeFocused();
    await targetCard.click();
    await targetPath
      .locator('.office-mapping-option')
      .filter({ hasText: 'Anzahl' })
      .click();
    expect(await result()).toMatchObject({
      binding: { field: 'amount', type: 'Text' },
      sourceBinding: { field: 'amount', type: 'Text' },
    });
    await page.getByText('Revoke fixture field permissions').click();
    await expect(source).toHaveAttribute('data-value', '');
    await expect(target).toHaveAttribute('data-value', '');
    await expect(sourcePath.getByRole('alert')).toBeVisible();
    await expect(targetPath.getByRole('alert')).toBeVisible();
    await expect(sourceCard).not.toContainText('Anzahl');
    await expect(targetCard).not.toContainText('Anzahl');
    if (width < 500) await source.tap();
    else {
      await source.focus();
      await page.keyboard.press('Enter');
    }
    const sourceOptions = await transferOptions(source);
    await expect(
      sourceOptions.getByRole('option', { name: /Anzahl/u }),
    ).toHaveCount(0);
    await sourceOptions
      .getByRole('option', { name: 'Lager.Menge', exact: true })
      .click();
    await expect(source).toBeFocused();
    await chooseTransferOption(target, 'Menge');
    expect(await result()).toMatchObject({
      binding: { field: 'other' },
      sourceBinding: { field: 'other' },
    });
    await chooseTransferOption(source, 'Sparte · crmCompanies.industry');
    expect((await result()).source).toBe('crmCompanies.industry');
    await chooseTransferOption(source, 'Sparte · crmCompanies.city');
    expect((await result()).source).toBe('crmCompanies.city');
    expect(
      await form.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(3);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThan(3);
    expect(errors).toEqual([]);
    console.log('Verified mapping at', width);
    await page.goto('about:blank');
  }
} finally {
  await browser.close();
}
