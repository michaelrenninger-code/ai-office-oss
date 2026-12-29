import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(4500);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/'))
      writes.push(new URL(r.url()).pathname);
  });
  await page.locator('#work9').click();
  const root = page.locator('#ak9'),
    panel = root.locator('.aContent');
  const ak = (k, id) =>
    root
      .locator('[data-ak="' + k + '"]' + (id ? '[data-v="' + id + '"]' : ''))
      .first();
  const mark = (id) => ak('mark', id).click();
  const path = panel.locator('.aPath');
  await mark('M-82');
  await expect(path).toContainText('K-17');
  const selected = await path.innerText();
  await expect(ak('open', 'M-82').locator('..').locator('i')).toHaveAttribute(
    'title',
    'Ungelesen',
  );
  await ak('open', 'M-82').click();
  await mark('M-82');
  expect(await path.innerText()).toBe(selected);
  await mark('M-82');
  await ak('open', 'M-83').click();
  await expect(root.locator('.aWork')).toContainText(
    'Ausgewählt ist M-82. Geöffnet ist M-83.',
  );
  expect(await path.innerText()).toBe(selected);
  await mark('M-83');
  await expect(path).toHaveCount(0);
  await expect(panel.locator('tbody')).toHaveCount(0);
  await mark('M-82');
  await expect(path).toContainText('K-42');
  await mark('M-83');
  for (const id of ['M-84', 'M-85', 'M-86']) {
    await mark(id);
    await expect(panel).toContainText('Rückfrage');
    await expect(panel.locator('tbody')).toHaveCount(0);
    await expect(root.locator('[data-ak=commit]')).toHaveCount(0);
    await mark(id);
  }
  expect(writes).toEqual([]);
  console.log(
    'T27 T29 M-82 selected/unread and opened same source, M-83 K-42, multi selection isolated, M-84 through M-86 all require confirmation; no writes',
  );
}
