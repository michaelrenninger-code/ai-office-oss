import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  await page.goto(origin + '/main/settings');
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  await page.locator('.home[data-area="0"]').click();
  for (let i = 0; i < 3; i++) {
    await page.locator('[data-r9-control="existing"]').nth(i).click();
    const sheet = page.locator('#sheet7');
    await expect(sheet.locator('.record8').first()).toBeVisible();
    await sheet.locator('[data-f7="flow"]').first().click();
    const name = page.locator('#flow-name');
    const initial = await name.inputValue();
    await expect(name).toBeVisible();
    for (let n = 0; n < 5; n++) {
      const tab = page.locator('.tabs7 [data-f7="tab"]').nth(n);
      await tab.click();
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
      if (n === 1) await expect(page.locator('#flow-steps')).toBeVisible();
      if (n === 2)
        await expect(
          page.getByText('Ergebnisziele', { exact: true }),
        ).toBeVisible();
      if (n === 3) {
        await page.getByText('Entwurf prüfen', { exact: true }).click();
        await expect(
          page.getByText('Entwurfsprüfung', { exact: true }),
        ).toBeVisible();
      }
      if (n === 4) {
        await page
          .getByRole('button', { name: /Stand öffnen/ })
          .first()
          .click();
        await expect(name).toHaveValue(initial);
      }
    }
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({
        width,
        height: width === 320 ? 640 : width === 390 ? 844 : 680,
      });
      await page.screenshot({
        path: 'storage/flow' + i + '-' + width + '.png',
      });
      await expect(page.locator('[data-f7="save"]')).toBeVisible();
      expect(
        await sheet.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(2);
    }
    await page.getByRole('button', { name: 'Abbrechen' }).click();
    await page.locator('.return8').click();
  }
}
