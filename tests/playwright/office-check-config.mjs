import { chooseTransferValue } from './transfer-select.ts';
import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(5000);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('/preferences/'))
      writes.push(r.method());
  });
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    origin + '/main/api',
    writes,
  );
  await page.locator('#work9').click();
  await page.locator('#ak9 [data-ak=config]').first().click();
  const f = (k) => page.locator('[data-r9-control="AK9.field.c.' + k + '"]');
  const go = (n) =>
    chooseTransferValue(
      page.locator('[data-r9-control="AK9.field.s.config"]'),
      String(n),
    );
  const issue = (k) => page.locator('[data-preview-issue="' + k + '"]');
  const apply = (k) => issue(k).getByRole('button', { name: /In den Entwurf/ });
  await go(4);
  await f('minutes').fill('950');
  const q = issue('minutes').getByRole('textbox');
  for (const text of [
    '500 Minuten',
    '-1 Minute',
    '45 Minuten oder 30 Minuten',
    '45 Minuten und versenden',
  ]) {
    await q.fill(text);
    await expect(apply('minutes')).toBeDisabled();
  }
  await q.fill('Kannst du 45 Minuten einstellen?');
  await apply('minutes').click();
  await expect(f('minutes')).toHaveValue('45');
  await f('minutes').fill('481');
  await q.fill('2 Stunden');
  await apply('minutes').click();
  await expect(f('minutes')).toHaveValue('120');
  await go(7);
  await page
    .locator('[data-preview-config] [data-slot=collapsible-trigger]')
    .filter({ hasText: 'Firma und Kontakt' })
    .click();
  await f('addrB').fill((await f('addr').inputValue()).toUpperCase());
  await f('validTo').fill('2020-01-01');
  await go(2);
  await expect(issue('addrB')).toBeVisible();
  await expect(apply('addrB')).toHaveCount(0);
  await issue('validTo').getByText('Zum Feld').click();
  await expect(f('validTo')).toBeFocused();
  await go(2);
  await f('model').uncheck();
  await apply('ocr').click();
  await expect(f('ocr')).not.toBeChecked();
  await go(3);
  await f('storage').uncheck();
  await go(8);
  await f('autoFile').check();
  await apply('autoFile').click();
  await expect(f('autoFile')).not.toBeChecked();
  await go(5);
  await f('days').fill('5');
  await go(9);
  await f('retention').fill('2');
  await apply('days').click();
  await expect(f('days')).toHaveValue('1');
  await go(9);
  await expect(f('retention')).toHaveValue('2');
  await stopWrites();
  expect(writes).toEqual([]);
}
