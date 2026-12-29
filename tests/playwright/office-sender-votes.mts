import { writeFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
const built = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind({ optimize: false }),
    {
      name: 'synthetic-sender-list',
      resolveId(id) {
        if (id === 'sample') return '\0sample';
      },
      load(id) {
        if (id === '\0sample')
          return `import '/client/styles.css';
import {createElement as el} from 'react';
import {createRoot} from 'react-dom/client';
import {SenderTrial} from '/client/components/crm/sender-vote.tsx';
import {mailReviewCopy} from '/client/locales/crm/mail-review.ts';
const text=key=>mailReviewCopy.de[key];
createRoot(document.getElementById('root')).render(el('main',{className:'mx-auto my-4 grid max-w-2xl gap-3 rounded-xl border bg-card p-4 shadow-sm'},el('h1',{className:'font-semibold text-lg'},text('title')),el('p',{className:'text-sm text-muted-foreground'},text('trial')),el(SenderTrial,{text})))`;
      },
    },
  ],
  esbuild: { jsx: 'automatic', jsxDev: false },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    rollupOptions: { input: 'sample', output: { inlineDynamicImports: true } },
  },
});
if (Array.isArray(built) || !('output' in built)) throw Error('Missing build');
const html =
  '<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data:; font-src data:"><title>Absender prüfen · Test</title><div id="root"></div>' +
  built.output
    .map((f) =>
      f.type === 'chunk'
        ? '<script>' + f.code.replaceAll('</script', '<\\/script') + '</script>'
        : f.fileName.endsWith('.css')
          ? '<style>' + String(f.source) + '</style>'
          : '',
    )
    .join('') +
  '</html>';
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('download', () => errors.push('download'));
  await page.route('**/*', (r) => {
    errors.push(r.request().url());
    return r.abort();
  });
  for (const width of [320, 390, 1100]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 800 });
    await page.setContent(html);
    const articles = page.getByRole('article');
    await expect(articles).toHaveCount(7);
    await expect(page.getByText('Deine Entscheidung')).toHaveCount(4);
    const send = page.getByRole('button', { name: 'Jetzt übermitteln' });
    await expect(send).toBeDisabled();
    await expect(send).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    const at = (name: string) =>
      page.getByRole('article', { name: name + '@example.test', exact: true });
    for (const name of ['sicher', 'ausnahme'])
      await expect(at(name).getByRole('button')).toHaveCount(0);
    const first = at('streit').getByRole('button', {
      name: 'Spam',
      exact: true,
    });
    await first.press('Space');
    const keep = at('jackpot').getByRole('button', { name: 'Kein Spam' });
    await keep.press('Enter');
    await expect(keep).toHaveAttribute('aria-pressed', 'true');
    await expect(send).toBeInViewport();
    await send.click();
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByRole('listitem').last()).toContainText('Kein Spam');
    await page.getByRole('button', { name: 'Korrigieren' }).click();
    await first.click();
    await keep.click();
    await expect(send).toBeDisabled();
    await page.goto('about:blank');
  }
  expect(errors).toEqual([]);
  if (process.env.SENDER_SAMPLE_HTML)
    await writeFile(process.env.SENDER_SAMPLE_HTML, html);
  console.log(
    '7 synthetic senders · 320/390/1100 · keyboard, correction and undo · no requests or downloads',
  );
} finally {
  await browser.close();
}
