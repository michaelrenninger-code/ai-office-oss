// Run only against one isolated B7-U output folder. Keep all images local.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const folder = process.argv[2];
if (!folder) throw new Error('Provide the synthetic B7-U screenshot directory');
const files = (await readdir(folder, { withFileTypes: true }))
  .filter(
    (file) =>
      file.isFile() &&
      /^[a-z]+(?:-[a-z0-9]+)*\.png$/u.test(file.name) &&
      file.name !== 'contact-sheet.png',
  )
  .map((file) => file.name)
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
if (!files.length || files.length > 120)
  throw new Error('Expected 1–120 synthetic screenshots');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 800 },
  });
  await page.route('**/*', (route) => route.abort());
  await page.setContent(
    '<style>body{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;font:16px system-ui}figure{margin:0;border:1px solid;padding:4px}img{width:100%;height:230px;object-fit:contain}</style>',
  );
  for (const name of files) {
    const src =
      'data:image/png;base64,' +
      (await readFile(join(folder, name))).toString('base64');
    await page.evaluate(
      async ({ name, src }) => {
        const figure = globalThis.document.createElement('figure');
        const caption = globalThis.document.createElement('figcaption');
        const image = new globalThis.Image();
        image.src = src;
        await image.decode();
        caption.textContent =
          name.slice(0, -4) +
          ' · ' +
          image.naturalWidth +
          ' × ' +
          image.naturalHeight;
        figure.append(image, caption);
        globalThis.document.body.append(figure);
      },
      { name, src },
    );
  }
  await page.screenshot({
    path: join(folder, 'contact-sheet.png'),
    fullPage: true,
  });
} finally {
  await browser.close();
}
