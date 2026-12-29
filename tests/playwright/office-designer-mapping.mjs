import {
  chooseTransferOption,
  chooseTransferValue,
} from './transfer-select.ts';
import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  expect(
    (
      await (
        await page.request.get(origin + '/main/api/auth/get-session')
      ).json()
    ).user.email,
  ).toBe('admin@r14.invalid');
  const path = origin + '/main/api/systemSettings/officeFlows';
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const report = page.locator('[data-preview-check] [role="status"]');
  page.setDefaultTimeout(6000);
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  const probe = async (duplicate = false) => {
    const check = page.waitForResponse((r) => r.url() === path + '/audit');
    await reviewDraft(page, !duplicate);
    const checked = await check;
    if (duplicate) {
      expect((await checked.json()).data.map((f) => f.code)).toContain(
        'duplicateTarget',
      );
      await expect(c('test')).toHaveCount(0);
      return checked.request().postDataJSON();
    }
    await expect(report).toHaveCount(0);
    const pending = page.waitForResponse((r) => r.url() === path + '/preview');
    await c('test').click();
    const r = await pending;
    expect(r.status()).toBe(200);
    await expect(report).toBeVisible();
    return r.request().postDataJSON();
  };
  await c('open').click();
  await c('example').nth(1).click();
  await c('plan').click();
  await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
  const name = 'Lieferprüfung ' + randomUUID().slice(0, 8);
  await c('field.name').fill(name);
  const target = c('field.target');
  const source = c('field.mapping.0.from');
  const dest = c('field.mapping.0.id');
  await expect(target).toContainText('Bestellpositionen');
  await expect(target).toHaveAttribute('data-value', /^profile:/);
  const initial = await probe();
  expect(initial.kind).toBe('workflow');
  expect(initial.goals).toEqual(['O2', 'O5']);
  await c('field.w').getByText('Automatisierung').click();
  expect((await probe()).kind).toBe('automation');
  await page.getByText('Ergebnisse & Ziele', { exact: true }).click();
  await c('field.write').locator('[data-slot=collapsible-trigger]').click();
  await c('field.write')
    .getByRole('button', { name: 'Änderung vorschlagen' })
    .click();
  expect((await probe()).outputSettings.write).toBe('Änderung vorschlagen');
  await chooseTransferValue(target, '');
  await expect(report).toHaveCount(0);
  await c('next').click();
  await expect(target).toBeFocused();
  await chooseTransferOption(target, 'Bestellpositionen');
  await c('done').click();
  await expect(dest).toBeFocused();
  await chooseTransferOption(dest, 'Wunsch');
  expect((await probe()).mapping[0].binding.type).toBe('Datum');
  await chooseTransferOption(source, 'Bestellpositionen.Wunsch');
  expect((await probe()).mapping[0].source).toBe('Bestellpositionen.Wunsch');
  await c('map').click();
  await expect(report).toHaveCount(0);
  await c('next').click();
  await expect(c('field.mapping.1.from')).toBeFocused();
  await chooseTransferValue(
    c('field.mapping.1.from'),
    'Musterbeleg A-9.Wunschposition 02',
  );
  await chooseTransferOption(c('field.mapping.1.id'), 'Wunsch');
  expect((await probe(true)).mapping).toHaveLength(2);
  await c('unmap').last().click();
  expect((await probe()).mapping).toHaveLength(1);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await dest.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'storage/mapping-i01-' + width + '.png' });
    expect(
      await page
        .locator('[data-dev-mapping]')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(3);
  }
  await c('edit').click();
  await c('example').nth(2).click();
  await c('plan').click();
  await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
  await c('field.name').fill(name);
  await probe();
  await c('save').click();
  const saved = page.waitForResponse(
    (r) => r.url() === path && r.request().method() === 'POST',
  );
  await page.locator('[data-confirm-save]').click();
  const v = (await (await saved).json()).data;
  await expect(c('activate')).toBeVisible();
  await c('editor').click();
  await expect(page.locator('#flow-name')).toHaveValue(name);
  console.log(
    'MAPPING source, target, type, duplicate, 3 widths, editor V' + v.revision,
    v.flowId,
  );
}
