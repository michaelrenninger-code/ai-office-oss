import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  await c('open').click();
  await c('voice').click();
  await expect(c('demo')).toBeVisible();
  await c('voice').click();
  await expect(c('demo')).toBeHidden();
  await c('example').nth(1).click();
  const wish = await c('field.wish').inputValue();
  await c('plan').click();
  await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
  const review = page.locator('[data-plan-review]');
  await review.locator('[data-slot=collapsible-trigger]').click();
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(200);
    const box = page.locator('.r14-plan [data-r9-part=plan]');
    expect((await box.boundingBox()).width).toBeGreaterThan(
      Math.min(600, width * 0.75),
    );
    expect(
      await box.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: 'storage/review-plan-' + width + '.png' });
  }
  const input = review.locator('textarea');
  await input.fill('Die Bestätigung wird überschrieben');
  await review.getByText('Korrektur vorschlagen').click();
  await expect(review).toContainText('Gegenprobe');
  const apply = review.getByText('Nur Anzeige übernehmen');
  await expect(apply).toBeVisible();
  await input.fill('Doppelt ausgeführt');
  await expect(apply).toHaveCount(0);
  await review.getByText('Korrektur vorschlagen').click();
  await expect(review).toContainText('Auslöser und Ziel');
  await input.fill('Unerlaubte Änderung');
  await review.getByText('Korrektur vorschlagen').click();
  await apply.click();
  const goals = page
    .locator('dialog .r-row')
    .filter({ hasText: 'Ergebnis' })
    .first();
  await expect(goals).toContainText('Anzeige');
  await expect(goals).not.toContainText('Nachverfolgung');
  await c('edit').click();
  await expect(c('field.wish')).toHaveValue(wish);
  await c('plan').click();
  await expect(goals).toContainText('Nachverfolgung');
}
