import {
  interceptOfficePreferenceWrites,
  officePreferencePayload,
} from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const api = origin + '/main/api';
  const attempts = [];
  let allowedWrite;
  const confirmPreference = (matches) => {
    allowedWrite = matches;
    return page.waitForResponse((response) => {
      const input = officePreferencePayload(response.request(), api);
      return !!input && matches(input);
    });
  };
  const expectReceipt = async (response) => {
    const input = officePreferencePayload(response.request(), api);
    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual({
      data: { key: input.key, saved: true },
    });
  };
  page.setDefaultTimeout(5600);
  const c = (k) => page.locator('[data-control-id="' + k + '"]:visible');
  const stock = () => page.locator('#identity .backBtn').click();
  const open = async (area) => {
    await page.goto(origin + '/main/settings');
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('.home[data-area="' + area + '"]').click();
    await page.locator('.seg9 nav button').last().click();
  };
  const save = async () => {
    await page.locator('[data-r9-control="orient9.save"]:visible').click();
    await expect(page.locator('#feedback')).toContainText(
      'Entwurf gespeichert',
    );
  };
  const rename = async (value) => {
    await c('fold').first().click();
    await page.locator('#expanded input').fill(value);
  };
  const card = page.locator('[data-stock-entry]').filter({
    has: page.getByRole('heading', { name: 'Probe Ruhezeit', exact: true }),
  });
  await open(4);
  await stock();
  await c('addEntry').click();
  await rename('Probe Ruhezeit');
  await save();
  const url = page.url();
  await stock();
  await expect(card.locator('[data-control-id=archiveEntry]')).toBeDisabled();
  await card.locator('[data-control-id=copyEntry]').click();
  await expect(c('fold').first()).toContainText('Probe Ruhezeit Kopie');
  await save();
  const copied = page.url();
  expect(copied).not.toBe(url);
  await stock();
  await card.locator('[data-control-id=stockJump]').first().click();
  await expect(page).toHaveURL(url);
  await expect(page.locator('#expanded input')).toHaveValue('Probe Ruhezeit');
  await expect(page.locator('#steps [aria-current=step]')).toHaveCount(1);
  await stock();
  await page
    .locator('[data-stock-entry]')
    .filter({ hasText: 'Probe Ruhezeit Kopie' })
    .locator('[data-control-id=editEntry]')
    .click();
  await expect(page).toHaveURL(copied);
  await stock();
  const stopWrites = await interceptOfficePreferenceWrites(
    page,
    api,
    (route, input) => {
      if (input && allowedWrite?.(input)) {
        allowedWrite = undefined;
        return route.fallback();
      }
      attempts.push(route.request().url());
      return route.abort();
    },
  );
  try {
    await card.locator('[data-control-id=archiveEntry]').click();
    await card.getByText('Abbrechen').click();
    await expect(card).toBeVisible();
    await card.locator('[data-control-id=archiveEntry]').click();
    expect(attempts).toEqual([]);
    const archived = confirmPreference(({ key }) =>
      key.endsWith('.archive.4.1'),
    );
    await card.getByText('Archivierung bestätigen').click();
    await expectReceipt(await archived);
    await expect(card).toHaveCount(0);
    await page.reload();
    await stock();
    await expect(card).toHaveCount(0);
    await expect(page.locator('dialog')).toContainText('Probe Ruhezeit Kopie');
    await open(2);
    await page.locator('[data-id="accountName|email"]').click();
    const address = page.locator('#expanded input');
    const valid = await address.inputValue();
    await address.fill('ungueltig');
    await c('next').click();
    await expect(page.locator('#feedback')).toContainText(
      'gültige E-Mail-Adresse',
    );
    await address.fill(valid);
    await c('next').click();
    await expect(page.locator('#steps [aria-current=step]')).toContainText(
      'Dienste',
    );
    await page.locator('[data-id="rights|linkState"]').click();
    await page
      .locator('#expanded')
      .getByText('Trennen', { exact: true })
      .click();
    await page.locator('[data-r9-control="orient9.save"]:visible').click();
    await expect(
      page.getByRole('dialog', { name: 'Konto trennen?' }),
    ).toBeVisible();
    await page.getByText('Abbrechen', { exact: true }).click();
    await expect(
      page.getByRole('dialog', { name: 'Konto trennen?' }),
    ).toHaveCount(0);
    await page.locator('[data-r9-control="orient9.save"]:visible').click();
    await expect(
      page.getByRole('dialog', { name: 'Konto trennen?' }),
    ).toBeVisible();
    expect(attempts).toEqual([]);
    const disconnected = confirmPreference(
      ({ key, value }) =>
        /\.2\.1(?:\.[0-9a-f]{12})?$/.test(key) &&
        value?.Verbindung === 'Trennen',
    );
    await c('confirmSetting').click();
    await expectReceipt(await disconnected);
    await expect(page.locator('#feedback')).toContainText(
      'Entwurf gespeichert',
    );
    expect(attempts).toEqual([]);
  } finally {
    await stopWrites();
  }
}
