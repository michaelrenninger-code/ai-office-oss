import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(7500);
  const saved = [];
  await page.route('**/systemSettings/officeFlows', (r) => {
    if (r.request().method() === 'POST') {
      saved.push('unexpected');
      return r.abort();
    }
    return r.continue();
  });
  const act = (k) => page.locator('#f7 [data-f7="' + k + '"]');
  await page.locator('.home[data-area="0"]').click();
  await page.locator('[data-r9-control="existing"]').nth(1).click();
  await page
    .locator('.record8')
    .filter({ hasText: 'Terminänderung prüfen' })
    .first()
    .locator('[data-f7="flow"]')
    .click();
  await act('next').click();
  await expect(act('tab').nth(1)).toHaveAttribute('aria-pressed', 'true');
  const rows = page.locator('[data-step-id]');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText('Auftragsprüfung');
  const summary = rows
    .first()
    .locator(':scope > [data-slot=collapsible-trigger]');
  await summary.click();
  await expect(rows.first()).toHaveAttribute('data-open', '');
  await summary.click();
  await expect(rows.first()).not.toHaveAttribute('data-open', '');
  await act('add').click();
  await expect(rows.nth(3)).toHaveAttribute('data-open', '');
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('#sheet7').evaluate((el) => (el.scrollTop = 0));
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'storage/matched-step-' + width + '.png' });
    console.log('SHEET', width, await page.locator('#sheet7').boundingBox());
    expect(
      await page
        .locator('#sheet7')
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(2);
  }
  await act('peek').click();
  await expect(page.locator('.rail7')).toContainText('2 Tage');
  await expect(page.locator('#sheet7')).toBeHidden();
  await act('peek').click();
  await expect(page.locator('#sheet7')).toBeVisible();
  await act('close').click();
  await expect(page.locator('.bottom7')).toContainText(
    'Ungesicherte Änderungen verwerfen?',
  );
  await act('no').click();
  await expect(rows).toHaveCount(5);
  await act('close').click();
  await act('yes').click();
  expect(saved).toEqual([]);
  await expect(page.locator('.home[data-area="0"]')).toBeVisible();
}
