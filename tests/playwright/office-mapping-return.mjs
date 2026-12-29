import {
  chooseTransferOption,
  chooseTransferValue,
} from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(4000);
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const path = origin + '/main/api/systemSettings/officeFlows';
  const before = await (await page.request.get(path)).json();
  const writes = [];
  page.on('request', (req) => {
    if (req.url() === path && req.method() !== 'GET') writes.push(req.method());
  });
  for (const theme of ['light', 'dark']) {
    await page.evaluate(
      (t) => localStorage.setItem('nocobase:main:theme:color-scheme', t),
      theme,
    );
    await page.reload();
    await expect(
      page
        .locator(
          '.office-surface' + (theme === 'dark' ? '.dark' : ':not(.dark)'),
        )
        .first(),
    ).toBeVisible();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 740 });
      await c('open').click();
      await c('example').nth(1).click();
      await c('plan').click();
      const section = page.locator('.kr-details');
      await section.locator(':scope > [data-slot=collapsible-trigger]').click();
      await c('field.name').fill('Ungesichert ' + width);
      await c('map').click();
      const src = c('field.mapping.1.from'),
        dest = c('field.mapping.1.id');
      const value = 'Musterbeleg A-9.Wunschposition 02';
      await chooseTransferValue(src, value);
      await chooseTransferOption(dest, 'Wunsch');
      const btn = page
        .locator('[data-dev-mapping] fieldset')
        .nth(1)
        .getByRole('button', { name: 'Beleg ansehen' });
      const dialog = page.getByRole('dialog', { name: 'Wunschposition 02' });
      for (const keyboard of [false, true]) {
        await btn.evaluate((el) =>
          el.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
        await btn.focus();
        const scroll = () =>
          btn.evaluate((el) => {
            const out = [];
            for (let n = el; n; n = n.parentElement) out.push(n.scrollTop);
            return out;
          });
        const top = await scroll();
        expect(Math.max(...top)).toBeGreaterThan(0);
        if (keyboard) await btn.press('Enter');
        else await btn.click();
        await expect(dialog).toContainText('Seite 2 · Position 02');
        if (keyboard) await page.keyboard.press('Escape');
        else await dialog.getByRole('button').click();
        await expect(dialog).toHaveCount(0);
        await expect(btn).toBeFocused();
        await expect.poll(scroll).toEqual(top);
        await expect(section).toHaveAttribute('data-open', '');
        await expect(src).toHaveAttribute('data-value', value);
        await expect(dest).toContainText('Wunsch');
        await expect(dest).toHaveAttribute('data-value', /^profile:/);
        await expect(c('field.name')).toHaveValue('Ungesichert ' + width);
        await expect(page.locator('#dev12')).toContainText('Firma Nord');
      }
      await c('close').click();
      await page.getByText('Entwurf verwerfen', { exact: true }).click();
      await expect(c('open')).toBeVisible();
    }
  }
  expect(writes).toEqual([]);
  expect(await (await page.request.get(path)).json()).toEqual(before);
}
