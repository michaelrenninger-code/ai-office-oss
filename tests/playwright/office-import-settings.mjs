import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(5000);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT') writes.push(r.method());
  });
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    new URL(page.url()).origin + '/main/api',
    writes,
  );
  const c = (k) => page.locator('[data-control-id="' + k + '"]');
  await c('help').click();
  const file = c('import');
  await expect(file).toBeDisabled();
  await page.getByLabel('Eigene Sicherung als neue Entwürfe laden').check();
  const payload = {
    version: 1,
    profile: 'Firma Nord',
    settings: {
      4.1: { 'Name des Eintrags': 'Kurzprobe', 'Ruhezeit ab': '22:00' },
    },
  };
  const upload = async (data) =>
    file.setInputFiles({
      name: 'probe.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    });
  for (const bad of [
    { ...payload, profile: 'Fremdes Profil' },
    { ...payload, settings: { 4.1: { 'Ruhezeit ab': '26:12' } } },
    {
      ...payload,
      settings: { 4.1: { 'Name des Eintrags': 'system.settings.auditor' } },
    },
    { ...payload, settings: { 1.1: { Schlüssel: 'Platzhalter' } } },
  ]) {
    await upload(bad);
    await expect(page.locator('dialog')).toContainText(
      'Keine Entwürfe übernommen',
    );
    await expect(c('confirmImport')).toHaveCount(0);
  }
  await upload(payload);
  await page.locator('dialog').getByText('Abbrechen').click();
  await expect(c('confirmImport')).toHaveCount(0);
  await upload(payload);
  await c('confirmImport').click();
  await expect(page.locator('dialog')).toContainText('1 Entwürfe');
  await page.keyboard.press('Escape');
  await page.locator('.home[data-area="4"]').click();
  await page.locator('.seg9 nav button').last().click();
  await page.locator('#identity .backBtn').click();
  const card = page
    .locator('[data-stock-entry]')
    .filter({ hasText: 'Kurzprobe · Import' });
  await expect(card).toHaveCount(1);
  await card.getByText('Ruhezeit ab · 22:00').click();
  await expect(page.locator('#expanded')).toHaveCount(1);
  await stopWrites();
  expect(writes).toEqual([]);
}
