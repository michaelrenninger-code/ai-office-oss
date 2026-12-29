import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local test environment required');
  await page.goto(origin + '/main/settings');
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  await page.locator('[data-area="1"]').click();
  await page.locator('.seg9 nav button').last().click();
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [768, 950],
  ]) {
    await page.setViewportSize({ width, height });
    const bottom = page.locator('#foot');
    await expect(bottom.getByText('Übernehmen')).toBeDisabled();
    if (width > 740) await page.locator('#identity .backBtn').click();
    else {
      await expect(bottom).toBeVisible();
      await bottom.getByText('Alle Einträge').click();
    }
    await expect(page.locator('dialog')).toContainText('Kopieren');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
    if (width > 740)
      await page.locator('[data-r9-control="orient9.work"]').click();
    else
      await page
        .locator('[data-r9-part="identity"]')
        .getByText('Vorschau')
        .click();
    await expect(page.locator('dialog')).toContainText('Arbeitsvorschau');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
    expect(
      await page
        .locator('.office-surface')
        .evaluate((n) => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(2);
    await page.screenshot({ path: 'storage/mobile-check-' + width + '.png' });
  }
}
