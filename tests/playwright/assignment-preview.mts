import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
const sample = await readFile(
  'client/pages/assignment-preview/preview.de.html.txt',
  'utf8',
);
const browser = await chromium.launch();
try {
  for (const width of [1280, 820, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const remote: string[] = [];
    page.on('request', (req) => remote.push(req.url()));
    await page.setContent(
      '<body style="margin:0"><iframe sandbox="allow-scripts" style="border:0;width:100%;height:100vh"></iframe></body>',
    );
    await page.locator('iframe').evaluate((frame: HTMLIFrameElement, html) => {
      frame.srcdoc = html;
    }, sample);
    const ui = page.frameLocator('iframe');
    const row = ui.locator('.item').first();
    await row.click();
    await expect(ui.locator('.whole')).toBeHidden();
    await expect(ui.locator('.context')).toBeVisible();
    if (width > 980) await row.dblclick();
    else await ui.locator('.openAll').click();
    await expect(ui.locator('.whole .letter')).toBeVisible();
    const grip = ui.locator('.whole .pull');
    if (width > 980) {
      const start = await grip.boundingBox();
      if (!start) throw new Error('Missing drag handle');
      await page.mouse.move(start.x + 55, start.y + 20);
      await page.mouse.down();
      await page.mouse.move(start.x + 100, start.y - 20, { steps: 5 });
      await expect(ui.locator('.whole')).toBeHidden();
      const target = await ui.locator('[data-drop="1"]').boundingBox();
      if (!target) throw new Error('Missing target');
      await page.mouse.move(target.x + 42, target.y + 26, { steps: 12 });
      await page.mouse.up();
      await expect(ui.locator('.choice h3')).toHaveText('Studio West');
    } else {
      await grip.click();
      await ui.locator('.hero .dest').click();
    }
    await expect(ui.locator('h1 small')).toHaveText('9');
    await ui.getByRole('button', { name: 'Nur Mail' }).click();
    await ui.locator('.confirm button').click();
    await expect(ui.locator('h1 small')).toHaveText('8');
    await ui.locator('.toast button').first().click();
    await expect(ui.locator('h1 small')).toHaveText('9');
    expect(remote).toEqual([]);
    await page.close();
    console.log(width, 'passed');
  }
} finally {
  await browser.close();
}
