import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';

const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [tailwind()],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    rollupOptions: {
      input: 'tests/playwright/office-beleg-commercial-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw new Error('Expected browser bundle');

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await page.route('**/*', (route) => route.abort());
  await page.setContent(
    '<!doctype html><html lang="de"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div></body></html>',
  );
  for (const asset of output.output) {
    if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(asset.source) });
    if (asset.type === 'chunk')
      await page.addScriptTag({ content: asset.code, type: 'module' });
  }
  await expect(page.getByText('69,99 EUR', { exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  const sources = page.getByRole('button', { name: 'Fundstellen anzeigen' });
  await expect(sources).toBeFocused();
  await page.keyboard.press('Space');
  await expect(
    page.getByText(/Zur Rechnungsposition · Rechnung-A/),
  ).toBeVisible();
  await expect(page.getByText(/Menge 4001/)).toBeVisible();
  for (const width of [375, 390]) {
    await page.setViewportSize({ width, height: 812 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.keyboard.press('Enter');
  await expect(
    page.getByText(/Zur Rechnungsposition · Rechnung-A/),
  ).toBeHidden();
  console.log(
    'R17-W4.1 mobile 375/390 px: keyboard disclosure and no horizontal overflow',
  );
} finally {
  await browser.close();
}
