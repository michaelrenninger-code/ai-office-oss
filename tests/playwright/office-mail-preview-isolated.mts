// pnpm exec tsx tests/playwright/office-mail-preview-isolated.mts
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';

const bundle = await build({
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
      input: 'tests/playwright/office-mail-preview-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(bundle) || !('output' in bundle))
  throw Error('Expected single fixture');

const browser = await chromium.launch();
const origin = 'https://mail-preview.invalid/';
const requests: string[] = [];
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 820 },
    hasTouch: true,
  });
  page.on('pageerror', (error) => console.error(error));
  page.setDefaultTimeout(5000);
  await page.route('**/*', (route) => {
    if (route.request().url() === origin)
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="de"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body class="office-surface dark"><div id="root"></div></body></html>',
      });
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto(origin);
  for (const asset of bundle.output) {
    if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(asset.source) });
    if (asset.type === 'chunk')
      await page.addScriptTag({ content: asset.code, type: 'module' });
  }
  const exact = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const opener = exact('Fachchat öffnen');
  await opener.tap();
  await expect(page.locator('.chatPane12')).toBeFocused();
  await page.getByRole('textbox').fill('Leite nur die zweite Position weiter');
  await exact('Frage stellen').tap();
  const draft = page.locator('[data-mail-preparation]');
  await expect(draft).toContainText('Nur Position 02');
  await expect(draft).toBeFocused();
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(exact('Anhang prüfen')).toBeVisible();
    const overflow = await page
      .locator('.chatPane12, [data-mail-preparation]')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.scrollWidth - node.clientWidth),
      );
    expect(overflow).toEqual([0, 0]);
  }
  await exact('Anhang prüfen').tap();
  await expect(page.getByText('PDF · Seite 2')).toBeVisible();
  await exact('Zur Mail').tap();
  await expect(
    page.getByRole('heading', { name: 'Originalnachricht · M-82' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('heading', { name: 'Originalbeleg' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(draft).toBeFocused();
  await exact('Leserecht entziehen').tap();
  await expect(page.getByRole('alert')).toHaveText(/Quelle nicht freigegeben/u);
  await expect(draft).toHaveCount(0);
  await exact('Schließen').tap();
  await expect(opener).toBeFocused();
  expect(requests).toEqual([]);
  console.log(
    'Mail preview at 320, 390 and 1280 px: preparation, original, Escape, revocation and focus passed',
  );
} finally {
  await browser.close();
}
