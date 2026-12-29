import { chooseTransferOption } from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(4500);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const root = page.locator('#ak9'),
    work = root.locator('.aWork'),
    nav = root.locator('[data-r9-control="AK9.field.s.view"]'),
    back = root.locator('.aTop [data-ak=return]');
  const ak = (k, id) =>
    root
      .locator('[data-ak="' + k + '"]' + (id ? '[data-v="' + id + '"]' : ''))
      .first();
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/'))
      writes.push(new URL(r.url()).pathname);
  });
  await page.locator('#work9').click();
  await ak('mark', 'M-82').click();
  await work.evaluate((n) => (n.scrollTop = n.scrollHeight));
  const y = await work.evaluate((n) => n.scrollTop);
  expect(y).toBeGreaterThan(0);
  await chooseTransferOption(nav, 'Suche');
  await ak('focus', 'M-83').click();
  await expect(work).toContainText('Position 02');
  await ak('proof').click();
  await expect(root.locator('.aContent')).toContainText('Originalbeleg');
  await ak('source').click();
  await expect(ak('mark', 'M-83')).toHaveAttribute('aria-pressed', 'true');
  await back.click();
  await expect(ak('source')).toBeFocused();
  await expect(root.locator('.aContent')).toContainText('Originalbeleg');
  await back.click();
  await expect(ak('proof')).toBeFocused();
  await expect(work).toContainText('Position 02');
  await back.click();
  await expect(ak('focus', 'M-83')).toBeFocused();
  await expect(nav).toHaveAttribute('data-value', 'Suche');
  await back.click();
  await expect(nav).toBeFocused();
  await expect(ak('mark', 'M-82')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => work.evaluate((n) => n.scrollTop)).toBe(y);
  await ak('start', '0').click();
  await back.click();
  await expect(ak('start', '0')).toBeFocused();
  await root.locator('.aTop [data-ak=config]').click();
  await back.click();
  await expect(root.locator('.aTop [data-ak=config]')).toBeFocused();
  expect(writes).toEqual([]);
  console.log(
    'RETURN nested search, order, original, source, action and configuration; focus and selection restored; scroll',
    y,
  );
}
