import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const home = origin + '/main/settings';
  const control = (k) => page.locator('[data-r9-control="' + k + '"]');
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await control('search').click();
  await control('findText').fill('fehlt-absichtlich-119920');
  await expect(page.locator('#hits')).toHaveText('Keine Treffer.');
  await control('findText').fill('Fachchat');
  const hit = control('find').first();
  const name = await hit.locator('b').textContent();
  await hit.click();
  await expect(page.locator('#flow-name')).toHaveValue(name);
  await page.goto(home);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await control('search').click();
  await expect(control('findText')).toHaveValue('');
  await control('findText').fill('Ruhezeit');
  await control('findArea').filter({ hasText: 'Mitteilungen' }).click();
  await expect(page).toHaveURL(/area=4/);
  await page.goto(home);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await control('help').click();
  await expect(page.locator('dialog h2')).toHaveText('Offline arbeiten');
  await expect(control('import')).toBeDisabled();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    control('export').click(),
  ]);
  try {
    const data = JSON.parse(await readFile(await download.path(), 'utf8'));
    expect(data.profile).toBe('Firma Nord');
    expect(Object.keys(data).sort()).toEqual([
      'profile',
      'settings',
      'version',
    ]);
    expect(JSON.stringify(data.settings)).not.toMatch(
      /schlüssel|token|password|passwort|secret|credential|zugangsdaten|Firma Süd/iu,
    );
    expect(Object.keys(data.settings).length).toBeGreaterThan(0);
    await expect(page.locator('dialog [role="status"]')).toContainText(
      'Download angefordert',
    );
  } finally {
    await download.delete();
  }
  await control('dismiss').click();
  await expect(page.locator('dialog')).toHaveCount(0);
}
