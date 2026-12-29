import { expect } from '@playwright/test';
export default async function ({ page }) {
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:14914');
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await page.locator('[data-r9-control="Audit10.open"]:visible').click();
  const release = page.locator('[data-release=Auditor]');
  await expect(release).toBeVisible({ timeout: 30000 });
  await expect(release.locator('.kr-line')).toHaveCount(1);
  await release.getByRole('button', { name: 'Übersicht', exact: true }).click();
  const channels = release
    .locator('.kr-line')
    .filter({ hasText: 'Mindestens einen Kanal' });
  const before = await channels.count();
  expect(before).toBeGreaterThan(1);
  await expect(
    release.locator('.kr-line').filter({ hasText: 'Diktat im Fachchat' }),
  ).toContainText('Diktierdienst');
  const first = channels.first();
  await first.getByText('In der App', { exact: true }).click();
  await first.getByText('E-Mail', { exact: true }).click();
  await expect(first.locator('[aria-pressed=true]')).toHaveCount(2);
  await first.getByText('Bestätigen').click();
  await expect(first).toContainText('In der App, E-Mail');
  await release.locator('[data-final-release][data-reviewed=false]').click();
  await release.locator('[data-final-release][data-reviewed=true]').click();
  await expect(channels).toHaveCount(before - 1);
  await page.locator('[data-audit10=run]').click();
  await expect(channels).toHaveCount(before - 1, { timeout: 30000 });
}
