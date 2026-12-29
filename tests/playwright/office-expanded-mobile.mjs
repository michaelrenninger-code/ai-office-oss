import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture only');
  page.setDefaultTimeout(6000);
  for (const i of [1, 2, 3, 4, 5, 7, 8]) {
    await page.goto(origin + '/main/settings?area=' + i + '&topic=1');
    const rows = page.locator('#bodybox .reveal');
    await rows.first().waitFor();
    const ids = await rows.evaluateAll((a) => a.map((e) => e.dataset.id));
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [768, 950],
    ]) {
      await page.setViewportSize({ width, height });
      for (const id of ids) {
        const row = page.locator('.reveal[data-id="' + id + '"]');
        if ((await row.getAttribute('aria-expanded')) !== 'true')
          await row.click();
        const panel = page.locator('#expanded');
        await expect(panel).toBeVisible();
        const overflow = await panel.evaluate((e) =>
          [e, e.closest('#bodybox'), e.closest('.office-surface')].map(
            (n) => n.scrollWidth - n.clientWidth,
          ),
        );
        expect(Math.max(...overflow)).toBeLessThanOrEqual(2);
        console.log('WIDTH', i, id, width, ...overflow);
      }
    }
  }
}
