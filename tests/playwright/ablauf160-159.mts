import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

const output = 'node_modules/.tmp/ablauf160';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-project-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/' + state + '-' + width + '.png',
      });
    };
    await mount('/ablaeufe?history');
    await button('Manuell').click();
    const tabs = page.locator('[data-f7=tab]');
    await tabs.nth(4).click();
    const restore = page.locator('[data-f7=restore]');
    await expect(restore).toHaveCount(2);
    await capture('159-versionswahl');
    await button('Für Test aktivieren').click();
    const review = page.getByRole('group', { name: 'Testbetrieb ändern' });
    const check = page.locator('[data-review-revision]');
    await check.scrollIntoViewIfNeeded();
    await expect(check).toHaveCSS('background-image', /gradient/u);
    await capture('159-pruefung');
    await check.click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(button('Aktivierung bestätigen')).toBeDisabled();
    await capture('159-keine-freigabe');
    await review.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(review).not.toBeVisible();
    await restore.filter({ hasText: 'V1' }).click();
    await tabs.nth(1).click();
    const rule = page.getByRole('checkbox', {
      name: 'Freigabedatum mit Beleg verlangen',
    });
    await expect(rule).not.toBeChecked();
    await rule.scrollIntoViewIfNeeded();
    await capture('159-alte-regel');
    await page.locator('[data-f7=back]').click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await capture('159-ruecknahme-abbrechen');
    await button('Verwerfen').click();
    await expect(page.locator('#main[data-workspace]')).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, 'requests'))).toEqual([
      'systemSettings/officeFlows/checkRevision',
    ]);
  },
  [320, 390, 1440],
);
