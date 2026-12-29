import { expect } from '@playwright/test';
export default async function ({ page }) {
  page.setDefaultTimeout(4000);
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:13914');
  const c = (k) => page.locator('[data-r9-control="' + k + '"]:visible'),
    home = page.locator('.home[data-area="0"]');
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await c('profile').click();
  await expect(
    page.locator('[data-r9-control="F7.field.signature"]'),
  ).toBeAttached();
  await c('orient9.exit').click();
  await c('pathMenu').click();
  await expect(page.locator('dialog[open]')).toContainText('Navigation');
  await c('goArea').and(page.locator('[data-id="4"]')).click();
  await expect(c('orient9.0')).toHaveAttribute('aria-pressed', 'true');
  await c('orient9.1').click();
  await expect(page.locator('.quiet8')).toBeVisible();
  await c('orient9.0').click();
  await expect(page.locator('.quiet8')).toHaveCount(0);
  await expect(
    page.locator('[data-r9-control="F7.field.days"]'),
  ).toBeAttached();
  await c('orient9.exit').click();
  await c('search').click();
  await c('findText').fill('Fehlt-9000');
  await expect(page.locator('#hits')).toHaveText('Keine Treffer.');
  await c('findText').fill('Fachchat');
  await expect(c('find').first()).toBeVisible();
  await page.keyboard.press('Escape');
  for (let i = 0; i < 3; i++) {
    await home.click();
    await c('new').nth(i).click();
    await expect(page.locator('#flow-name')).toHaveValue('');
    await page.locator('[data-f7=close]').click();
    await home.click();
    await c('existing').nth(i).click();
    await page.locator('[data-f7=legacyList]').click();
    await expect(page.locator('[data-library]')).toBeVisible();
    await c('area').click();
    await expect(c('new')).toHaveCount(3);
    await c('root').click();
    await expect(home).toBeVisible();
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await home.click();
  await c('existing').first().click();
  await page.locator('[data-f7=legacyList]').click();
  await c('pathMenu').click();
  await c('goRoot').click();
  await expect(home).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}
