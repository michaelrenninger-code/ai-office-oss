import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { compile } from 'tailwindcss';

test('light backgrounds preserve selection, file controls and the dark fallback after Tailwind compilation', async ({
  page,
}) => {
  const text = await readFile(
    new URL('../../client/styles.css', import.meta.url),
    'utf8',
  );
  const start = text.lastIndexOf(
    '@theme inline',
    text.indexOf('--office-bg-background:'),
  );
  const end = text.indexOf(
    "\n:root:not(.dark) [class~='bg-foreground']",
    start,
  );
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const compiler = await compile(
    '@theme inline { --color-primary: var(--primary); --color-transparent: transparent; }\n' +
      text.slice(start, end) +
      '\n@tailwind utilities;',
  );
  const css = compiler.build([
    'bg-primary',
    'selection:bg-primary',
    'file:bg-transparent',
  ]);
  expect(css).not.toMatch(
    /::(?:selection|file-selector-button):(?:not|where)\(/,
  );
  await page.setContent(
    '<main class="bg-primary selection:bg-primary">Example</main><input type="file" class="file:bg-transparent">',
  );
  await page.addStyleTag({
    content:
      ':root {--primary: black; --background: white; --ai-office-bg-strength: 50%;}\n' +
      css,
  });
  const sample = (dark: boolean) =>
    page.evaluate((dark) => {
      document.documentElement.classList.toggle('dark', dark);
      const main = document.querySelector('main')!;
      const rgb = (color: string) => {
        const c = document.createElement('canvas').getContext('2d')!;
        c.fillStyle = color;
        c.fillRect(0, 0, 1, 1);
        return Array.from(c.getImageData(0, 0, 1, 1).data);
      };
      return [
        rgb(getComputedStyle(main).backgroundColor),
        rgb(getComputedStyle(main, '::selection').backgroundColor),
        rgb(
          getComputedStyle(
            document.querySelector('input')!,
            '::file-selector-button',
          ).backgroundColor,
        ),
      ];
    }, dark);
  const light = await sample(false);
  expect(light[0][0]).toBeGreaterThan(125);
  expect(light[0][0]).toBeLessThan(130);
  expect(light[1]).toEqual(light[0]);
  expect(light[2][3]).toBe(0);
  expect(await sample(true)).toEqual([
    [0, 0, 0, 255],
    [0, 0, 0, 255],
    [0, 0, 0, 0],
  ]);
  expect(await sample(false)).toEqual(light);
});
