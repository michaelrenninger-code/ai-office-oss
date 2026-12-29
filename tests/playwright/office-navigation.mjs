import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  await page.goto(origin + '/main/settings');
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await page.locator('[data-control-id="search"]').click();
  await page.getByRole('searchbox').fill('Agenten & Wissen');
  await page
    .locator('#hits button')
    .filter({ hasText: 'KI & Modelle' })
    .click();
  const first = page
    .locator('#sheet7 .bar7')
    .filter({ hasText: 'Auftragsprüfung' })
    .first();
  await first.locator('[data-f7="agentCopy"]').click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Auftragsprüfung Kopie',
  );
  for (const key of ['tools', 'skills', 'model', 'rights']) {
    const control = page.locator('[data-field8="' + key + '"]');
    await expect(
      control.locator('[data-slot=collapsible-trigger]'),
    ).toContainText(key === 'model' ? 'Bitte wählen' : 'Keine');
    await expect(
      control.locator('button[aria-pressed=true]:not([data-id=""])'),
    ).toHaveCount(key === 'model' ? 1 : 0);
  }
  await expect(page.locator('[data-k=pdf]')).not.toBeChecked();
  await page.locator('#f7 [data-f7=close]').click();
  await expect(page.locator('[data-control-id="tile"]')).toHaveCount(9);
  await page.locator('[data-control-id="chat"]').click();
  await page
    .locator('dialog')
    .getByText('E-Mails befragen', { exact: true })
    .click();
  await expect(page.locator('dialog [data-trial]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('[data-area="6"]').click();
  await page.locator('button.r14-manage').click();
  await expect(page.locator('dialog a').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('[data-o="exit"]').click();
  await page.locator('[data-area="2"]').click();
  const services = page.locator('[data-field8="services"]');
  await services.locator('[data-slot=collapsible-trigger]').click();
  const mail = services.getByRole('button', { name: 'Mail', exact: true });
  await expect(mail).toHaveAttribute('aria-pressed', 'true');
  await mail.click();
  await expect(mail).toHaveAttribute('aria-pressed', 'false');
  await mail.click();
  await expect(mail).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.locator('[data-o="profile"]')).toContainText('Firma Nord');
  await expect(
    services.locator('[data-slot=collapsible-trigger]'),
  ).toContainText('Mail');
}
