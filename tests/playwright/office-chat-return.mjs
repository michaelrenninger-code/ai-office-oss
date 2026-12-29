import { chooseTransferOption } from './transfer-select.ts';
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
    work = root.locator('.aWork'),
    chat = root.locator('.bubble12'),
    nav = root.locator('[data-r9-control="AK9.field.s.view"]');
  const ak = (k) => chat.locator('[data-ak="' + k + '"]').first();
  await work.locator('[data-ak=mark][data-v="M-82"]').click();
  const node = await work.elementHandle();
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [768, 950],
    [1024, 680],
    [1200, 599],
    [1280, 720],
    [1440, 840],
  ]) {
    await page.setViewportSize({ width, height });
    await work.evaluate((el) => (el.scrollTop = 42));
    const snap = () =>
      work.evaluate((el, node) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return {
          same: el === node,
          body: el.innerHTML,
          scroll: el.scrollTop,
          x,
          y,
          width,
          height,
        };
      }, node);
    const before = await snap();
    const verify = async () => {
      const live = await snap();
      expect(live.same).toBe(true);
      expect(live.body === before.body).toBe(true);
      expect({ ...live, body: null }).toEqual({ ...before, body: null });
    };
    const trigger = root.locator('.aNav [data-ak=view][data-v="16"]');
    const direct = await trigger.isVisible();
    if (direct) await trigger.click();
    else await chooseTransferOption(nav, 'Fachchat');
    await expect(chat).toBeVisible();
    await expect(root.locator('.aRoot')).toHaveJSProperty('inert', true);
    await verify();
    await ak('tip').click();
    await ak('ask').click();
    await expect(chat.locator('.aResult')).toContainText('4711');
    await expect(chat.locator('.aResult')).toContainText('6 t offen');
    await verify();
    await ak('proof').click();
    await expect(chat.locator('h2:visible')).toContainText('Originalbeleg');
    await verify();
    await ak('return').click();
    await expect(chat.locator('.chatPane12')).toBeFocused();
    await expect(chat.locator('.chatPane12')).toHaveJSProperty('scrollTop', 0);
    await expect(chat.locator('.aResult:visible')).toContainText('6 t offen');
    await verify();
    await ak('collapse12').click();
    await expect(chat).toHaveCount(0);
    await expect(root.locator('.aRoot')).toHaveJSProperty('inert', false);
    await expect(direct ? trigger : nav).toBeFocused();
    await verify();
    console.log(
      'T76',
      width,
      height,
      'same work node, content, scroll, geometry and focus; 4711, 6 t, proof, return',
    );
  }
  expect(writes).toEqual([]);
}
