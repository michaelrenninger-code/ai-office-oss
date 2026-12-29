import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { openTransferSelect, chooseTransferOption } from './transfer-select.js';
const output = 'node_modules/.tmp/ablauf150';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-mapping-fixture.jsx',
  async (page, width, mount) => {
    const form = page.locator('[data-dev-mapping]');
    const sourcePath = form.locator('[data-mapping-side=source]');
    const targetPath = form.locator('[data-mapping-side=field]');
    const sourceCard = sourcePath.locator('.office-mapping-card');
    const targetCard = targetPath.locator('.office-mapping-card');
    const source = form.locator('[data-dfield="mapping.0.from"]');
    const target = form.locator('[data-dfield="mapping.0.id"]');
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/149-' + state + '-' + width + '.png',
      });
    };
    await mount('/zuordnung');
    await expect(source).toHaveAttribute('data-value', 'profile:stock:amount');
    await capture('zugeordnet');
    await page.getByText('Testfeld umbenennen').click();
    await expect(sourceCard).toContainText('Anzahl');
    await capture('umbenannt-identisch');
    await page.getByText('Datentyp im Test ändern').click();
    await expect(sourcePath.getByRole('alert')).toBeVisible();
    await capture('typwechsel');
    await sourceCard.press('Enter');
    const sourceOption = sourcePath
      .locator('.office-mapping-option')
      .filter({ hasText: 'Anzahl' });
    await expect(sourceOption).toBeVisible();
    await capture('quellfelder');
    await sourceOption.press('Escape');
    await expect(sourceCard).toBeFocused();
    await sourceCard.click();
    await sourceOption.click();
    await targetCard.click();
    const targetOption = targetPath
      .locator('.office-mapping-option')
      .filter({ hasText: 'Anzahl' });
    await expect(targetOption).toBeVisible();
    await capture('zielfelder');
    await targetOption.click();
    await expect(targetCard).toBeFocused();
    await page.getByText('Feldrecht im Test entziehen').click();
    await expect(source).toHaveAttribute('data-value', '');
    await expect(target).toHaveAttribute('data-value', '');
    await expect(sourcePath.getByRole('alert')).toBeVisible();
    await capture('rechteentzug');
    const options = await openTransferSelect(source);
    await expect(options.getByRole('option', { name: /Anzahl/u })).toHaveCount(
      0,
    );
    await capture('gefilterte-quellwahl');
    await options
      .getByRole('option', { name: 'Lager.Menge', exact: true })
      .click();
    await chooseTransferOption(target, 'Menge');
    await expect(targetCard).toContainText('Menge');
  },
  [320, 390, 1440],
);
