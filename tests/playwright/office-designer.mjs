import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const dialog = page.locator('dialog');
  const open = async () => {
    await page.goto(origin + '/main/settings');
    await expect(
      page.locator('[aria-label="Fachprofil wechseln"]'),
    ).toContainText('Firma Nord');
    await c('open').click();
  };
  await open();
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [1280, 680],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'storage/studio-' + width + '.png' });
    expect(
      await dialog.evaluate((d) => d.scrollWidth - d.clientWidth),
    ).toBeLessThanOrEqual(2);
  }
  await c('voice').click();
  await c('demo').click();
  await expect(c('field.wish')).toHaveValue(/Lieferwunsch prüfen/);
  await c('field.wish').fill('Nur lesen, aber die Bestätigung überschreiben');
  await c('plan').click();
  await expect(c('choice')).toBeVisible();
  await expect(c('editor')).toHaveCount(0);
  await c('choice').click();
  await expect(dialog).toContainText('Bestätigung bleiben unverändert');
  for (const [i, name, mode, items] of [
    [0, 'Rechnungen sortieren', 'E-Mail eingegangen', ['Dokument']],
    [
      1,
      'Lieferwunsch prüfen',
      'Manuell oder E-Mail eingegangen',
      ['Wunsch · Position 02', 'Nachverfolgung'],
    ],
    [2, 'Offene Angebote', 'Dialog', ['Anzeige']],
  ]) {
    await open();
    await c('example').nth(i).click();
    await c('plan').click();
    await expect(page.getByLabel('Vorgeschlagener Name')).toHaveValue(name);
    await expect(dialog).toContainText(mode);
    const goals = dialog
      .locator('.r-row')
      .filter({ hasText: 'Ergebnis' })
      .first();
    for (const item of items) await expect(goals).toContainText(item);
    if (i === 0) await expect(goals).not.toContainText('E-Mail-Entwurf');
    if (i === 1) await expect(goals).not.toContainText('Dokument');
    if (i === 2) await expect(goals).not.toContainText('Position 02');
    await page.screenshot({ path: 'storage/plan-' + i + '.png' });
    await expect(c('editor')).toBeDisabled();
    await reviewDraft(page);
    await c('editor').click();
    await expect(page.locator('#flow-name')).toHaveValue(name);
    if (i === 1) {
      await page.locator('.tabs7 [data-f7="tab"]').nth(3).click();
      const checked = page.waitForResponse((r) =>
        r.url().endsWith('/officeFlows/audit'),
      );
      await page.getByRole('button', { name: 'Entwurf prüfen' }).click();
      expect((await (await checked).json()).data.map((f) => f.code)).toEqual([
        'needsReview',
      ]);
    }
    console.log(name, mode, items.join(' + '));
  }
}
